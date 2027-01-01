import { createHash } from "node:crypto";
import type { CustomerRecord, Prisma } from "@prisma/client";
import { type ContextDb, visibleRecord } from "./access";
import { parseObject, shortText } from "./config";

type Viewer = Parameters<typeof visibleRecord>[0];
export type Scope = { accountId: string; dealId?: string; contactId?: string };
const LINKED = ["MATCHED", "MANUAL"];
const CRM_PROVIDERS = ["SALESFORCE", "HUBSPOT", "DYNAMICS"];

export class ContextError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

export function readScope(input: Record<string, unknown>): Scope {
  const accountId = shortText(input.accountId, 120);
  if (!accountId) throw new ContextError("Select a customer account.");
  return { accountId, dealId: shortText(input.dealId, 120) || undefined, contactId: shortText(input.contactId, 120) || undefined };
}

export async function assertScope(tx: ContextDb, viewer: Viewer, scope: Scope) {
  const where: Prisma.CustomerRecordWhereInput = {
    ...visibleRecord(viewer), matchStatus: { in: LINKED }, accountId: scope.accountId,
  };
  async function authoritative(filter: Prisma.CustomerRecordWhereInput) {
    const available = { ...where, ...filter };
    const orderBy = [{ syncedAt: "desc" as const }, { id: "asc" as const }];
    return await tx.customerRecord.findFirst({
      where: { AND: [available, { connection: { provider: { in: CRM_PROVIDERS } } }] }, orderBy,
    }) ?? tx.customerRecord.findFirst({ where: available, orderBy });
  }
  const [account, deal, contact] = await Promise.all([
    authoritative({ kind: "ACCOUNT" }),
    scope.dealId ? authoritative({ kind: "DEAL", dealId: scope.dealId }) : null,
    scope.contactId ? authoritative({ kind: "CONTACT", contactId: scope.contactId }) : null,
  ]);
  if (!account || (scope.dealId && !deal) || (scope.contactId && !contact)) {
    throw new ContextError("Customer, deal, or contact not found.", 404);
  }
  return { account, deal, contact };
}

export function recordView(record: CustomerRecord, catalog = false) {
  const entityId = record.kind === "ACCOUNT" ? record.accountId
    : record.kind === "DEAL" ? record.dealId : record.kind === "CONTACT" ? record.contactId : null;
  return {
    id: catalog && entityId ? entityId : record.id,
    recordId: record.id,
    title: record.title,
    kind: record.kind,
    fields: parseObject(record.fieldsJson),
    occurredAt: record.occurredAt,
    updatedAt: record.sourceUpdatedAt ?? record.syncedAt,
    visibility: record.visibility,
    connectionId: record.connectionId,
    accountId: record.accountId,
    dealId: record.dealId,
    contactId: record.contactId,
    url: record.sourceUrl,
    text: record.text,
  };
}

function catalogView(rows: CustomerRecord[]) {
  const unique = new Map<string, ReturnType<typeof recordView>>();
  for (const row of rows) {
    const view = recordView(row, true);
    if (!unique.has(view.id)) unique.set(view.id, view);
  }
  return [...unique.values()];
}

export async function listAccounts(tx: ContextDb, viewer: Viewer, query: string, offset: number) {
  const scope = {
    ...visibleRecord(viewer),
    kind: "ACCOUNT",
    matchStatus: { in: LINKED },
    ...(query ? { title: { contains: query, mode: "insensitive" as const } } : {}),
  };
  const rows = await tx.customerRecord.findMany({
    where: scope, orderBy: [{ title: "asc" }, { syncedAt: "desc" }, { id: "asc" }],
    skip: offset, take: 100,
  });
  return { accounts: catalogView(rows), nextOffset: rows.length === 100 ? offset + 100 : null };
}

function evidenceWhere(viewer: Viewer, scope: Scope, forBrief: boolean): Prisma.CustomerRecordWhereInput {
  const visibility = visibleRecord(viewer);
  return {
    ...visibility, accountId: scope.accountId, matchStatus: { in: LINKED },
    kind: { in: ["EVIDENCE", "PIPELINE_EVENT"] },
    ...(forBrief || scope.dealId ? { OR: [{ dealId: null }, ...(scope.dealId ? [{ dealId: scope.dealId }] : [])] } : {}),
    AND: [visibility, ...(scope.contactId ? [{ OR: [{ contactId: null }, { contactId: scope.contactId }] }] : [])],
    // A queued file has an identifier but isn't evidence until processed.
    NOT: { fileJob: { status: { in: ["UPLOADING", "QUEUED", "PROCESSING", "ERROR", "PURGE"] } } },
  };
}

export async function customerTimeline(tx: ContextDb, viewer: Viewer, scope: Scope) {
  const { account } = await assertScope(tx, viewer, scope);
  const where = { ...visibleRecord(viewer), accountId: scope.accountId, matchStatus: { in: LINKED } };
  const [contacts, deals, evidence, fileJobs] = await Promise.all([
    tx.customerRecord.findMany({ where: { ...where, kind: "CONTACT" }, orderBy: [{ title: "asc" }, { syncedAt: "desc" }], take: 150 }),
    tx.customerRecord.findMany({ where: { ...where, kind: "DEAL" }, orderBy: [{ title: "asc" }, { syncedAt: "desc" }], take: 150 }),
    tx.customerRecord.findMany({ where: evidenceWhere(viewer, scope, false), orderBy: [{ occurredAt: { sort: "desc", nulls: "last" } }, { syncedAt: "desc" }], take: 100 }),
    tx.customerFileJob.findMany({
      where: { orgId: viewer.orgId, record: where, status: { notIn: ["READY", "PURGE"] } },
      select: { id: true, recordId: true, fileName: true, status: true }, take: 30,
    }),
  ]);
  return { account: recordView(account, true), contacts: catalogView(contacts), deals: catalogView(deals), evidence: evidence.map((row) => recordView(row)), fileJobs };
}

const objectionWords = /\b(can't|cannot|won't|not until|concern|too expensive|risk|block|objection|hesitant|unless)\b/i;
const needWords = /\b(need|must|require|want|should|priority|goal|looking for|struggling)\b/i;

export function buyerHighlights(rows: { id: string; text: string | null }[]) {
  const facts: string[] = [];
  const painPoints: string[] = [];
  const objections: string[] = [];
  const seen = new Set<string>();
  const sources: { id: string; excerpt: string }[] = [];
  for (const row of rows) {
    if (facts.length >= 5) break;
    const lines = (row.text ?? "").split(/(?<=[.!?])\s+|\n+/);
    for (const raw of lines) {
      const line = shortText(raw, 320);
      if (line.length < 18 || seen.has(line.toLowerCase())) continue;
      seen.add(line.toLowerCase());
      sources.push({ id: row.id, excerpt: line });
      facts.push(line);
      if (objectionWords.test(line)) objections.push(line);
      else if (needWords.test(line)) painPoints.push(line);
      if (facts.length >= 5 || sources.filter((source) => source.id === row.id).length >= 2) break;
    }
  }
  return { facts, painPoints, objections, sources };
}

function stageRehearsal(deal: CustomerRecord | null) {
  if (!deal) return {
    callType: "discovery",
    objective: "Understand the buyer’s priorities and agree on a useful next step.",
    assumption: "Treat this as an early conversation. Ask why the discussion is worth the buyer’s time.",
  };
  const fields = parseObject(deal.fieldsJson);
  const stage = shortText(fields.stage ?? fields.StageName ?? fields.dealstage, 120).toLowerCase();
  if (/procurement|legal|negotiat|contract|closing/.test(stage)) return {
    callType: "negotiation",
    objective: "Surface unresolved approval requirements and confirm who owns the next step.",
    assumption: "Treat this as an approval discussion. Ask what would need to happen before either side commits; do not assume anyone has approved the purchase.",
  };
  if (/renew|upsell|expand/.test(stage)) return {
    callType: "renewal",
    objective: "Clarify renewal or expansion criteria and agree on a next step.",
    assumption: "Ask how the proposed next step would improve results for the buyer. Do not invent usage, outcomes, or renewal dates.",
  };
  if (/proposal|demo|evaluat|pilot|technical/.test(stage)) return {
    callType: "demo",
    objective: "Clarify the buyer’s evaluation criteria and confirm how they will assess the solution.",
    assumption: "Treat this as an evaluation. Ask what would demonstrate that the solution fits the buyer’s needs.",
  };
  return {
    callType: "discovery",
    objective: "Clarify the buyer’s priorities and agree on the next step for this opportunity.",
    assumption: "Explore what would make a next conversation useful before agreeing to one.",
  };
}

export async function draftCustomerBrief(tx: ContextDb, viewer: Viewer, scope: Scope, scenarioId?: string) {
  const { account, deal, contact } = await assertScope(tx, viewer, scope);
  const stage = stageRehearsal(deal);
  let scenario = await tx.scenario.findFirst({
    where: { orgId: viewer.orgId, ...(scenarioId ? { id: scenarioId } : { callType: stage.callType }) },
    select: { id: true, callType: true, title: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (!scenario && !scenarioId) {
    const templateNames: Record<string, string> = {
      discovery: "Customer discovery practice", negotiation: "Customer approval and negotiation",
      demo: "Customer evaluation practice", renewal: "Customer renewal practice",
    };
    const id = `customer-practice-${stage.callType}-${viewer.orgId}`;
    scenario = await tx.scenario.upsert({
      where: { id },
      update: {},
      create: {
        id, orgId: viewer.orgId, title: templateNames[stage.callType], callType: stage.callType,
        personaJson: JSON.stringify({ name: "Buyer", title: "Decision-maker", company: "Customer", personality: "Professional", painPoints: [], objections: [] }),
      },
      select: { id: true, callType: true, title: true },
    });
  }
  if (!scenario) throw new ContextError("Select an existing role-play template.", 404);
  const where = evidenceWhere(viewer, scope, true);
  const [timeline, attributed] = await Promise.all([
    tx.customerRecord.findMany({ where, orderBy: [{ occurredAt: { sort: "desc", nulls: "last" } }, { syncedAt: "desc" }, { id: "asc" }], take: 12 }),
    tx.customerRecord.findMany({
      where: { AND: [where, {
        visibility: "BUYER",
        ...(scope.dealId ? { dealId: scope.dealId } : {}),
        ...(scope.contactId ? { contactId: scope.contactId } : {}),
      }] },
      orderBy: [{ occurredAt: { sort: "desc", nulls: "last" } }, { syncedAt: "desc" }, { id: "asc" }],
      take: 10,
    }),
  ]);
  const { sources, ...highlights } = buyerHighlights(attributed);
  const used = new Map([account, ...(deal ? [deal] : []), ...(contact ? [contact] : []), ...timeline,
    ...attributed.filter((row) => sources.some((source) => source.id === row.id))].map((row) => [row.id, row]));
  const sourcesById = new Map([...used].map(([id, row]) => [id, shortText(row.text, 500)]));
  const buyer = {
    ...highlights,
    company: account.title,
    personaName: contact?.title,
    personaTitle: shortText(parseObject(contact?.fieldsJson ?? "{}").title, 140) || undefined,
    situation: stage.assumption,
  };
  const seller = {
    facts: deal ? [deal.title, ...Object.entries(parseObject(deal.fieldsJson))
      .filter(([, value]) => typeof value === "number" || typeof value === "string")
      .slice(0, 10).map(([field, value]) => `${field}: ${shortText(String(value), 260)}`)] : [],
    evidence: [...used.values()].map((row) => ({
      ...recordView(row), text: sourcesById.get(row.id), excerpts: sources.filter(({ id }) => id === row.id).map(({ excerpt }) => excerpt),
    })),
  };
  const fingerprint = createHash("sha256").update(JSON.stringify([
    scope, scenario.id, ...[...used.values()].map((row) =>
      [row.id, row.syncedAt.toISOString(), row.matchStatus, row.title, row.fieldsJson, row.text, row.visibility]),
  ])).digest("hex");
  return {
    title: `${account.title} — ${deal?.title ?? scenario.title}`.slice(0, 220),
    objective: stage.objective, buyer, seller, scenarioId: scenario.id, scenarioTitle: scenario.title,
    evidenceIds: [...used.keys()], fingerprint,
  };
}
