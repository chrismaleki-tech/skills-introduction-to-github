import { after, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { checkRateLimit } from "@/lib/rate-limit";
import { canManageContext, visibleRecord } from "@/lib/customer-context/access";
import { customerContextEnabled, isSourceProvider, object, provisionedSource, shortText, SOURCE_CAPABILITIES } from "@/lib/customer-context/config";
import { parseMappedCsv } from "@/lib/customer-context/imports";
import { applySourceRecord, invalidateBriefs, lockConnection, removeRecords } from "@/lib/customer-context/records";
import { reconcileCustomerConnections, runCustomerConnection, scheduleCustomerConnection } from "@/lib/customer-context/sync";
import { assertScope, ContextError, customerTimeline, draftCustomerBrief, listAccounts, readScope, recordView } from "@/lib/customer-context/workspace";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const JSON_LIMIT = 1024 * 1024;
const headers = { "Cache-Control": "no-store" };

function json(value: unknown, status = 200) { return NextResponse.json(value, { status, headers }); }
function failure(error: unknown) {
  if (error instanceof ContextError) return json({ error: error.message }, error.status);
  return json({ error: "Erota could not complete the customer context request." }, 500);
}

type User = Awaited<ReturnType<typeof currentUser>>;

async function viewer() {
  const user = await currentUser();
  if (user.removedAt || !customerContextEnabled(user.orgId, user.org.slug)) throw new ContextError("Not found.", 404);
  return user;
}

async function jsonInput(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new ContextError("The request body is required.");
  const buffers: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > JSON_LIMIT) {
      await reader.cancel();
      throw new ContextError("The import or request is too large.", 413);
    }
    buffers.push(value);
  }
  try { return object(JSON.parse(Buffer.concat(buffers).toString("utf8"))); }
  catch { throw new ContextError("Invalid JSON request."); }
}

export async function GET(req: Request) {
  try {
    const user = await viewer();
    const params = new URL(req.url).searchParams;
    const canManage = canManageContext(user.role);
    if (params.get("unmatched") === "1") {
      if (!canManage) return json({ error: "Manager access required." }, 403);
      const unmatched = await db.customerRecord.findMany({
        where: { ...visibleRecord(user), deletedAt: null, matchStatus: "UNMATCHED" },
        orderBy: [{ occurredAt: { sort: "desc", nulls: "last" } }, { id: "asc" }], take: 100,
      });
      return json({ unmatched: unmatched.map((row) => recordView(row)) });
    }
    if (params.has("accountId")) return json(await customerTimeline(db, user, readScope(Object.fromEntries(params))));
    const offset = Number(params.get("offset") ?? 0);
    const [catalog, sources, scenarios, members] = await Promise.all([
      listAccounts(db, user, shortText(params.get("q"), 100), Number.isSafeInteger(offset) && offset > 0 ? Math.min(offset, 10_000) : 0),
      db.customerConnection.findMany({
        where: { orgId: user.orgId, ...(canManage ? {} : { grants: { some: { userId: user.id } }, status: { not: "REVOKED" } }) },
        select: {
          id: true, name: true, provider: true, status: true, lastSyncedAt: true, error: true,
          grants: { select: { userId: true } },
        },
        orderBy: { name: "asc" },
      }),
      db.scenario.findMany({
        where: { orgId: user.orgId }, select: { id: true, title: true, callType: true }, orderBy: { title: "asc" }, take: 100,
      }),
      canManage ? db.user.findMany({
        where: { orgId: user.orgId, removedAt: null }, select: { id: true, name: true, email: true },
        orderBy: { name: "asc" }, take: 300,
      }) : [],
    ]);
    const connections = sources.map(({ grants, ...source }) => ({
      ...source,
      allowedUserIds: canManage ? grants.map(({ userId }) => userId) : [],
      capabilities: isSourceProvider(source.provider) ? SOURCE_CAPABILITIES[source.provider] : [],
    }));
    return json({ ...catalog, canManage, viewerId: user.id, connections, scenarios, members });
  } catch (error) { return failure(error); }
}

function requireManager(user: User) {
  if (!canManageContext(user.role)) throw new ContextError("Manager access required.", 403);
}

async function validAudience(user: User, value: unknown, includeSelf: boolean) {
  const ids = [...new Set(Array.isArray(value) ? value.map((id) => shortText(id, 120)).filter(Boolean).slice(0, 300) : [])];
  if (includeSelf && !ids.includes(user.id)) ids.push(user.id);
  const count = await db.user.count({ where: { orgId: user.orgId, id: { in: ids }, removedAt: null } });
  if (count !== ids.length) throw new ContextError("Audience must be active members of this workspace.");
  return ids;
}

async function manage(input: Record<string, unknown>, user: User, action: string) {
  requireManager(user);
  const orgId = user.orgId;
  const connectionId = shortText(input.connectionId, 120);
  const recordId = shortText(input.recordId, 120);
  if (action === "createConnection") {
    const provider = input.provider;
    const name = shortText(input.name, 120);
    if (!isSourceProvider(provider) || !name) throw new ContextError("Name and supported source required.");
    const manual = provider === "FILES" || provider === "CSV";
    const credentialsKey = manual ? null : shortText(input.credentialsKey, 80);
    const source = manual ? null : provisionedSource(orgId, provider, credentialsKey);
    if (!manual && !source) throw new ContextError("Ask your Erota administrator to provision this source for your workspace.");
    const namespace = source?.namespace ?? (shortText(input.namespace, 80) || "primary");
    if (!/^[A-Za-z0-9_-]+$/.test(namespace)) throw new ContextError("Invalid identity namespace.");
    const audience = await validAudience(user, input.allowedUserIds, true);
    if (credentialsKey && await db.customerConnection.findFirst({ where: { orgId, credentialsKey } })) {
      throw new ContextError("That source connection already exists.", 409);
    }
    const connection = await db.customerConnection.create({
      data: {
        orgId, name, provider, credentialsKey, namespace,
        grants: { createMany: { data: audience.map((userId) => ({ userId })) } },
      },
      select: { id: true },
    });
    return json(connection, 201);
  }
  if (action === "sync") {
    const queued = await scheduleCustomerConnection(db, orgId, connectionId);
    if (!queued) throw new ContextError("Source is unavailable for sync, or is already running.", 409);
    after(async () => { await runCustomerConnection(db, orgId, connectionId); await reconcileCustomerConnections(db, orgId); });
    return json({ status: "QUEUED" }, 202);
  }
  if (action === "grants" || action === "revoke") {
    if (action === "grants" && !Array.isArray(input.allowedUserIds)) throw new ContextError("An audience list is required.");
    const audience = action === "grants" ? await validAudience(user, input.allowedUserIds, false) : [];
    await db.$transaction(async (tx) => {
      const source = await lockConnection(tx, orgId, connectionId);
      if (!source || source.status === "REVOKED") throw new ContextError("Connection not found.", 404);
      await tx.customerConnectionGrant.deleteMany({ where: { orgId, connectionId, userId: { notIn: audience } } });
      if (audience.length) await tx.customerConnectionGrant.createMany({
        data: audience.map((userId) => ({ orgId, connectionId, userId })), skipDuplicates: true,
      });
      if (action === "revoke") await tx.customerConnection.update({
        where: { id: connectionId },
        data: {
          status: "REVOKED", credentialsKey: null, leaseId: null, leaseExpiresAt: null,
          cursor: null, windowStart: null, windowEnd: null, nextAttemptAt: null, error: null,
        },
      });
      await invalidateBriefs(tx, orgId, { userId: { notIn: audience }, evidence: { some: { record: { connectionId } } } });
    }, { timeout: 30_000 });
    return json({ ok: true });
  }
  if (action === "map" || action === "remove") {
    await db.$transaction(async (tx) => {
      const record = await tx.customerRecord.findFirst({ where: { ...visibleRecord(user), id: recordId } });
      if (!record) throw new ContextError("Source record not found.", 404);
      await lockConnection(tx, orgId, record.connectionId);
      const current = await tx.customerRecord.findFirst({ where: { ...visibleRecord(user), id: recordId } });
      if (!current) throw new ContextError("Source record not found.", 404);
      if (action === "remove") {
        await removeRecords(tx, orgId, [recordId], new Date(), true);
      } else {
        if (record.kind !== "EVIDENCE" && record.kind !== "PIPELINE_EVENT") throw new ContextError("Map account, contact, and deal rows in the source.");
        const scope = readScope(input);
        await assertScope(tx, user, scope);
        await invalidateBriefs(tx, orgId, { evidence: { some: { recordId } } });
        const derivatives = await tx.customerRecord.findMany({
          where: { orgId, parentId: recordId, deletedAt: null }, select: { id: true },
        });
        await removeRecords(tx, orgId, derivatives.map(({ id }) => id));
        await tx.customerRecord.update({
          where: { id: recordId }, data: { accountId: scope.accountId, dealId: scope.dealId ?? null, contactId: scope.contactId ?? null, matchStatus: "MANUAL" },
        });
      }
    });
    return json({ ok: true });
  }
  if (action === "importCsv") {
    if (typeof input.csv !== "string" || Buffer.byteLength(input.csv) > 512_000) throw new ContextError("Choose a CSV under 512 KB.", 413);
    let rows: ReturnType<typeof parseMappedCsv>;
    try { rows = parseMappedCsv(input.csv, input.mapping); }
    catch { throw new ContextError("The CSV could not be mapped. Check the column names and data format."); }
    if (!rows.length || rows.length > 500) throw new ContextError("Import between 1 and 500 rows at a time.");
    await db.$transaction(async (tx) => {
      const source = await lockConnection(tx, orgId, connectionId);
      if (source?.provider !== "CSV" || source.status !== "READY" || !await tx.customerConnectionGrant.findUnique({
        where: { connectionId_userId: { connectionId, userId: user.id } },
      })) throw new ContextError("CSV connection not found.", 404);
      for (const row of rows) await applySourceRecord(tx, source, { ...row, visibility: "SELLER" });
      await tx.customerConnection.update({ where: { id: connectionId }, data: { lastSyncedAt: new Date() } });
    }, { timeout: 30_000 });
    after(() => reconcileCustomerConnections(db, orgId));
    return json({ imported: rows.length });
  }
  throw new ContextError("Unknown customer context action.");
}

export async function POST(req: Request) {
  try {
    const user = await viewer();
    const limit = await checkRateLimit({ scope: "customer-context", identity: user.id, limit: 45, windowSeconds: 60 });
    if (!limit.allowed) return json({ error: "Too many requests. Try again shortly." }, 429);
    const input = await jsonInput(req);
    const action = shortText(input.action, 50);
    if (action !== "draft" && action !== "saveBrief") return await manage(input, user, action);
    const scope = readScope(input);
    const scenarioId = shortText(input.scenarioId, 120) || undefined;
    const draft = await draftCustomerBrief(db, user, scope, scenarioId);
    if (action === "draft") return json({ draft });
    const edits = object(input.draft);
    if (edits.fingerprint !== draft.fingerprint) throw new ContextError("Source evidence changed. Generate a fresh briefing.", 409);
    const briefing = await db.$transaction(async (tx) => {
      const sourceIds = [...new Set(draft.seller.evidence.map(({ connectionId: id }) => id))].sort();
      for (const id of sourceIds) await lockConnection(tx, user.orgId, id);
      const current = await draftCustomerBrief(tx, user, scope, draft.scenarioId);
      if (current.fingerprint !== draft.fingerprint) throw new ContextError("Source evidence changed. Generate a fresh briefing.", 409);
      const situation = object(edits.buyer).situation;
      const buyer = {
        ...current.buyer,
        situation: typeof situation === "string" ? shortText(situation, 600) : current.buyer.situation,
      };
      return tx.customerBrief.create({
        data: {
          orgId: user.orgId, userId: user.id, scenarioId: current.scenarioId, title: current.title,
          objective: shortText(edits.objective, 500) || current.objective,
          buyerJson: JSON.stringify(buyer), sellerJson: JSON.stringify(current.seller),
          evidence: { createMany: { data: current.evidenceIds.map((recordId) => ({ recordId })) } },
        },
        select: { id: true, scenarioId: true },
      });
    });
    return json(briefing, 201);
  } catch (error) { return failure(error); }
}
