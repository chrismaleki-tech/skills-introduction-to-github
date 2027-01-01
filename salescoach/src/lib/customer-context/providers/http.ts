import type { ExternalRef, PullInput, SourceProvider, SourceRecord } from "../contract";

export type Json = Record<string, unknown>;
export type CrmProvider = "SALESFORCE" | "HUBSPOT" | "DYNAMICS";

const MAX_CURSOR = 12_000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const nextRequestAt = new Map<string, number>();

/** Rate budgets shared across pulls in this process, without retaining credentials. */
export function paceFor(key: string, intervalMs: number) {
  return async () => {
    const now = Date.now();
    for (const [bucket, scheduled] of nextRequestAt) {
      if (scheduled <= now) nextRequestAt.delete(bucket);
    }
    const start = Math.max(now, nextRequestAt.get(key) ?? now);
    if (start - now > TIMEOUT_MS) throw new Error("Source HTTP rate queue is full");
    nextRequestAt.set(key, start + intervalMs);
    if (start > now) await new Promise(resolve => setTimeout(resolve, start - now));
  };
}

export function object(value: unknown): Json {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function responseRows(value: unknown, provider: SourceProvider, max: number): Json[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`${provider}: invalid response rows`);
  return value.map(row => {
    if (row === null || typeof row !== "object" || Array.isArray(row)) throw new Error(`${provider}: invalid row`);
    return row as Json;
  });
}

export function string(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function id(value: unknown): string | undefined {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? String(value) : undefined;
  // Keep the original value (including case and leading zeros); never normalize a source key.
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.{}:-]{0,255}$/.test(value) ? value : undefined;
}

export function requiredId(value: unknown, provider: SourceProvider): string {
  const parsed = id(value);
  if (!parsed) throw new Error(`${provider}: invalid record ID`);
  return parsed;
}

export function timestamp(value: unknown): string | undefined {
  const raw = string(value);
  if (!raw) return undefined;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function windowFor(input: PullInput) {
  const since = timestamp(input.since);
  const until = timestamp(input.until);
  if (!since || !until || since > until || !/^\d{4}-/.test(since) || !/^\d{4}-/.test(until)) {
    throw new Error("Source window must contain ordered timestamps");
  }
  return { since, until };
}

export function selected(row: Json, columns: Record<string, string>): Json {
  return Object.fromEntries(Object.entries(columns).flatMap(([name, column]) => {
    const value = row[column];
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? [[name, typeof value === "string" ? value.slice(0, 2048) : value]]
      : [];
  }));
}

type CrmRecordKind = ExternalRef["kind"] | "PIPELINE_EVENT";

/** Provisioned field names only, never raw SOQL/OData expressions or property text. */
export function configuredFields(
  config: Json,
  provider: SourceProvider,
  kinds: readonly CrmRecordKind[],
  pattern: RegExp,
) {
  const raw = object(config.customFields);
  if (config.customFields !== undefined && raw !== config.customFields) throw new Error(`${provider}: invalid customFields`);
  const entries = new Map<CrmRecordKind, string[]>();
  for (const kind of kinds) {
    const names = raw[kind];
    if (names === undefined) continue;
    if (!Array.isArray(names) || names.length > 12 || names.some(name => typeof name !== "string" || !pattern.test(name))) {
      throw new Error(`${provider}: invalid custom fields for ${kind}`);
    }
    entries.set(kind, [...new Set<string>(names)].sort());
  }
  return {
    forKind: (kind: CrmRecordKind) => entries.get(kind) ?? [],
    cursorScope: JSON.stringify([...entries]),
  };
}

export function customValues(row: Json, columns: readonly string[]): Json {
  const fields = selected(row, Object.fromEntries(columns.map(name => [name, name])));
  return Object.keys(fields).length ? { customFields: fields } : {};
}

export function related(system: CrmProvider, kind: ExternalRef["kind"], value: unknown): ExternalRef[] {
  const key = id(value);
  return key ? [{ system, kind, id: key }] : [];
}

export function uniqueRefs(refs: ExternalRef[]): ExternalRef[] {
  return [...new Map(refs.map(ref => [JSON.stringify([ref.system, ref.kind, ref.id]), ref])).values()];
}

export function canonical(
  system: CrmProvider,
  kind: ExternalRef["kind"],
  key: string,
  options: Omit<SourceRecord, "kind" | "id">,
): SourceRecord {
  if (options.deleted) {
    return { kind, id: key, title: kind, deleted: true, updatedAt: options.updatedAt, refs: [{ system, kind, id: key }] };
  }
  return { ...options, kind, id: key, refs: uniqueRefs([{ system, kind, id: key }, ...(options.refs ?? [])]) };
}

export function originFor(value: unknown, host: RegExp, provider: SourceProvider): string {
  let url: URL;
  try {
    url = new URL(string(value) ?? "");
  } catch {
    throw new Error(`${provider}: invalid baseUrl`);
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || !host.test(url.hostname)) {
    throw new Error(`${provider}: baseUrl must be a supported HTTPS API origin`);
  }
  return url.origin;
}

export function safeContinuation(
  value: string,
  origin: string,
  pathAllowed: (path: string) => boolean,
  provider: SourceProvider,
): URL {
  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    throw new Error(`${provider}: invalid continuation URL`);
  }
  if (url.origin !== origin || url.username || url.password || url.hash || !pathAllowed(url.pathname)) {
    throw new Error(`${provider}: invalid continuation URL`);
  }
  return url;
}

export function opaque(value: unknown, provider: SourceProvider): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > MAX_CURSOR || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`${provider}: invalid continuation token`);
  }
  return value;
}

/** Separate provider state from the transport cursor; neither includes credentials. */
export function cursorFor(
  input: PullInput,
  provider: SourceProvider,
  scope: string,
  range: ReturnType<typeof windowFor>,
) {
  const key = JSON.stringify([1, provider, scope, range.since, range.until]);
  function encode(phase: number, token?: string) {
    const cursor = Buffer.from(JSON.stringify({ key, phase, token }), "utf8").toString("base64url");
    if (cursor.length > MAX_CURSOR) throw new Error(`${provider}: continuation exceeds size limit`);
    if (cursor === input.cursor) throw new Error(`${provider}: continuation did not advance`);
    return cursor;
  }
  function read(phases: number): { phase: number; token?: string } {
    if (input.cursor === undefined) return { phase: 0 };
    try {
      if (input.cursor.length > MAX_CURSOR || !/^[A-Za-z0-9_-]+$/.test(input.cursor)) throw new Error();
      const state = object(JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")));
      const phase = state.phase;
      if (state.key !== key || typeof phase !== "number" || !Number.isInteger(phase) || phase < 0 || phase >= phases) {
        throw new Error();
      }
      return { phase, token: opaque(state.token, provider) };
    } catch {
      throw new Error(`${provider}: cursor does not match the source and sync window`);
    }
  }
  return { read, encode };
}

export function bearer(credentials: Json): string | undefined {
  const token = string(credentials.accessToken) ?? string(credentials.bearer);
  if (!token) return undefined;
  // Salesforce's opaque tokens can contain !; permit visible header ASCII,
  // but no whitespace/control characters that could alter header framing.
  if (!/^[\x21-\x7e]{1,16384}$/.test(token)) throw new Error("Invalid source bearer token");
  return `Bearer ${token}`;
}

export class SourceHttpError extends Error {
  constructor(
    provider: SourceProvider,
    readonly status: number,
    readonly retryAfterMs?: number,
    readonly retryable = status === 408 || status === 429 || status >= 500,
  ) {
    super(`${provider}: read failed (HTTP ${status})${status === 401 ? "; check or rotate source credentials" : ""}`);
    this.name = "SourceHttpError";
  }
}

function retryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(ms, 0) : undefined;
}

async function boundedBody(response: Response, provider: SourceProvider) {
  if (!response.body) throw new Error(`${provider}: missing response body`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) throw new Error();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new Error();
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new Error(`${provider}: response body exceeded limits, timed out, or was unreadable`);
  } finally {
    reader.releaseLock();
  }
}

type JsonReviver = (key: string, value: unknown, context?: { source?: string }) => unknown;

export function readApi(
  input: PullInput,
  provider: SourceProvider,
  origin: string,
  auth = bearer(input.credentials),
  pace?: () => Promise<void>,
) {
  if (!auth) throw new Error(`${provider}: source credentials are required`);
  return async (
    url: URL,
    options: { body?: Json; headers?: Record<string, string>; reviver?: JsonReviver } = {},
  ): Promise<Json> => {
    if (url.origin !== origin || url.username || url.password || url.hash) {
      throw new Error(`${provider}: invalid API destination`);
    }
    await pace?.();
    const headers = new Headers(options.headers);
    headers.set("Accept", "application/json");
    headers.set("Authorization", auth);
    if (options.body) headers.set("Content-Type", "application/json");
    let response: Response;
    try {
      response = await (input.fetch ?? fetch)(url.toString(), {
        method: options.body ? "POST" : "GET",
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // Do not surface driver errors containing the request URL or headers.
      throw new Error(`${provider}: network error reading source`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new SourceHttpError(provider, response.status, retryAfter(response.headers.get("Retry-After")));
    }
    const raw = await boundedBody(response, provider);
    try {
      const json: unknown = JSON.parse(raw, options.reviver);
      if (json !== null && typeof json === "object" && !Array.isArray(json)) return json as Json;
    } catch {
      // Never include upstream body fragments, even on JSON parse errors.
    }
    throw new Error(`${provider}: invalid JSON response`);
  };
}
