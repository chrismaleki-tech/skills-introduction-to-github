import { describeDemoRequest } from "./demo-leads";
import { isHubspotOwner, prismaHubspotLinkStore, type HubspotLinkStore } from "./hubspot-link";

// Homepage demo requests become a HubSpot contact, company, and an open deal
// so the portal's pipeline and deal workflows can enroll them. Account signups
// become contacts, without a deal. A paid subscription marks that same contact
// as a customer. A private-app token is enough: this is Erota's own CRM, not a
// per-customer connection. With HUBSPOT_ACCESS_TOKEN unset, the form, signup,
// and Stripe webhook still succeed.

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

export type HubspotSignup = {
  email: string;
  name: string;
};

export type HubspotSignupResult =
  | { status: "skipped" }
  | { status: "synced"; contactId: string; created: boolean };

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

export function signupContactProperties(signup: HubspotSignup, includeLifecycle: boolean): Record<string, string> {
  const { firstname, lastname } = splitPersonName(signup.name);
  const properties: Record<string, string> = {
    email: signup.email,
    firstname: firstname || signup.email.split("@")[0] || signup.email,
  };
  if (lastname) properties.lastname = lastname;
  // Only on create. A demo request may already have marked this person a lead,
  // and a later signup must not move them backwards.
  if (includeLifecycle) properties.lifecyclestage = "subscriber";
  return properties;
}

export function subscriptionContactProperties(person: HubspotSignup): Record<string, string> {
  const properties = signupContactProperties(person, false);
  properties.lifecyclestage = "customer";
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

export function chooseOpenStage(pipeline: Pipeline): string {
  const stages = [...(pipeline.stages ?? [])].sort(
    (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0),
  );
  const open = stages.find((stage) => stage.metadata?.isClosed !== "true");
  if (!open) throw new Error(`HubSpot pipeline "${pipeline.id}" has no open stage.`);
  return open.id;
}

// A stage id on its own belongs to whichever pipeline actually contains it.
// Pairing it with the portal default makes HubSpot reject the deal.
export function placementFromPipelines(
  pipelines: Pipeline[],
  preferredPipeline?: string,
  preferredStage?: string,
): { pipelineId: string; stageId: string } {
  if (!pipelines.length) throw new Error("HubSpot has no deal pipelines.");
  if (preferredStage && !preferredPipeline) {
    const owner = pipelines.find((pipeline) => pipeline.stages?.some((stage) => stage.id === preferredStage));
    if (!owner) {
      throw new Error(
        `HubSpot stage "${preferredStage}" was not found in any pipeline. Set HUBSPOT_PIPELINE_ID to the pipeline that contains it.`,
      );
    }
    return { pipelineId: owner.id, stageId: preferredStage };
  }
  const pipeline = choosePipeline(pipelines, preferredPipeline);
  if (preferredStage) {
    if (!pipeline.stages?.some((stage) => stage.id === preferredStage)) {
      throw new Error(`HubSpot stage "${preferredStage}" is not in pipeline "${pipeline.id}".`);
    }
    return { pipelineId: pipeline.id, stageId: preferredStage };
  }
  return { pipelineId: pipeline.id, stageId: chooseOpenStage(pipeline) };
}

export async function syncLeadToHubSpot(
  lead: HubspotLead,
  fetchImpl: FetchLike = fetch,
  linkStore: HubspotLinkStore = prismaHubspotLinkStore(),
): Promise<HubspotSyncResult> {
  if (!hubspotConfigured()) return { status: "skipped" };

  const [placement, contactId, companyId] = await Promise.all([
    resolveDealPlacement(fetchImpl),
    upsertContact(lead, fetchImpl),
    lead.company.trim()
      ? findOrCreateCompany(lead.company.trim(), fetchImpl, linkStore)
      : Promise.resolve(null),
  ]);

  if (companyId) {
    await associate("contacts", contactId, "companies", companyId, fetchImpl);
  }

  const dealName = hubspotDealName(lead);
  const { id: dealId, created } = await findOrCreateDeal(
    dealName,
    placement,
    lead,
    fetchImpl,
    linkStore,
  );

  await associate("deals", dealId, "contacts", contactId, fetchImpl);
  if (companyId) await associate("deals", dealId, "companies", companyId, fetchImpl);

  return {
    status: "synced",
    contactId,
    companyId,
    dealId,
    createdDeal: created,
  };
}

// A new Erota account. No company and no deal: invited teammates and solo
// signups would otherwise open pipeline deals that nobody requested.
export async function syncSignupToHubSpot(
  signup: HubspotSignup,
  fetchImpl: FetchLike = fetch,
): Promise<HubspotSignupResult> {
  if (!hubspotConfigured()) return { status: "skipped" };
  const email = signup.email.trim().toLowerCase();
  const named = { email, name: signup.name.trim() };
  const { id, created } = await upsertContactRecord(
    email,
    signupContactProperties(named, true),
    signupContactProperties(named, false),
    fetchImpl,
  );
  return { status: "synced", contactId: id, created };
}

// A paid Erota subscription. Updates the existing contact when the email
// matches a demo request or trial signup, and creates one when it does not.
// No deal: the sales pipeline stays for demo requests.
export async function syncSubscriptionToHubSpot(
  person: HubspotSignup,
  fetchImpl: FetchLike = fetch,
): Promise<HubspotSignupResult> {
  if (!hubspotConfigured()) return { status: "skipped" };
  const email = person.email.trim().toLowerCase();
  const named = { email, name: person.name.trim() };
  const properties = subscriptionContactProperties(named);
  const { id, created } = await upsertContactRecord(email, properties, properties, fetchImpl);
  return { status: "synced", contactId: id, created };
}

async function resolveDealPlacement(fetchImpl: FetchLike): Promise<{ pipelineId: string; stageId: string }> {
  const preferredPipeline = process.env.HUBSPOT_PIPELINE_ID?.trim();
  const preferredStage = process.env.HUBSPOT_DEAL_STAGE_ID?.trim();
  const body = await hubspot<{ results?: Pipeline[] }>(
    "/crm/v3/pipelines/deals",
    { method: "GET" },
    fetchImpl,
  );
  return placementFromPipelines(body.results ?? [], preferredPipeline, preferredStage);
}

async function findOrCreateCompany(
  name: string,
  fetchImpl: FetchLike,
  linkStore: HubspotLinkStore,
): Promise<string> {
  const key = `company:${name.trim().toLowerCase()}`;
  return claimRecord(linkStore, key, "companyId", async () => {
    const found = await searchCompany(name, fetchImpl);
    return found ?? (await createCompany(name, fetchImpl));
  });
}

async function findOrCreateDeal(
  dealName: string,
  placement: { pipelineId: string; stageId: string },
  lead: HubspotLead,
  fetchImpl: FetchLike,
  linkStore: HubspotLinkStore,
): Promise<{ id: string; created: boolean }> {
  const key = `deal:${placement.pipelineId}:${dealName.trim().toLowerCase()}`;
  let created = false;
  const id = await claimRecord(
    linkStore,
    key,
    "dealId",
    async () => {
      const found = await findOpenDeal(dealName, placement.pipelineId, fetchImpl);
      if (found) return found;
      created = true;
      return createDeal(dealProperties(lead, placement.pipelineId, placement.stageId), fetchImpl);
    },
    (dealId) => dealIsOpen(dealId, fetchImpl),
  );
  return { id, created };
}

// The first caller creates the HubSpot record. Anyone else waits for that id
// instead of searching an index that does not show new records yet.
async function claimRecord(
  linkStore: HubspotLinkStore,
  key: string,
  field: "companyId" | "dealId",
  create: () => Promise<string>,
  stillUsable?: (id: string) => Promise<boolean>,
): Promise<string> {
  // A closed deal can be reopened by several overlapping submissions. Only one
  // wins the claim; the others have to wait for its replacement instead of
  // failing because the saved id was already cleared.
  for (let attempt = 0; attempt < 5; attempt++) {
    const claim = await linkStore.claim(key);
    if (isHubspotOwner(claim)) {
      return finishClaim(linkStore, key, claim.claimId, field, create);
    }
    const existing = claim[field];
    if (!existing) throw new Error(`HubSpot ${field} for ${key} is still being created.`);
    if (!stillUsable || (await stillUsable(existing))) return existing;
    const reopened = await linkStore.reopen(key, field, existing);
    if (reopened && isHubspotOwner(reopened)) {
      return finishClaim(linkStore, key, reopened.claimId, field, create);
    }
  }
  throw new Error(`HubSpot ${field} for ${key} changed while it was being replaced.`);
}

async function finishClaim(
  linkStore: HubspotLinkStore,
  key: string,
  claimId: string,
  field: "companyId" | "dealId",
  create: () => Promise<string>,
): Promise<string> {
  try {
    const id = await create();
    await linkStore.complete(key, claimId, { [field]: id });
    return id;
  } catch (error) {
    await linkStore.release(key, claimId);
    throw error;
  }
}

async function dealIsOpen(dealId: string, fetchImpl: FetchLike): Promise<boolean> {
  try {
    const deal = await hubspot<{ properties?: { hs_is_closed?: string } }>(
      `/crm/v3/objects/deals/${encodeURIComponent(dealId)}?properties=hs_is_closed`,
      { method: "GET" },
      fetchImpl,
    );
    return deal.properties?.hs_is_closed !== "true";
  } catch (error) {
    if (error instanceof HubspotRequestError && error.status === 404) return false;
    throw error;
  }
}

async function upsertContact(lead: HubspotLead, fetchImpl: FetchLike): Promise<string> {
  const { id } = await upsertContactRecord(
    lead.email,
    contactProperties(lead, true),
    contactProperties(lead, false),
    fetchImpl,
  );
  return id;
}

async function upsertContactRecord(
  email: string,
  createProperties: Record<string, string>,
  updateProperties: Record<string, string>,
  fetchImpl: FetchLike,
): Promise<{ id: string; created: boolean }> {
  try {
    const created = await hubspot<{ id: string }>(
      "/crm/v3/objects/contacts",
      { method: "POST", body: JSON.stringify({ properties: createProperties }) },
      fetchImpl,
    );
    return { id: created.id, created: true };
  } catch (error) {
    if (!(error instanceof HubspotRequestError) || !isExistingRecord(error)) throw error;
  }
  const updated = await hubspot<{ id: string }>(
    `/crm/v3/objects/contacts/${encodeURIComponent(email)}?idProperty=email`,
    { method: "PATCH", body: JSON.stringify({ properties: updateProperties }) },
    fetchImpl,
  );
  return { id: updated.id, created: false };
}

async function searchCompany(name: string, fetchImpl: FetchLike): Promise<string | null> {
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
  return found.results?.[0]?.id ?? null;
}

async function createCompany(name: string, fetchImpl: FetchLike): Promise<string> {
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
