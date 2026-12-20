import { createHash } from "node:crypto";
import type { ExternalRef, PullInput, SourceAdapter, SourceRecord } from "../contract";
import {
  bearer, configuredFields, cursorFor, customValues, id, list, object, opaque, originFor, paceFor, readApi, requiredId,
  responseRows, selected, SourceHttpError, string, timestamp, uniqueRefs, windowFor,
  type CrmProvider, type Json,
} from "./http";

const SYSTEM = "GONG";
const MAX_CALLS = 50; // Extensive limits pages to 50 when requesting trackerOccurrences.
const TRANSCRIPT_REQUESTS = 6;
const MAX_TRANSCRIPT_TEXT = 19_500;
const MAX_LOOKUP_REQUESTS = 24;
const MAX_ID_LOOKUP = 100;
const ALLOWLIST_PAGE_SIZE = 10;
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const MAX_CRM_CONTEXTS = 20;
const MAX_CRM_OBJECTS = 100;
const SUFFIXES = ["", ":buyer", ":seller"] as const;
type Side = "BUYER" | "SELLER";
type Media = "audio" | "video";
type BuyerSpeaker = { speakerId: string; contact?: ExternalRef };

function authFor(credentials: Json) {
  const token = bearer(credentials);
  if (token) return token;
  const accessKey = string(credentials.accessKey);
  const secret = string(credentials.accessKeySecret);
  if (!accessKey || !secret || !/^[\x21-\x39\x3b-\x7e]{1,2048}$/.test(accessKey) || !/^[\x21-\x7e]{1,2048}$/.test(secret)) {
    throw new Error(`${SYSTEM}: a bearer token or API key and secret are required`);
  }
  return `Basic ${Buffer.from(`${accessKey}:${secret}`).toString("base64")}`;
}

function gongCursor(response: Json) {
  return opaque(object(response.records).cursor, SYSTEM);
}

function callId(value: unknown): string {
  if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) throw new Error(`${SYSTEM}: invalid call ID`);
  return value;
}

function scopeFor(input: PullInput) {
  const origin = originFor(input.config.baseUrl ?? "https://api.gong.io", /^(?:[a-z0-9-]+\.)?api\.gong\.io$/, SYSTEM);
  const workspaceId = input.config.workspaceId === undefined ? undefined : requiredId(input.config.workspaceId, SYSTEM);
  const allow = input.config.callIds;
  if (allow !== undefined && (!Array.isArray(allow) || allow.length > 500)) throw new Error(`${SYSTEM}: invalid call allow-list`);
  const allowedIds = allow === undefined ? undefined : [...new Set(allow.map(callId))].sort();
  return { origin, workspaceId, allowedIds };
}

function gongApi(input: PullInput, origin: string) {
  return readApi(input, SYSTEM, origin, authFor(input.credentials), paceFor(origin, 350));
}

function contextRows(context: unknown) {
  const rows: { ref: ExternalRef; entry: Json }[] = [];
  for (const crm of list(context).slice(0, MAX_CRM_CONTEXTS).map(object)) {
    const raw = string(crm.system)?.toLowerCase();
    const system: CrmProvider | undefined = raw === "salesforce" ? "SALESFORCE" : raw === "hubspot" ? "HUBSPOT"
      : raw === "microsoftdynamic" || raw === "dynamics" ? "DYNAMICS" : undefined;
    if (!system) continue;
    for (const entry of list(crm.objects).slice(0, MAX_CRM_OBJECTS).map(object)) {
      const type = string(entry.objectType)?.toLowerCase();
      const kind = type === "account" || type === "company" ? "ACCOUNT" : type === "contact" ? "CONTACT"
        : type === "opportunity" || type === "deal" ? "DEAL" : undefined;
      const key = id(entry.objectId);
      if (kind && key) rows.push({ ref: { system, kind, id: key }, entry });
    }
  }
  return rows;
}

function crmRefs(context: unknown): ExternalRef[] {
  return uniqueRefs(contextRows(context).map(row => row.ref));
}

const CRM_FIELDS = new Map([
  ...["stage", "stagename", "dealstage", "salesstage"].map(name => [name, "stage"] as const),
  ...["amount", "estimatedvalue", "dealamount"].map(name => [name, "amount"] as const),
  ...["probability", "closeprobability", "hsdealstageprobability", "hsdealprobability"].map(name => [name, "probability"] as const),
  ...["closedate", "expectedclose", "expectedclosedate", "estimatedclosedate"].map(name => [name, "closeDate"] as const),
  ...["name", "dealname", "accountname"].map(name => [name, "name"] as const),
  ...["industry", "website", "domain"].map(name => [name, name] as const),
]);

function crmMetadata(context: unknown, custom: ReturnType<typeof configuredFields>) {
  return boundedMetadata(contextRows(context).flatMap(({ ref, entry }) => {
    if (ref.kind === "CONTACT") return [];
    const raw = list(entry.fields).slice(0, 200).map(object);
    const columns = custom.forKind(ref.kind);
    const standard: Json = {};
    for (const field of raw) {
      const property = string(field.name);
      if (!property) continue;
      const normalized = CRM_FIELDS.get(property.toLowerCase().replace(/[\W_]/g, ""));
      const value = field.value;
      if (normalized && (typeof value === "number" || typeof value === "boolean" || typeof value === "string")) {
        standard[normalized] = typeof value === "string" ? value.slice(0, 500) : value;
      }
    }
    const named = Object.fromEntries(raw.flatMap(field => typeof field.name === "string" && columns.includes(field.name)
      ? [[field.name, typeof field.value === "string" ? field.value.slice(0, 500) : field.value]] : []));
    const timing = entry.timing === "Now" || entry.timing === "TimeOfCall" ? entry.timing : undefined;
    return [{ ...ref, timing, ...standard, ...customValues(named, columns) }];
  }), 3_000);
}

function callUrl(raw: unknown, key: string): string | undefined {
  try {
    const url = new URL(string(raw) ?? "");
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
        !/^(?:[a-z0-9-]+\.)+gong\.io$/.test(url.hostname) || url.pathname !== "/call" ||
        !/^\d{1,20}$/.test(key) || url.searchParams.get("id") !== key) return undefined;
    return `${url.origin}/call?id=${key}`;
  } catch {
    return undefined;
  }
}

function boundedMetadata<T>(entries: T[], max: number): T[] {
  const result: T[] = [];
  let bytes = 2;
  for (const entry of entries.slice(0, 40)) {
    const length = JSON.stringify(entry).length + 1;
    if (bytes + length > max) break;
    bytes += length;
    result.push(entry);
  }
  return result;
}

function participants(call: Json) {
  // An ID claimed by two parties, or by a party without a clear affiliation,
  // is never a positive buyer attribution.
  const sellersOrUnknown = new Set<string>();
  const confirmedBuyers = new Map<string, Json>();
  const parties = list(call.parties).map(object);
  for (const party of parties) {
    const speaker = id(party.speakerId);
    if (!speaker) continue;
    if (party.affiliation === "External" && !confirmedBuyers.has(speaker)) confirmedBuyers.set(speaker, party);
    else sellersOrUnknown.add(speaker);
  }
  for (const speaker of sellersOrUnknown) confirmedBuyers.delete(speaker);
  let buyer: BuyerSpeaker | undefined;
  if (confirmedBuyers.size === 1) {
    const [[speakerId, party]] = confirmedBuyers;
    // Gong's ExternalPartyObject documents objectType and objectId. Only a
    // typed Contact on this speaker is an exact join, not a call-level ref,
    // a lead or a contact attached to another participant.
    const contexts = list(party.context);
    const complete = contexts.length <= MAX_CRM_CONTEXTS &&
      contexts.every(context => list(object(context).objects).length <= MAX_CRM_OBJECTS);
    const contacts = complete ? crmRefs(contexts).filter(ref => ref.kind === "CONTACT") : [];
    buyer = { speakerId, contact: contacts.length === 1 ? contacts[0] : undefined };
  }
  const details = parties.slice(0, 40).map(party => ({
    ...selected(party, { id: "id", name: "name", role: "title", speakerId: "speakerId", affiliation: "affiliation" }),
    refs: crmRefs(party.context).slice(0, 10),
  }));
  return { buyer, metadata: boundedMetadata(details, 4_000), partyRefs: uniqueRefs(details.flatMap(party => party.refs)) };
}

function tracking(call: Json) {
  const content = object(call.content);
  const trackers = list(content.trackers).slice(0, 40).map(object);
  const occurrences = (value: unknown, tracker: Json, phrase?: string) => list(value).slice(0, 12).map(row => ({
    ...selected(object(row), { startSeconds: "startTime", speakerId: "speakerId" }),
    trackerId: id(tracker.id),
    phrase,
  }));
  const hits = trackers.flatMap(tracker => [
    ...occurrences(tracker.occurrences, tracker),
    ...list(tracker.phrases).slice(0, 8).flatMap(entry => {
      const phrase = object(entry);
      return occurrences(phrase.occurrences, tracker, string(phrase.phrase)?.slice(0, 200));
    }),
  ]);
  return {
    trackers: boundedMetadata(trackers.map(tracker => selected(tracker, { id: "id", name: "name", type: "type", count: "count" })), 2_500),
    trackerOccurrences: boundedMetadata(hits, 3_000),
    topics: boundedMetadata(list(content.topics).slice(0, 40).flatMap(entry => {
      const name = string(object(entry).name);
      return name ? [name.slice(0, 200)] : [];
    }), 2_000),
  };
}

function tombstone(key: string): SourceRecord {
  return { kind: "EVIDENCE", id: key, title: "Removed Gong evidence", deleted: true };
}

function offset(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function formatOffset(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const seconds = (ms % 60_000) / 1000;
  return `${String(minutes).padStart(2, "0")}:${seconds.toFixed(3).padStart(6, "0")}`;
}

function transcriptRecords(
  key: string,
  transcript: unknown[],
  buyer: BuyerSpeaker | undefined,
  shared: Pick<SourceRecord, "occurredAt" | "updatedAt" | "url" | "refs" | "matchRequired">,
): SourceRecord[] {
  const sides: Record<Side, { text: string; truncated: boolean; count: number }> = {
    BUYER: { text: "", truncated: false, count: 0 },
    SELLER: { text: "", truncated: false, count: 0 },
  };
  for (const raw of transcript) {
    const monologue = object(raw);
    const speaker = id(monologue.speakerId);
    for (const rawSentence of list(monologue.sentences)) {
      const sentence = object(rawSentence);
      const text = string(sentence.text)?.trim();
      if (!text) continue;
      const start = offset(sentence.start);
      const end = offset(sentence.end);
      const timed = start !== undefined && end !== undefined && end >= start;
      // Bad/absent timestamps, like bad/absent speaker IDs, are kept out of
      // buyer knowledge; non-buyer speech preserves any timestamps we do have.
      const side = sides[buyer && speaker === buyer.speakerId && timed ? "BUYER" : "SELLER"];
      side.count++;
      if (side.truncated) continue;
      const timing = timed ? `[${formatOffset(start)}–${formatOffset(end)}] ` : "";
      const line = `${side.text ? "\n" : ""}${timing}${text}`;
      if (side.text.length + line.length > MAX_TRANSCRIPT_TEXT) {
        side.text += line.slice(0, MAX_TRANSCRIPT_TEXT - side.text.length).trimEnd();
        side.truncated = true;
      } else {
        side.text += line;
      }
    }
  }
  return (["BUYER", "SELLER"] as const).map(visibility => {
    const state = sides[visibility];
    const evidenceId = `${key}:${visibility.toLowerCase()}`;
    // A real, successfully read transcript supersedes stale attribution
    // from a previous sync (even if it now has no sentences on this side).
    if (!state.text) return tombstone(evidenceId);
    const refs = visibility === "BUYER"
      ? [...(shared.refs ?? []).filter(ref => ref.kind !== "CONTACT"), ...(buyer?.contact ? [buyer.contact] : [])]
      : shared.refs;
    return {
      kind: "EVIDENCE", id: evidenceId, ...shared, refs, matchRequired: !refs?.length, visibility, text: state.text,
      title: visibility === "BUYER" ? "Gong buyer transcript" : "Gong seller / unattributed transcript",
      fields: { callId: key, evidenceType: "TRANSCRIPT", sentenceCount: state.count, truncated: state.truncated },
    };
  });
}

async function fetchTranscripts(
  read: ReturnType<typeof readApi>,
  origin: string,
  range: { fromDateTime: string; toDateTime: string },
  keys: string[],
) {
  const endpoint = new URL("/v2/calls/transcript", origin);
  const result = new Map<string, unknown[]>();
  const pending: { callIds: string[]; cursor?: string }[] = keys.length ? [{ callIds: keys }] : [];
  const visited = new Set<string>();
  for (let i = 0; pending.length && i < TRANSCRIPT_REQUESTS; i++) {
    const item = pending.shift()!;
    let response: Json;
    try {
      response = await read(endpoint, { body: { filter: { ...range, callIds: item.callIds }, cursor: item.cursor } });
    } catch (error) {
      if (!(error instanceof SourceHttpError) || error.status !== 404 || item.cursor) throw error;
      // A pending recording can 404 the whole batch. Recover smaller
      // batches, but cap the requests so incomplete calls can't burn the quota.
      if (item.callIds.length > 1) {
        const mid = Math.floor(item.callIds.length / 2);
        pending.push({ callIds: item.callIds.slice(0, mid) }, { callIds: item.callIds.slice(mid) });
      }
      continue;
    }
    const allowed = new Set(item.callIds);
    for (const row of responseRows(response.callTranscripts, SYSTEM, 100)) {
      const key = requiredId(row.callId, SYSTEM);
      if (!allowed.has(key) || result.has(key) || !Array.isArray(row.transcript)) {
        throw new Error(`${SYSTEM}: unexpected transcript response`);
      }
      result.set(key, row.transcript);
    }
    const next = gongCursor(response);
    if (next) {
      if (visited.has(next)) throw new Error(`${SYSTEM}: repeated transcript cursor`);
      visited.add(next);
      pending.unshift({ callIds: item.callIds, cursor: next });
    }
  }
  if (pending.some(item => item.cursor)) throw new Error(`${SYSTEM}: transcript pagination exceeded limits`);
  return result;
}

type GongCall = { call: Json; meta: Json };
type GongRead = ReturnType<typeof readApi>;

async function lookupCalls(read: GongRead, origin: string, ids: string[], contentSelector?: Json) {
  const endpoint = new URL("/v2/calls/extensive", origin);
  const found = new Map<string, GongCall>();
  const pending: { callIds: string[]; cursor?: string }[] = ids.length ? [{ callIds: ids }] : [];
  const visited = new Set<string>();
  for (let count = 0; pending.length; count++) {
    if (count === MAX_LOOKUP_REQUESTS) throw new Error(`${SYSTEM}: call lookup exceeded request limits`);
    const request = pending.shift()!;
    let response: Json;
    try {
      response = await read(endpoint, { body: { filter: { callIds: request.callIds }, cursor: request.cursor, contentSelector } });
    } catch (error) {
      if (!(error instanceof SourceHttpError) || error.status !== 404 || request.cursor) throw error;
      // Some failed ID batches return 404 rather than the accessible subset.
      // A singleton 404 is definite absence; do not infer that for its peers.
      if (request.callIds.length > 1) {
        const mid = Math.floor(request.callIds.length / 2);
        pending.push({ callIds: request.callIds.slice(0, mid) }, { callIds: request.callIds.slice(mid) });
      }
      continue;
    }
    const allowed = new Set(request.callIds);
    for (const call of responseRows(response.calls, SYSTEM, MAX_ID_LOOKUP)) {
      const meta = object(call.metaData);
      const key = callId(meta.id);
      if (!allowed.has(key) || found.has(key)) throw new Error(`${SYSTEM}: unexpected call lookup result`);
      found.set(key, { call, meta });
    }
    const next = gongCursor(response);
    if (next) {
      if (visited.has(next)) throw new Error(`${SYSTEM}: repeated call lookup cursor`);
      visited.add(next);
      pending.unshift({ callIds: request.callIds, cursor: next });
    }
  }
  return found;
}

function inWorkspace(meta: Json, workspaceId?: string) {
  return !workspaceId || id(meta.workspaceId) === workspaceId;
}

/** Successful results contain only explicitly non-private, currently visible IDs. */
export async function verifyGongCalls(input: PullInput, ids: string[]): Promise<string[]> {
  const { origin, workspaceId, allowedIds } = scopeFor(input);
  if (!Array.isArray(ids) || ids.length > MAX_ID_LOOKUP) throw new Error(`${SYSTEM}: too many calls to verify`);
  const allow = allowedIds && new Set(allowedIds);
  const keys = [...new Set(ids.map(callId))].filter(key => !allow || allow.has(key));
  if (!keys.length) return [];
  const found = await lookupCalls(gongApi(input, origin), origin, keys);
  return keys.filter(key => {
    const call = found.get(key);
    return call?.meta.isPrivate === false && inWorkspace(call.meta, workspaceId);
  });
}

function recordingUrl(raw: unknown) {
  let url: URL;
  try {
    url = new URL(string(raw) ?? "");
  } catch {
    throw new Error(`${SYSTEM}: requested recording is unavailable`);
  }
  const gong = /^(?:[a-z0-9-]+\.)+gong\.io$/.test(url.hostname);
  const s3 = /^(?:[a-z0-9-]+\.)*s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com(?:\.cn)?$/.test(url.hostname) &&
    url.searchParams.has("X-Amz-Signature");
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || (!gong && !s3)) {
    throw new Error(`${SYSTEM}: unsupported recording delivery URL`);
  }
  return url;
}

const mediaTypes = {
  audio: new Set(["audio/mpeg", "audio/mp3", "audio/mp4", "audio/aac", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg", "audio/flac", "audio/x-m4a"]),
  video: new Set(["video/mp4", "video/webm", "video/quicktime"]),
};

/** Resolve a fresh private link at use time; never return it or send Gong credentials to it. */
export async function fetchGongRecording(input: PullInput, key: string, media: Media): Promise<{ bytes: Buffer; mime: string }> {
  if (input.config.includeMedia !== true) throw new Error(`${SYSTEM}: recording access is not enabled`);
  if (media !== "audio" && media !== "video") throw new Error(`${SYSTEM}: unsupported recording type`);
  const requested = callId(key);
  const { origin, workspaceId, allowedIds } = scopeFor(input);
  if (allowedIds && !allowedIds.includes(requested)) throw new Error(`${SYSTEM}: requested recording is unavailable`);
  const found = (await lookupCalls(gongApi(input, origin), origin, [requested], { exposedFields: { media: true } })).get(requested);
  if (found?.meta.isPrivate !== false || !inWorkspace(found.meta, workspaceId)) {
    throw new Error(`${SYSTEM}: requested recording is unavailable`);
  }
  const url = recordingUrl(object(found.call.media)[`${media}Url`]);
  let response: Response;
  try {
    response = await (input.fetch ?? fetch)(url.toString(), {
      method: "GET", headers: { Accept: `${media}/*` }, redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error(`${SYSTEM}: recording download failed`);
  }
  const declared = Number(response.headers.get("content-length"));
  const mime = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (response.status !== 200 || !response.body || !mime || !mediaTypes[media].has(mime) || declared > MAX_MEDIA_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`${SYSTEM}: recording is unavailable, oversized, or uses an unsupported media type`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_MEDIA_BYTES) throw new Error();
      chunks.push(value);
    }
    if (length === 0) throw new Error();
    return { bytes: Buffer.concat(chunks, length), mime };
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new Error(`${SYSTEM}: recording is oversized or unreadable`);
  } finally {
    reader.releaseLock();
  }
}

/** https://help.gong.io/apidocs/retrieve-detailed-call-data-by-various-filters */
export const pullGong: SourceAdapter = async input => {
  const range = windowFor(input);
  const { origin, workspaceId, allowedIds } = scopeFor(input);
  const media = input.config.includeMedia === true;
  const custom = configuredFields(input.config, SYSTEM, ["ACCOUNT", "DEAL"], /^[a-zA-Z][a-zA-Z0-9_]{0,80}$/);
  const allowHash = allowedIds ? createHash("sha256").update(allowedIds.join(",")).digest("hex") : "";
  const cursors = cursorFor(input, SYSTEM, `${origin}/${workspaceId ?? ""}/${media}/${allowHash}/${custom.cursorScope}`, range);
  const count = allowedIds ? Math.max(1, Math.ceil(allowedIds.length / ALLOWLIST_PAGE_SIZE)) : 1;
  const { phase, token } = cursors.read(count);
  if (range.since === range.until || allowedIds?.length === 0) return { records: [] };
  const read = gongApi(input, origin);
  const dateFilter = { fromDateTime: range.since, toDateTime: range.until };
  const contentSelector = {
    context: "Extended", contextTiming: ["Now"],
    exposedFields: { parties: true, media, content: { trackers: true, trackerOccurrences: true, topics: true } },
  };
  let nextCursor: string | undefined;
  let calls: Map<string, GongCall>;
  if (allowedIds) {
    if (token) throw new Error(`${SYSTEM}: invalid allow-list continuation`);
    const keys = allowedIds.slice(phase * ALLOWLIST_PAGE_SIZE, (phase + 1) * ALLOWLIST_PAGE_SIZE);
    const found = await lookupCalls(read, origin, keys, contentSelector);
    calls = new Map([...found].filter(([, { meta }]) => {
      const started = timestamp(meta.started);
      // Gong forbids callIds and workspaceId in the same API filter.
      return inWorkspace(meta, workspaceId) && !!started && started >= range.since && started < range.until;
    }));
    nextCursor = phase + 1 < count ? cursors.encode(phase + 1) : undefined;
  } else {
    let response: Json;
    try {
      response = await read(new URL("/v2/calls/extensive", origin), { body: {
        cursor: token, filter: { ...dateFilter, workspaceId }, contentSelector,
      } });
    } catch (error) {
      if (error instanceof SourceHttpError && error.status === 404 && !token) return { records: [] };
      throw error;
    }
    const next = gongCursor(response);
    nextCursor = next ? cursors.encode(phase, next) : undefined;
    calls = new Map();
    for (const call of responseRows(response.calls, SYSTEM, MAX_CALLS)) {
      const meta = object(call.metaData);
      const key = callId(meta.id);
      if (calls.has(key) || !inWorkspace(meta, workspaceId)) throw new Error(`${SYSTEM}: unexpected call result`);
      calls.set(key, { call, meta });
    }
  }
  // Require a definite non-private result before even requesting transcripts.
  const eligible = [...calls].filter(([, { meta }]) => meta.isPrivate === false).map(([key]) => key);
  const transcripts = await fetchTranscripts(read, origin, dateFilter, eligible);
  const records = [...calls].flatMap(([key, { call, meta }]): SourceRecord[] => {
    if (meta.isPrivate !== false) return SUFFIXES.map(suffix => tombstone(`${key}${suffix}`));
    const { buyer, metadata, partyRefs } = participants(call);
    const explicit = crmRefs(call.context);
    const refs = explicit.length ? explicit : partyRefs;
    const { topics, trackers, trackerOccurrences } = tracking(call);
    const shared = {
      occurredAt: timestamp(meta.started) ?? timestamp(meta.scheduled),
      updatedAt: timestamp(meta.lastModified),
      url: callUrl(meta.url, key),
      refs,
      matchRequired: !refs.length,
    };
    const transcript = transcripts.get(key);
    const metadataRecord: SourceRecord = {
      kind: "EVIDENCE", id: key, title: (string(meta.title) ?? "Gong call").slice(0, 512), visibility: "SELLER",
      ...shared,
      fields: {
        callId: key,
        evidenceType: "CALL",
        ...selected(meta, {
          durationSeconds: "duration", recordingType: "media", language: "language", direction: "direction",
          scope: "scope", conferencingSystem: "system", workspaceId: "workspaceId", calendarEventId: "calendarEventId",
          clientUniqueId: "clientUniqueId",
        }),
        transcriptAvailable: transcript !== undefined,
        ...(media ? {
          audioLinkProvided: Boolean(string(object(call.media).audioUrl)),
          videoLinkProvided: Boolean(string(object(call.media).videoUrl)),
        } : {}),
        crmContext: crmMetadata(call.context, custom),
        topics,
        participants: metadata,
        trackers,
        trackerOccurrences,
      },
    };
    return [metadataRecord, ...(transcript
      ? transcriptRecords(key, transcript, meta.scope === "Internal" ? undefined : buyer, shared)
      : [])];
  });
  return { records, nextCursor };
};
