import { Client, type ClientConfig } from "pg";
import type { PullInput, SourcePage, SourceRecord } from "../contract";
import { boundedJson } from "./http";
import { MAX_ID_CHARS, normalizeRecord, object, oneOf, recordKinds, requiredString, timestamp } from "./validation";

const MAX_PAGE = 100;
const MAX_ROW_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = (MAX_PAGE + 1) * (MAX_ROW_BYTES + 1024);
const MAX_UPSTREAM_CURSOR = 2048;
const WINDOW_QUERY = `
  SELECT source_kind, source_id,
         to_char(changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS changed,
         CASE WHEN octet_length(record::text) <= ${MAX_ROW_BYTES} THEN record END AS payload
  FROM erota_export.customer_context_v1
  WHERE changed_at > $1::timestamptz AND changed_at <= $2::timestamptz
    AND ($3::timestamptz IS NULL OR (changed_at, source_kind COLLATE "C", source_id COLLATE "C")
        > ($3::timestamptz, $4::text COLLATE "C", $5::text COLLATE "C"))
  ORDER BY changed_at, source_kind COLLATE "C", source_id COLLATE "C"
  LIMIT $6::integer`;

type Feed =
  | { type: "postgres"; connectionString: string; ca?: string }
  | { type: "json"; endpoint: string; bearerToken: string };
type Queryable = {
  connect(): Promise<unknown>;
  end(): Promise<unknown>;
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
};
type Runtime = {
  feed?: (key: string) => unknown;
  connect?: (settings: ClientConfig) => Queryable;
};
type Key = [changed: string, kind: SourceRecord["kind"], id: string];
type Window = { feed: string; type: Feed["type"]; since: string; until: string };

function configuredFeed(name: string): unknown {
  const raw = process.env.EROTA_WAREHOUSE_FEEDS;
  if (!raw) return undefined;
  try {
    const feeds: unknown = JSON.parse(raw);
    if (object(feeds) && Object.hasOwn(feeds, name)) return feeds[name];
  } catch {
    throw new Error("Warehouse feed registry is invalid.");
  }
}

function readFeed(value: unknown): Feed {
  if (object(value)) {
    if (value.type === "postgres" && typeof value.connectionString === "string" &&
        (value.ca === undefined || typeof value.ca === "string")) {
      return { type: "postgres", connectionString: value.connectionString, ca: value.ca };
    }
    if (value.type === "json" && typeof value.endpoint === "string" && typeof value.bearerToken === "string" &&
        value.bearerToken.length > 0 && !/[\u0000-\u0020]/.test(value.bearerToken)) {
      return { type: "json", endpoint: value.endpoint, bearerToken: value.bearerToken };
    }
  }
  throw new Error("Warehouse feed is not configured.");
}

function decodeCursor(cursor: string | undefined, window: Window): unknown {
  if (cursor === undefined) return;
  try {
    if (!/^[\w-]{1,16000}$/.test(cursor)) throw new Error();
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!object(value) || value.v !== 1 || value.feed !== window.feed || value.type !== window.type ||
        value.since !== window.since || value.until !== window.until || !Object.hasOwn(value, "position")) {
      throw new Error();
    }
    return value.position;
  } catch {
    throw new Error("Invalid warehouse cursor for this feed or time window.");
  }
}

function encodeCursor(window: Window, position: Key | string): string {
  return Buffer.from(JSON.stringify({ v: 1, ...window, position })).toString("base64url");
}

function connectionSettings(feed: Extract<Feed, { type: "postgres" }>): ClientConfig {
  try {
    // Whitelist the necessary parts, never pg's URI options or inherited credentials.
    const url = new URL(feed.connectionString);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || url.search || url.hash ||
        !url.hostname || !url.username || !url.password || !/^\/[^/]+$/.test(url.pathname)) throw new Error();
    return {
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port ? Number(url.port) : 5432,
      database: decodeURIComponent(url.pathname.slice(1)),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      application_name: "erota_customer_context",
      ssl: { rejectUnauthorized: true, ca: feed.ca },
      connectionTimeoutMillis: 5_000,
      statement_timeout: 10_000,
      query_timeout: 12_000,
    };
  } catch {
    throw new Error("Warehouse PostgreSQL configuration is invalid.");
  }
}

function orderedRecord(raw: unknown, window: Window): SourceRecord & { updatedAt: string } {
  const record = normalizeRecord(raw);
  if (!record.updatedAt || record.updatedAt <= window.since || record.updatedAt > window.until) {
    throw new Error("Warehouse record lies outside the requested change window.");
  }
  return { ...record, updatedAt: record.updatedAt };
}

async function pullPostgres(feed: Extract<Feed, { type: "postgres" }>, window: Window,
  position: unknown, limit: number, runtime: Runtime): Promise<SourcePage> {
  let key: Key | undefined;
  if (position !== undefined) {
    if (!Array.isArray(position) || position.length !== 3) throw new Error("Invalid PostgreSQL cursor.");
    const changed = timestamp(position[0], "cursor date");
    if (changed <= window.since || changed > window.until) throw new Error("Invalid PostgreSQL cursor date.");
    key = [changed, oneOf(position[1], recordKinds, "cursor kind"), requiredString(position[2], MAX_ID_CHARS, "cursor ID")];
  }
  const settings = connectionSettings(feed);
  const db = runtime.connect ? runtime.connect(settings) : new Client(settings);
  try {
    await db.connect();
    await db.query("BEGIN READ ONLY");
    const result = await db.query(WINDOW_QUERY, [
      window.since, window.until, key?.[0] ?? null, key?.[1] ?? null, key?.[2] ?? null, limit + 1,
    ]);
    const records = result.rows.slice(0, limit).map((row) => {
      if (!object(row) || !object(row.payload)) throw new Error("Invalid warehouse row payload.");
      return orderedRecord({ ...row.payload, kind: row.source_kind, id: row.source_id, updatedAt: row.changed }, window);
    });
    const last = records.at(-1);
    await db.query("COMMIT");
    return {
      records,
      ...(result.rows.length > limit && last
        ? { nextCursor: encodeCursor(window, [last.updatedAt, last.kind, last.id]) }
        : {}),
    };
  } catch {
    // Never return pg driver messages (which can reveal host, SQL, or data).
    throw new Error("Warehouse PostgreSQL read failed; verify access and the fixed view contract.");
  } finally {
    await db.end().catch(() => undefined);
  }
}

async function pullJson(feed: Extract<Feed, { type: "json" }>, window: Window,
  position: unknown, limit: number, fetcher: typeof fetch): Promise<SourcePage> {
  let endpoint: URL;
  try {
    endpoint = new URL(feed.endpoint);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.hash) throw new Error();
  } catch {
    throw new Error("Warehouse JSON feed endpoint must be HTTPS without URL credentials or a fragment.");
  }
  endpoint.searchParams.set("since", window.since);
  endpoint.searchParams.set("until", window.until);
  endpoint.searchParams.set("limit", String(limit));
  if (position !== undefined) {
    endpoint.searchParams.set("cursor", requiredString(position, MAX_UPSTREAM_CURSOR, "JSON feed cursor"));
  } else {
    endpoint.searchParams.delete("cursor");
  }
  let data: unknown;
  try {
    const response = await fetcher(endpoint, {
      headers: { Accept: "application/json", Authorization: `Bearer ${feed.bearerToken}` },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error();
    }
    data = await boundedJson(response, MAX_RESPONSE_BYTES);
  } catch {
    // Do not surface the endpoint URL, cursor, or provider response to a customer.
    throw new Error("Warehouse JSON feed request failed.");
  }
  if (!object(data) || !Array.isArray(data.records) || data.records.length > limit) {
    throw new Error("Invalid warehouse JSON page.");
  }
  const records = data.records.map((record: unknown) => {
    if (Buffer.byteLength(JSON.stringify(record)) > MAX_ROW_BYTES) throw new Error("Warehouse JSON record is too large.");
    return orderedRecord(record, window);
  });
  if (data.nextCursor === undefined) return { records };
  const next = requiredString(data.nextCursor, MAX_UPSTREAM_CURSOR, "JSON feed cursor");
  if (!records.length || next === position) throw new Error("Warehouse JSON feed returned a non-advancing page.");
  return { records, nextCursor: encodeCursor(window, next) };
}

/** Designated feed aliases must be assigned to the tenant by the caller. */
export function createWarehousePull(runtime: Runtime = {}) {
  return async function pullWarehouse(input: PullInput): Promise<SourcePage> {
    const name = input.config.feed;
    if (typeof name !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) {
      throw new Error("A configured warehouse feed alias is required.");
    }
    const feed = readFeed((runtime.feed ?? configuredFeed)(name));
    const since = timestamp(input.since, "warehouse start");
    const until = timestamp(input.until, "warehouse end");
    if (since > until) throw new Error("Invalid warehouse window.");
    const limit = input.config.pageSize ?? MAX_PAGE;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
      throw new Error("Warehouse page size must be from 1 to 100.");
    }
    const window: Window = { feed: name, type: feed.type, since, until };
    const position = decodeCursor(input.cursor, window);
    return feed.type === "postgres"
      ? pullPostgres(feed, window, position, limit, runtime)
      : pullJson(feed, window, position, limit, input.fetch ?? fetch);
  };
}

export const pullWarehouse = createWarehousePull();
