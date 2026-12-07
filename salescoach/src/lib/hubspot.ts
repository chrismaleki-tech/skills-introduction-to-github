import { describeDemoRequest } from "./demo-leads";

// Homepage demo requests become a HubSpot contact, company, and an open deal
// so the portal's pipeline and deal workflows can enroll them. A private-app
// token is enough: this is Erota's own CRM, not a per-customer connection.
// With HUBSPOT_ACCESS_TOKEN unset, the form still saves the lead locally.

const HUBSPOT_API = "https://api.hubapi.com";

export type HubspotLead = {
  id: string;
  name: string;
  email: string;
  company: string;
  source: string;
};

export type HubspotSyncResult =
  | { status: "skipped" }
  | { status: "synced"; contactId: string; companyId: string | null; dealId: string; createdDeal: boolean };

type FetchLike = typeof fetch;

type HubspotErrorBody = { message?: string };

export class HubspotRequestError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    message: string,
  ) {
    super(`HubSpot ${status} on ${path}: ${message}`);
  }
}

export function hubspotConfigured(): boolean {
  return Boolean(process.env.HUBSPOT_ACCESS_TOKEN?.trim());
}

export function splitPersonName(name: string): { firstname: string; lastname: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstname: "", lastname: "" };
  if (parts.length === 1) return { firstname: parts[0], lastname: "" };
  return { firstname: parts[0], lastname: parts.slice(1).join(" ") };
}

export function hubspotDealName(lead: Pick<HubspotLead, "company" | "name" | "email">): string {
  const person = lead.name.trim() || lead.email;
  const company = lead.company.trim();
  return company ? `${company} — ${person}` : `${person} — Erota demo`;
}

export function contactProperties(lead: HubspotLead, includeLifecycle: boolean): Record<string, string> {
  const { firstname, lastname } = splitPersonName(lead.name);
  const described = describeDemoRequest(lead.source);
  const properties: Record<string, string> = {
    email: lead.email,
    firstname,
    company: lead.company,
  };
  if (lastname) properties.lastname = lastname;
  if (described.role !== "—") properties.jobtitle = described.role;
  if (includeLifecycle) properties.lifecyclestage = "lead";
  return properties;
}

export function dealProperties(
  lead: HubspotLead,
  pipelineId: string,
  stageId: string,
): Record<string, string> {
  const described = describeDemoRequest(lead.source);
  const lines = [`Erota demo request ${lead.id}`];
  if (described.role !== "—") lines.push(`Role: ${described.role}`);
  if (described.teamSize !== "—") lines.push(`Team size: ${described.teamSize}`);
  lines.push(`Source: ${lead.source}`);
  return {
    dealname: hubspotDealName(lead),
    pipeline: pipelineId,
    dealstage: stageId,
    description: lines.join("\n"),
  };
}

type PipelineStage = { id: string; displayOrder?: number; metadata?: { isClosed?: string } };
type Pipeline = { id: string; stages?: PipelineStage[] };

export function choosePipeline(pipelines: Pipeline[], preferredId?: string): Pipeline {
  if (preferredId) {
    const match = pipelines.find((pipeline) => pipeline.id === preferredId);
    if (!match) throw new Error(`HubSpot pipeline "${preferredId}" was not found.`);
    return match;
  }
  return pipelines.find((pipeline) => pipeline.id === "default") ?? pipelines[0];
}

export function chooseOpenStage(pipeline: Pipeline, preferredId?: string): string {
  if (preferredId) return preferredId;
  const stages = [...(pipeline.stages ?? [])].sort(
    (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0),
  );
  const open = stages.find((stage) => stage.metadata?.isClosed !== "true");
  if (!open) throw new Error(`HubSpot pipeline "${pipeline.id}" has no open stage.`);
  return open.id;
}

export async function syncLeadToHubSpot(
  lead: HubspotLead,
  fetchImpl: FetchLike = fetch,
): Promise<HubspotSyncResult> {
  if (!hubspotConfigured()) return { status: "skipped" };

  const [placement, contactId, companyId] = await Promise.all([
    resolveDealPlacement(fetchImpl),
    upsertContact(lead, fetchImpl),
    lead.company.trim() ? findOrCreateCompany(lead.company.trim(), fetchImpl) : Promise.resolve(null),
  ]);

  if (companyId) {
    await associate("contacts", contactId, "companies", companyId, fetchImpl);
  }

  const dealName = hubspotDealName(lead);
  const existingDealId = await findOpenDeal(dealName, placement.pipelineId, fetchImpl);
  const dealId =
    existingDealId ??
    (await createDeal(dealProperties(lead, placement.pipelineId, placement.stageId), fetchImpl));

  await associate("deals", dealId, "contacts", contactId, fetchImpl);
  if (companyId) await associate("deals", dealId, "companies", companyId, fetchImpl);

  return {
    status: "synced",
    contactId,
    companyId,
    dealId,
    createdDeal: !existingDealId,
  };
}

async function resolveDealPlacement(fetchImpl: FetchLike): Promise<{ pipelineId: string; stageId: string }> {
  const preferredPipeline = process.env.HUBSPOT_PIPELINE_ID?.trim();
  const preferredStage = process.env.HUBSPOT_DEAL_STAGE_ID?.trim();
  if (preferredPipeline && preferredStage) {
    return { pipelineId: preferredPipeline, stageId: preferredStage };
  }
  const body = await hubspot<{ results?: Pipeline[] }>(
    "/crm/v3/pipelines/deals",
    { method: "GET" },
    fetchImpl,
  );
  const pipeline = choosePipeline(body.results ?? [], preferredPipeline);
  return { pipelineId: pipeline.id, stageId: chooseOpenStage(pipeline, preferredStage) };
}

async function upsertContact(lead: HubspotLead, fetchImpl: FetchLike): Promise<string> {
  try {
    const created = await hubspot<{ id: string }>(
      "/crm/v3/objects/contacts",
      { method: "POST", body: JSON.stringify({ properties: contactProperties(lead, true) }) },
      fetchImpl,
    );
    return created.id;
  } catch (error) {
    if (!(error instanceof HubspotRequestError) || !isExistingRecord(error)) throw error;
  }
  const updated = await hubspot<{ id: string }>(
    `/crm/v3/objects/contacts/${encodeURIComponent(lead.email)}?idProperty=email`,
    { method: "PATCH", body: JSON.stringify({ properties: contactProperties(lead, false) }) },
    fetchImpl,
  );
  return updated.id;
}

async function findOrCreateCompany(name: string, fetchImpl: FetchLike): Promise<string> {
  const found = await hubspot<{ results?: { id: string }[] }>(
    "/crm/v3/objects/companies/search",
    {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [{ filters: [{ propertyName: "name", operator: "EQ", value: name }] }],
        limit: 1,
      }),
    },
    fetchImpl,
  );
  if (found.results?.[0]?.id) return found.results[0].id;
  const created = await hubspot<{ id: string }>(
    "/crm/v3/objects/companies",
    { method: "POST", body: JSON.stringify({ properties: { name } }) },
    fetchImpl,
  );
  return created.id;
}

async function findOpenDeal(dealName: string, pipelineId: string, fetchImpl: FetchLike): Promise<string | null> {
  const found = await hubspot<{ results?: { id: string }[] }>(
    "/crm/v3/objects/deals/search",
    {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [
          {
            filters: [
              { propertyName: "dealname", operator: "EQ", value: dealName },
              { propertyName: "pipeline", operator: "EQ", value: pipelineId },
              { propertyName: "hs_is_closed", operator: "EQ", value: "false" },
            ],
          },
        ],
        limit: 1,
      }),
    },
    fetchImpl,
  );
  return found.results?.[0]?.id ?? null;
}

async function createDeal(properties: Record<string, string>, fetchImpl: FetchLike): Promise<string> {
  const created = await hubspot<{ id: string }>(
    "/crm/v3/objects/deals",
    { method: "POST", body: JSON.stringify({ properties }) },
    fetchImpl,
  );
  return created.id;
}

async function associate(
  fromType: string,
  fromId: string,
  toType: string,
  toId: string,
  fetchImpl: FetchLike,
): Promise<void> {
  await hubspot(
    `/crm/v4/objects/${fromType}/${fromId}/associations/default/${toType}/${toId}`,
    { method: "PUT" },
    fetchImpl,
  );
}

function isExistingRecord(error: HubspotRequestError): boolean {
  return error.status === 409 || /already exists/i.test(error.message);
}

async function hubspot<T>(path: string, init: RequestInit, fetchImpl: FetchLike): Promise<T> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
  if (!token) throw new Error("HUBSPOT_ACCESS_TOKEN is missing");
  const response = await fetchImpl(`${HUBSPOT_API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  let body: HubspotErrorBody | null = null;
  if (text) {
    try {
      body = JSON.parse(text) as HubspotErrorBody;
    } catch {
      body = { message: text.slice(0, 300) };
    }
  }
  if (!response.ok) {
    throw new HubspotRequestError(response.status, path.split("?")[0], body?.message || response.statusText);
  }
  return (body ?? {}) as T;
}
