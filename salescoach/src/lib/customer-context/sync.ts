import { randomUUID } from "node:crypto";
import type { CustomerConnection, PrismaClient } from "@prisma/client";
import { customerContextEnabled, provisionedSource } from "./config";
import type { SourceAdapter } from "./contract";
import { applySourceRecord, lockConnection, reconcileUnmatched, removeRecords } from "./records";
import { pullGong, pullSalesforce, pullHubspot, pullDynamics, verifyGongCalls } from "./providers";
import { SourceHttpError } from "./providers/http";
import { pullWarehouse } from "./imports";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const adapters: Record<string, SourceAdapter> = {
  GONG: pullGong, SALESFORCE: pullSalesforce, HUBSPOT: pullHubspot, DYNAMICS: pullDynamics, WAREHOUSE: pullWarehouse,
};

function isRemote(provider: string) { return Object.hasOwn(adapters, provider); }

export async function scheduleCustomerConnection(
  db: PrismaClient, orgId: string, id: string, now = new Date(),
) {
  const updated = await db.customerConnection.updateMany({
    where: { orgId, id, provider: { in: Object.keys(adapters) },
      OR: [{ status: { in: ["READY", "ERROR", "QUEUED"] } }, { status: "SYNCING", leaseExpiresAt: { lte: now } }] },
    data: { status: "QUEUED", nextAttemptAt: now, leaseId: null, leaseExpiresAt: null },
  });
  return updated.count > 0;
}

function syncWindow(connection: CustomerConnection, now: Date) {
  const initialBackfillDays = 30;
  const isCrm = ["SALESFORCE", "HUBSPOT", "DYNAMICS"].includes(connection.provider);
  const overlap = connection.provider === "GONG" ? 2 * DAY : 15 * MINUTE;
  const start = connection.windowStart ?? (connection.lastSyncedAt
    ? new Date(connection.lastSyncedAt.getTime() - overlap)
    : isCrm ? new Date(0) : new Date(now.getTime() - initialBackfillDays * DAY));
  return { start, end: connection.windowEnd ?? now };
}

async function claimConnection(db: PrismaClient, orgId: string, id: string, now: Date) {
  return db.$transaction(async (tx) => {
    const connection = await lockConnection(tx, orgId, id);
    if (!connection || !isRemote(connection.provider) || connection.status === "REVOKED") return null;
    if (!["QUEUED", "ERROR", "SYNCING"].includes(connection.status)
      || (connection.nextAttemptAt && connection.nextAttemptAt > now)
      || (connection.leaseExpiresAt && connection.leaseExpiresAt > now)) return null;
    const { start, end } = syncWindow(connection, now);
    return tx.customerConnection.update({
      where: { id },
      data: { status: "SYNCING", windowStart: start, windowEnd: end, leaseId: randomUUID(), leaseExpiresAt: new Date(now.getTime() + 4 * MINUTE) },
      include: { org: { select: { slug: true, dataRetentionDays: true } } },
    });
  });
}

// Each page commits atomically with its checkpoint. Bounded execution avoids
// tying imports to the lifecycle of the rep's request or a single cron run.
export async function runCustomerConnection(
  db: PrismaClient, orgId: string, id: string, options: { now?: Date; adapter?: SourceAdapter; maxPages?: number } = {},
) {
  const now = options.now ?? new Date();
  const lease = await claimConnection(db, orgId, id, now);
  if (!lease) return;
  try {
    if (!customerContextEnabled(orgId, lease.org.slug)) throw new Error("Workspace disabled");
    const source = provisionedSource(orgId, lease.provider, lease.credentialsKey);
    const adapter = options.adapter ?? adapters[lease.provider];
    if (!source || source.namespace !== lease.namespace || !adapter) throw new Error("Connection not provisioned");
    let cursor = lease.cursor ?? undefined;
    for (let i = 0; i < (options.maxPages ?? 3); i++) {
      const page = await adapter({
        ...source, cursor, since: lease.windowStart!.toISOString(), until: lease.windowEnd!.toISOString(),
        config: {
          ...source.config,
          pipelineSince: new Date(lease.windowEnd!.getTime() - Math.max(1, lease.org.dataRetentionDays) * DAY).toISOString(),
        },
      });
      if (!Array.isArray(page.records) || page.records.length > 2000
        || (page.nextCursor && (page.nextCursor === cursor || page.nextCursor.length > 12_000))) {
        throw new Error("Invalid source page");
      }
      const saved = await db.$transaction(async (tx) => {
        const connection = await lockConnection(tx, orgId, id);
        if (connection?.leaseId !== lease.leaseId || connection?.status !== "SYNCING") return false;
        const before = now.getTime() - Math.max(1, lease.org.dataRetentionDays) * DAY;
        for (const record of page.records) {
          const occurred = Date.parse(record.occurredAt ?? "");
          // Don't repopulate expired conversation/analysis rows during backfill.
          if (!record.deleted && (record.kind === "EVIDENCE" || record.kind === "PIPELINE_EVENT")
            && Number.isFinite(occurred) && occurred < before) continue;
          await applySourceRecord(tx, lease, record, now);
        }
        await tx.customerConnection.update({
          where: { id },
          data: page.nextCursor
            ? { cursor: page.nextCursor }
            : {
              cursor: null, windowStart: null, windowEnd: null, status: "READY",
              leaseId: null, leaseExpiresAt: null, error: null, failures: 0,
              lastSyncedAt: lease.windowEnd, nextAttemptAt: null,
            },
        });
        return true;
      }, { timeout: 45_000 });
      if (!saved) return;
      cursor = page.nextCursor;
      if (!cursor) return;
    }
    await db.customerConnection.updateMany({
      where: { id, orgId, leaseId: lease.leaseId, status: "SYNCING" },
      data: { status: "QUEUED", nextAttemptAt: now, leaseId: null, leaseExpiresAt: null },
    });
  } catch (error) {
    // Provider errors can contain customer data, request URLs and credentials.
    // Never persist or return the raw error.
    const wait = Math.max(
      Math.min(60, 2 ** Math.min(lease.failures, 6)) * MINUTE,
      error instanceof SourceHttpError ? Math.min(DAY, error.retryAfterMs ?? 0) : 0,
    );
    await db.customerConnection.updateMany({
      where: { id, orgId, leaseId: lease.leaseId, status: "SYNCING" },
      data: {
        status: "ERROR", failures: { increment: 1 }, leaseId: null, leaseExpiresAt: null,
        error: "Sync failed. Check source access and connection configuration, then retry.",
        nextAttemptAt: new Date(now.getTime() + wait),
      },
    });
  }
}

async function reviewGongSource(db: PrismaClient, connection: CustomerConnection, now: Date) {
  const { orgId, id } = connection;
  const source = provisionedSource(orgId, "GONG", connection.credentialsKey);
  if (!source || source.namespace !== connection.namespace) return;
  const rows = await db.customerRecord.findMany({
    where: {
      orgId, connectionId: id, deletedAt: null, parentId: null,
      OR: [{ sourceCheckedAt: null }, { sourceCheckedAt: { lt: new Date(now.getTime() - DAY) } }],
      NOT: [{ externalId: { endsWith: ":buyer" } }, { externalId: { endsWith: ":seller" } }],
    },
    select: { externalId: true },
    orderBy: [{ sourceCheckedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
    take: 100,
  });
  if (!rows.length) return;
  try {
    const visible = new Set<string>();
    for (let offset = 0; offset < rows.length; offset += 10) {
      const verified = await verifyGongCalls({
        ...source, since: connection.createdAt.toISOString(), until: now.toISOString(),
      }, rows.slice(offset, offset + 10).map((row) => row.externalId));
      for (const id of verified) visible.add(id);
    }
    await db.$transaction(async (tx) => {
      const current = await lockConnection(tx, orgId, id);
      if (current?.status !== "READY" || current.error) return;
      const selected = rows.flatMap(({ externalId }) => [externalId, `${externalId}:buyer`, `${externalId}:seller`]);
      const ok = [...visible].flatMap((key) => [key, `${key}:buyer`, `${key}:seller`]);
      const denied = await tx.customerRecord.findMany({
        where: { orgId, connectionId: id, externalId: { in: selected, notIn: ok }, deletedAt: null },
        select: { id: true },
      });
      await removeRecords(tx, orgId, denied.map((row) => row.id), now);
      await tx.customerRecord.updateMany({
        where: { orgId, connectionId: id, externalId: { in: ok }, deletedAt: null },
        data: { sourceCheckedAt: now },
      });
    });
  } catch (error) {
    if (error instanceof SourceHttpError && [401, 403].includes(error.status)) {
      await db.customerConnection.updateMany({
        where: { orgId, id, status: "READY" },
        data: { status: "ERROR", error: "Gong access could not be verified.", nextAttemptAt: new Date(now.getTime() + MINUTE) },
      });
    }
    // Transport failures are retried. Last-verified evidence ages out of
    // retrieval if the source cannot be verified within the freshness window.
  }
}

export async function reconcileCustomerConnections(db: PrismaClient, orgId: string) {
  // CRM and Gong may arrive in either order. Revisit unmatched IDs on a rolling
  // cursor; always preserve a deliberate human match/review decision.
  const connections = await db.customerConnection.findMany({
    where: { orgId, error: null, status: { in: ["READY", "QUEUED", "SYNCING"] } },
    select: { id: true, orgId: true, provider: true, namespace: true },
  });
  for (const source of connections) {
    const records = await db.customerRecord.findMany({
      where: { orgId, connectionId: source.id, matchStatus: "UNMATCHED", manualRequired: false, deletedAt: null, refsJson: { not: "[]" } },
      orderBy: [{ syncedAt: "asc" }, { id: "asc" }], take: 100,
    });
    if (!records.length) continue;
    await db.$transaction(async (tx) => {
      const current = await lockConnection(tx, orgId, source.id);
      if (!current || current.status === "REVOKED" || current.error) return;
      await reconcileUnmatched(tx, source, records);
      await tx.customerRecord.updateMany({
        where: { orgId, id: { in: records.map((record) => record.id) }, matchStatus: "UNMATCHED" },
        data: { syncedAt: new Date() },
      });
    }, { timeout: 30_000 });
  }
}

export async function runCustomerSync(db: PrismaClient, now = new Date()) {
  const sources = await db.customerConnection.findMany({
    where: {
      provider: { in: Object.keys(adapters) },
      OR: [
        { status: "READY", OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lte: new Date(now.getTime() - DAY) } }] },
        { status: { in: ["QUEUED", "ERROR"] }, nextAttemptAt: { lte: now } },
        { status: "SYNCING", leaseExpiresAt: { lte: now } },
      ],
    },
    include: { org: { select: { slug: true } } },
    orderBy: [{ nextAttemptAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
    take: 30,
  });
  const work = sources.filter(({ orgId, org }) => customerContextEnabled(orgId, org.slug)).slice(0, 6);
  await Promise.all(work.map(async (source) => {
    if (source.status === "READY") await scheduleCustomerConnection(db, source.orgId, source.id, now);
    await runCustomerConnection(db, source.orgId, source.id, { now });
  }));
  const gongConnections = await db.customerConnection.findMany({
    where: { provider: "GONG", status: "READY", error: null },
    include: { org: { select: { slug: true } } },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "last" } }, take: 20,
  });
  await Promise.all(gongConnections.filter((source) => customerContextEnabled(source.orgId, source.org.slug))
    .map((source) => reviewGongSource(db, source, now)));
  for (const orgId of new Set(work.map((source) => source.orgId))) await reconcileCustomerConnections(db, orgId);
  return { processedConnections: work.length };
}
