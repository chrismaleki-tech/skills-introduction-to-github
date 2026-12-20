import type { ExternalRef, SourceAdapter, SourceRecord } from "../contract";
import {
  canonical, configuredFields, cursorFor, customValues, id, object, opaque, paceFor, readApi, requiredId, responseRows,
  selected, string, timestamp, windowFor,
} from "./http";

const SYSTEM = "HUBSPOT";
const ORIGIN = "https://api.hubapi.com";
const PAGE_SIZE = 25;
const MAX_ASSOCIATION_PAGES = 4;
const objects = [
  {
    name: "companies", kind: "ACCOUNT", typeId: "0-2", modified: "hs_lastmodifieddate",
    extras: ["name"],
    fields: { domain: "domain", website: "website", industry: "industry", ownerId: "hubspot_owner_id" },
  },
  {
    name: "contacts", kind: "CONTACT", typeId: "0-1", modified: "lastmodifieddate",
    extras: ["firstname", "lastname"],
    fields: { email: "email", role: "jobtitle", ownerId: "hubspot_owner_id" },
  },
  {
    name: "deals", kind: "DEAL", typeId: "0-3", modified: "hs_lastmodifieddate",
    extras: ["dealname"],
    fields: { stage: "dealstage", pipeline: "pipeline", amount: "amount", closeDate: "closedate", ownerId: "hubspot_owner_id" },
  },
] as const;

function hubId(value: unknown): string {
  const key = requiredId(value, SYSTEM);
  if (!/^\d{1,20}$/.test(key)) throw new Error(`${SYSTEM}: invalid numerical ID`);
  return key;
}

function after(response: Record<string, unknown>) {
  const value = object(object(response.paging).next).after;
  return opaque(typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value, SYSTEM);
}

function preserveAssociationId(key: string, value: unknown, context?: { source?: string }) {
  // v4 uses an int64 for toObjectId. With JSON.parse source context (Node 22+),
  // retain its exact decimal value instead of taking the rounded IEEE double.
  return key === "toObjectId" && typeof value === "number" && /^\d+$/.test(context?.source ?? "") ? context?.source : value;
}

async function associations(
  read: ReturnType<typeof readApi>,
  from: "contacts" | "deals",
  to: "companies" | "contacts",
  keys: string[],
  refs: Map<string, ExternalRef[]>,
) {
  const kind = to === "companies" ? "ACCOUNT" : "CONTACT";
  const endpoint = new URL(`/crm/v4/associations/${from}/${to}/batch/read`, ORIGIN);
  let inputs: { id: string; after?: string }[] = keys.map(id => ({ id }));
  const visited = new Map<string, Set<string>>();
  for (let page = 0; inputs.length; page++) {
    if (page === MAX_ASSOCIATION_PAGES) throw new Error(`${SYSTEM}: association paging exceeded limits`);
    const active = new Set(inputs.map(input => input.id));
    const response = await read(endpoint, { body: { inputs }, reviver: preserveAssociationId });
    if (response.status !== "COMPLETE" || Number(response.numErrors) > 0) throw new Error(`${SYSTEM}: incomplete association batch`);
    inputs = [];
    for (const result of responseRows(response.results, SYSTEM, PAGE_SIZE)) {
      const source = hubId(object(result.from).id);
      if (!active.delete(source)) throw new Error(`${SYSTEM}: unexpected association result`);
      const targets = refs.get(source) ?? [];
      for (const target of responseRows(result.to, SYSTEM, 1_000)) {
        targets.push({ system: SYSTEM, kind, id: hubId(target.toObjectId) });
      }
      refs.set(source, targets);
      const token = after(result);
      if (token) {
        const seen = visited.get(source) ?? new Set<string>();
        if (seen.has(token)) throw new Error(`${SYSTEM}: repeated association cursor`);
        seen.add(token);
        visited.set(source, seen);
        inputs.push({ id: source, after: token });
      }
    }
  }
}

function stageEvents(
  key: string,
  history: unknown,
  refs: ExternalRef[],
  range: ReturnType<typeof windowFor>,
  url?: string,
): SourceRecord[] {
  if (history === undefined) return [];
  const records = new Map<string, SourceRecord>();
  for (const row of responseRows(history, SYSTEM, 1_000)) {
    const occurredAt = timestamp(row.timestamp);
    if (!occurredAt) throw new Error(`${SYSTEM}: invalid stage history timestamp`);
    const stage = id(row.value);
    if (!stage || occurredAt < range.since || occurredAt >= range.until) continue;
    const eventId = `${key}:stage:${occurredAt}:${stage}`;
    records.set(eventId, {
      kind: "PIPELINE_EVENT", id: eventId, title: stage, occurredAt, updatedAt: occurredAt, refs, url,
      fields: { stage, eventType: "DEAL_STAGE_CHANGE" },
    });
  }
  return [...records.values()];
}

/** https://developers.hubspot.com/docs/api-reference/legacy/crm/search-the-crm */
export const pullHubspot: SourceAdapter = async input => {
  const range = windowFor(input);
  const portal = input.config.portalId === undefined ? undefined : hubId(input.config.portalId);
  const history = input.config.includeDealStageHistory !== false;
  const archives = input.config.includeArchived !== false;
  const custom = configuredFields(input.config, SYSTEM, objects.map(source => source.kind), /^[a-zA-Z][a-zA-Z0-9_]{0,80}$/);
  const cursors = cursorFor(input, SYSTEM, `${portal ?? ""}/${history}/${archives}/${custom.cursorScope}`, range);
  const { phase, token } = cursors.read(objects.length * (archives ? 2 : 1));
  if (range.since === range.until) return { records: [] };
  const source = objects[phase % objects.length];
  const customColumns = custom.forKind(source.kind);
  const path = `/crm/v3/objects/${source.name}`;
  const archived = phase >= objects.length;
  // Five search requests per second per account. A missing portal ID conservatively
  // gives all unlabelled connections one process-local pacing bucket.
  const read = readApi(input, SYSTEM, ORIGIN, undefined, paceFor(`${SYSTEM}:${portal ?? "default"}`, 210));
  const nextPhase = () => phase + 1 < objects.length * (archives ? 2 : 1) ? cursors.encode(phase + 1) : undefined;
  const urlFor = (key: string) => portal ? `https://app.hubspot.com/contacts/${portal}/record/${source.typeId}/${key}` : undefined;
  if (archived) {
    // Search excludes archives. The objects list exposes archivedAt but cannot
    // filter it upstream, so page its archived results and apply the window here.
    const url = new URL(path, ORIGIN);
    url.searchParams.set("archived", "true");
    url.searchParams.set("limit", String(PAGE_SIZE));
    if (token) url.searchParams.set("after", token);
    const response = await read(url);
    const records = responseRows(response.results, SYSTEM, PAGE_SIZE).flatMap(row => {
      const at = timestamp(row.archivedAt);
      return row.archived === true && at && at >= range.since && at < range.until
        ? [canonical(SYSTEM, source.kind, hubId(row.id), { title: source.kind, deleted: true, updatedAt: at })]
        : [];
    });
    const continuation = after(response);
    return { records, nextCursor: continuation ? cursors.encode(phase, continuation) : nextPhase() };
  }

  const filter = (operator: string, value: string, propertyName: string = source.modified) => ({ propertyName, operator, value });
  const filters = [filter("GTE", String(Date.parse(range.since))), filter("LT", String(Date.parse(range.until)))];
  // Keyset paging on the unique numeric object ID keeps each query at page one:
  // HubSpot's offset paging stops at 10,000 rows, even in a single millisecond.
  if (token) filters.push(filter("GT", hubId(token), "hs_object_id"));
  const response = await read(new URL(`${path}/search`, ORIGIN), { body: {
    limit: PAGE_SIZE, filterGroups: [{ filters }], sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }],
    properties: [...new Set([source.modified, ...source.extras, ...Object.values(source.fields), ...customColumns])],
  } });
  const rows = responseRows(response.results, SYSTEM, PAGE_SIZE);
  const keys = rows.map(row => hubId(row.id));
  for (let i = 0; i < keys.length; i++) {
    const prior = i === 0 ? token : keys[i - 1];
    if (prior !== undefined && BigInt(keys[i]) <= BigInt(prior)) throw new Error(`${SYSTEM}: search order did not advance`);
  }
  const continuation = after(response);
  if (continuation && !keys.length) throw new Error(`${SYSTEM}: empty search page with continuation`);

  const active = keys.filter((_, index) => rows[index].archived !== true);
  const refs = new Map<string, ExternalRef[]>();
  if (source.name !== "companies" && active.length) {
    await associations(read, source.name, "companies", active, refs);
    if (source.name === "deals") await associations(read, "deals", "contacts", active, refs);
  }
  const stageHistories = new Map<string, unknown>();
  if (source.name === "deals" && history && active.length) {
    const batch = await read(new URL(`${path}/batch/read`, ORIGIN), {
      body: { inputs: active.map(id => ({ id })), propertiesWithHistory: ["dealstage"] },
    });
    if (batch.status !== "COMPLETE" || Number(batch.numErrors) > 0) throw new Error(`${SYSTEM}: incomplete deal history batch`);
    const relevant = new Set(active);
    for (const row of responseRows(batch.results, SYSTEM, PAGE_SIZE)) {
      const key = hubId(row.id);
      // HubSpot may resolve a merged ID to its survivor. Never attribute that
      // survivor's stage updates to the old search result.
      if (relevant.has(key)) stageHistories.set(key, object(row.propertiesWithHistory).dealstage);
    }
  }
  const records = rows.flatMap((row, i) => {
    const key = keys[i];
    const p = object(row.properties);
    const title = string(p.name) ?? string(p.dealname) ?? ([string(p.firstname), string(p.lastname)].filter(Boolean).join(" ") || key);
    const updatedAt = timestamp(row.archivedAt) ?? timestamp(p[source.modified]) ?? timestamp(row.updatedAt);
    const url = urlFor(key);
    const record = canonical(SYSTEM, source.kind, key, {
      title: title.slice(0, 512), fields: { ...selected(p, source.fields), ...customValues(p, customColumns) }, updatedAt, url,
      refs: refs.get(key), occurredAt: timestamp(row.createdAt), deleted: row.archived === true,
    });
    return [record, ...stageEvents(key, stageHistories.get(key), record.refs ?? [], range, url)];
  });
  if (records.length > 2_000) throw new Error(`${SYSTEM}: stage history exceeded page limits`);
  return { records, nextCursor: continuation ? cursors.encode(phase, keys[keys.length - 1]) : nextPhase() };
};
