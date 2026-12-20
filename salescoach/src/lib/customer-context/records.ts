import type { CustomerConnection, CustomerRecord, Prisma } from "@prisma/client";
import type { ContextDb } from "./access";
import { object, safeSourceUrl, shortText } from "./config";
import { RECORD_KINDS, type ExternalRef, type SourceRecord } from "./contract";

const IDENTITY_KINDS = ["ACCOUNT", "CONTACT", "DEAL"] as const;
const MATCHED = ["MATCHED", "MANUAL"];

export async function lockConnection(tx: ContextDb, orgId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM "CustomerConnection" WHERE "orgId" = ${orgId} AND id = ${id} FOR UPDATE`;
  return tx.customerConnection.findFirst({ where: { orgId, id } });
}

function isIdentityKind(kind: unknown): kind is ExternalRef["kind"] {
  return IDENTITY_KINDS.some((value) => value === kind);
}

function externalRefs(value: unknown): ExternalRef[] {
  if (!Array.isArray(value)) return [];
  const refs = new Map<string, ExternalRef>();
  for (const raw of value.slice(0, 100)) {
    const ref = object(raw);
    const system = shortText(ref.system, 60).toUpperCase();
    const id = shortText(ref.id, 350);
    if (!/^[A-Z0-9_-]+$/.test(system) || !id || !isIdentityKind(ref.kind)) continue;
    refs.set(JSON.stringify([system, ref.kind, id]), { system, kind: ref.kind, id });
  }
  return [...refs.values()];
}

function date(value: unknown) {
  const parsed = typeof value === "string" ? new Date(value) : null;
  return parsed && Number.isFinite(parsed.getTime()) ? parsed : null;
}

function publicFields(value: unknown, depth = 0): Record<string, unknown> {
  const entries = Object.entries(object(value)).slice(0, 70);
  const fields: Record<string, unknown> = Object.create(null);
  for (const [key, val] of entries) {
    if (key.length > 100 || /password|secret|access.?token|refresh.?token|authorization|^__proto__$|signed.?url/i.test(key)) continue;
    if (typeof val === "boolean" || typeof val === "number" || val === null) fields[key] = val;
    else if (typeof val === "string") fields[key] = shortText(val, 4000);
    else if (Array.isArray(val) && depth < 2) {
      fields[key] = val.slice(0, 40).map((entry) => typeof entry === "string"
        ? shortText(entry, 500)
        : typeof entry === "number" || typeof entry === "boolean" ? entry : publicFields(entry, depth + 1));
    } else if (typeof val === "object" && depth < 2) fields[key] = publicFields(val, depth + 1);
  }
  return fields;
}

function fieldsJson(value: unknown) {
  const clean = publicFields(value);
  if (JSON.stringify(clean).length < 16_000) return JSON.stringify(clean);
  const bounded: Record<string, unknown> = Object.create(null);
  for (const [key, field] of Object.entries(clean)) {
    if (JSON.stringify({ ...bounded, [key]: field }).length <= 16_000) bounded[key] = field;
  }
  return JSON.stringify(bounded);
}

type LinkIds = { accountId?: string | null; dealId?: string | null; contactId?: string | null };
type Source = Pick<CustomerConnection, "orgId" | "namespace" | "id" | "provider">;

function idMap(refs: ExternalRef[]) {
  return Object.fromEntries(IDENTITY_KINDS.map((kind) =>
    [kind, refs.filter((ref) => ref.kind === kind)])) as Record<ExternalRef["kind"], ExternalRef[]>;
}

export async function resolveLinks(
  tx: ContextDb, source: Source, refs: ExternalRef[], recordKind: string, createIdentity = false,
) {
  const byKind = idMap(refs);
  // A CRM object's primary ID is the first reference of its own type; e.g.
  // an account may also have an account-valued parent relationship.
  if (isIdentityKind(recordKind) && createIdentity) byKind[recordKind] = byKind[recordKind].slice(0, 1);
  if (Object.values(byKind).some((group) => group.length > 1)) return null;
  const identities: Partial<Record<ExternalRef["kind"], string>> = {};
  for (const kind of IDENTITY_KINDS) {
    const ref = byKind[kind][0];
    if (!ref) continue;
    const key = { orgId: source.orgId, namespace: source.namespace, system: ref.system, kind, externalId: ref.id };
    const row = createIdentity && kind === recordKind
      ? await tx.customerEntity.upsert({ where: { orgId_namespace_system_kind_externalId: key }, create: key, update: {} })
      : await tx.customerEntity.findUnique({ where: { orgId_namespace_system_kind_externalId: key } });
    if (!row) return null;
    identities[kind] = row.id;
  }
  const dealId = identities.DEAL;
  const contactId = identities.CONTACT;
  let accountId = identities.ACCOUNT;
  const owners = await tx.customerRecord.findMany({
    where: {
      orgId: source.orgId,
      deletedAt: null,
      matchStatus: { in: MATCHED },
      connection: { status: { not: "REVOKED" } },
      OR: [
        ...(dealId && recordKind !== "DEAL" ? [{ kind: "DEAL", dealId }] : []),
        ...(contactId && recordKind !== "CONTACT" ? [{ kind: "CONTACT", contactId }] : []),
      ],
    },
    select: { accountId: true },
    take: 20,
  });
  const ownerIds = new Set(owners.flatMap(({ accountId: id }) => id ? [id] : []));
  if (ownerIds.size > 1 || (accountId && ownerIds.size && !ownerIds.has(accountId))) return null;
  accountId ??= ownerIds.values().next().value;
  if (!accountId || (isIdentityKind(recordKind) && !identities[recordKind])) return null;
  return { accountId, dealId: dealId ?? null, contactId: contactId ?? null };
}

export async function invalidateBriefs(tx: ContextDb, orgId: string, filter: Prisma.CustomerBriefWhereInput, now = new Date()) {
  const where: Prisma.CustomerBriefWhereInput = { AND: [{ orgId, invalidatedAt: null }, filter] };
  await tx.grade.deleteMany({ where: { orgId, roleplay: { customerBrief: where } } });
  await tx.roleplaySession.updateMany({
    where: { orgId, customerBrief: where },
    data: { messagesJson: "[]", meteredAt: null, status: "FAILED" },
  });
  return tx.customerBrief.updateMany({
    where,
    data: { invalidatedAt: now, title: "Removed customer briefing", objective: "", buyerJson: "{}", sellerJson: "{}" },
  });
}

export async function removeRecords(tx: ContextDb, orgId: string, ids: string[], now = new Date(), suppressResync = false) {
  if (!ids.length) return;
  const derivatives = await tx.customerRecord.findMany({
    where: { orgId, parentId: { in: ids }, deletedAt: null },
    select: { id: true },
  });
  ids = [...new Set([...ids, ...derivatives.map(({ id }) => id)])];
  await tx.customerRecord.updateMany({
    where: { orgId, id: { in: ids }, deletedAt: null },
    data: {
      deletedAt: now, suppressResync, title: "Removed source record", text: null,
      fieldsJson: "{}", refsJson: "[]", sourceUrl: null,
    },
  });
  await tx.customerFileJob.updateMany({
    where: { orgId, recordId: { in: ids } },
    data: { status: "PURGE", fileName: "Removed source file", transcript: null },
  });
  await invalidateBriefs(tx, orgId, { evidence: { some: { recordId: { in: ids } } } }, now);
}

export async function applySourceRecord(tx: ContextDb, source: Source, record: SourceRecord, now = new Date()) {
  const externalId = shortText(record.id, 350);
  if (!externalId || !RECORD_KINDS.includes(record.kind)) throw new Error("Source record does not have a supported kind and identifier.");
  const where = { connectionId_kind_externalId: { connectionId: source.id, kind: record.kind, externalId } };
  const previous = await tx.customerRecord.findUnique({ where });
  if (previous?.suppressResync) return previous;
  const sourceUpdatedAt = date(record.updatedAt);
  // Overlapping catch-up pages must not roll back a newer provider version.
  if (!record.deleted && previous?.sourceUpdatedAt && sourceUpdatedAt && previous.sourceUpdatedAt > sourceUpdatedAt) return previous;
  if (record.deleted) {
    const tombstone = previous ?? await tx.customerRecord.create({
      data: { orgId: source.orgId, connectionId: source.id, kind: record.kind, externalId, title: "Removed source record", deletedAt: now },
    });
    await removeRecords(tx, source.orgId, [tombstone.id], now);
    return tombstone;
  }
  const refs = externalRefs(record.refs);
  const links: LinkIds | null = previous?.matchStatus === "MANUAL" && !previous.deletedAt
    ? { accountId: previous.accountId, dealId: previous.dealId, contactId: previous.contactId }
    : record.matchRequired
      ? null
      : await resolveLinks(tx, source, refs, record.kind, true);
  const data = {
    title: shortText(record.title, 220) || record.kind,
    fieldsJson: fieldsJson(record.fields),
    text: shortText(record.text, 20_000) || null,
    sourceUrl: safeSourceUrl(record.url),
    // Only adapters that verify attribution should emit buyer-visible evidence.
    visibility: record.kind === "EVIDENCE" && record.visibility === "BUYER" ? "BUYER" : "SELLER",
    refsJson: JSON.stringify(refs),
    occurredAt: date(record.occurredAt),
    sourceUpdatedAt,
    sourceCheckedAt: source.provider === "GONG" ? now : null,
    syncedAt: now,
    deletedAt: null,
    manualRequired: record.matchRequired === true,
    matchStatus: links ? (previous?.matchStatus === "MANUAL" && !previous.deletedAt ? "MANUAL" : "MATCHED") : "UNMATCHED",
    accountId: links?.accountId ?? null,
    dealId: links?.dealId ?? null,
    contactId: links?.contactId ?? null,
  };
  if (previous && (previous.accountId !== data.accountId || previous.dealId !== data.dealId
    || previous.contactId !== data.contactId || previous.visibility !== data.visibility)) {
    await invalidateBriefs(tx, source.orgId, { evidence: { some: { recordId: previous.id } } }, now);
    const derivatives = await tx.customerRecord.findMany({
      where: { orgId: source.orgId, parentId: previous.id, deletedAt: null }, select: { id: true },
    });
    await removeRecords(tx, source.orgId, derivatives.map(({ id }) => id), now);
  }
  return tx.customerRecord.upsert({
    where,
    create: { ...data, orgId: source.orgId, connectionId: source.id, kind: record.kind, externalId },
    update: data,
  });
}

export async function reconcileUnmatched(tx: ContextDb, source: Source, records: CustomerRecord[]) {
  for (const row of records) {
    if (row.manualRequired) continue;
    const refs = externalRefs(JSON.parse(row.refsJson));
    if (refs.length === 0) continue;
    const links = await resolveLinks(tx, source, refs, row.kind, true);
    if (links) {
      await tx.customerRecord.updateMany({
        where: { id: row.id, orgId: source.orgId, matchStatus: "UNMATCHED", deletedAt: null },
        data: { ...links, matchStatus: "MATCHED" },
      });
    }
  }
}
