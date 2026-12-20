import type { RecordKind, SourceRecord } from "../contract";

export const MAX_TEXT_CHARS = 32_000;
export const MAX_ID_CHARS = 255;
export const recordKinds = ["ACCOUNT", "CONTACT", "DEAL", "PIPELINE_EVENT", "EVIDENCE"] as const satisfies readonly RecordKind[];
export const refKinds = ["ACCOUNT", "CONTACT", "DEAL"] as const;
export const visibilities = ["BUYER", "SELLER"] as const;

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function oneOf<T extends string>(value: unknown, values: readonly T[], label: string): T {
  if (typeof value !== "string" || !values.includes(value as T)) throw new Error(`Invalid ${label}.`);
  return value as T;
}

export function requiredString(value: unknown, limit: number, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit || value.includes("\0")) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

// Keep microseconds for PostgreSQL keyset ordering. Date alone rounds them away.
export function timestamp(value: unknown, label: string): string {
  if (typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) {
    throw new Error(`Invalid ${label}; expected an ISO date or timestamp.`);
  }
  const day = new Date(value.slice(0, 10));
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf()) || !Number.isFinite(day.valueOf()) ||
      day.toISOString().slice(0, 10) !== value.slice(0, 10) ||
      (value.length > 10 && Number(value.slice(11, 13)) >= 24)) {
    throw new Error(`Invalid ${label}; expected an ISO date or timestamp.`);
  }
  const canonical = date.toISOString();
  if (canonical.length !== 24) throw new Error(`Invalid ${label}.`);
  const subMs = /\.(\d{1,6})/.exec(value)?.[1]?.padEnd(6, "0").slice(3) ?? "000";
  return canonical.slice(0, -1) + subMs + "Z";
}

export function sourceUrl(value: unknown): string {
  const url = requiredString(value, 2048, "source URL");
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("Invalid source URL."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || /[\u0000-\u0020]/.test(url)) {
    throw new Error("Invalid source URL; expected an HTTPS link without credentials.");
  }
  return url;
}

export function normalizeRecord(raw: unknown): SourceRecord {
  if (!object(raw)) throw new Error("Invalid source record.");
  const kind = oneOf(raw.kind, recordKinds, "record kind");
  if (raw.deleted !== undefined && typeof raw.deleted !== "boolean") throw new Error("Invalid deletion marker.");
  if (raw.matchRequired !== undefined && typeof raw.matchRequired !== "boolean") throw new Error("Invalid match marker.");
  const record: SourceRecord = {
    kind,
    id: requiredString(raw.id, MAX_ID_CHARS, "record ID"),
    title: requiredString(raw.title, 512, "record title"),
  };
  if (raw.occurredAt !== undefined) record.occurredAt = timestamp(raw.occurredAt, "occurrence date");
  if (raw.updatedAt !== undefined) record.updatedAt = timestamp(raw.updatedAt, "update date");
  if (raw.url !== undefined) record.url = sourceUrl(raw.url);
  if (raw.visibility !== undefined) record.visibility = oneOf(raw.visibility, visibilities, "visibility");
  else if (kind === "EVIDENCE") record.visibility = "SELLER";
  if (raw.text !== undefined) {
    if (typeof raw.text !== "string" || raw.text.length > MAX_TEXT_CHARS || raw.text.includes("\0")) {
      throw new Error("Invalid source text.");
    }
    record.text = raw.text;
  }
  if (raw.fields !== undefined) {
    if (!object(raw.fields) || Object.keys(raw.fields).length > 100 ||
        Object.keys(raw.fields).some((k) => invalidFieldName(k))) throw new Error("Invalid source fields.");
    record.fields = raw.fields;
  }
  if (raw.deleted !== undefined) record.deleted = raw.deleted;
  if (raw.matchRequired !== undefined) record.matchRequired = raw.matchRequired;
  if (raw.refs !== undefined) {
    if (!Array.isArray(raw.refs) || raw.refs.length > 30) throw new Error("Invalid source references.");
    record.refs = raw.refs.map((ref) => {
      if (!object(ref)) throw new Error("Invalid source reference.");
      return {
        system: requiredString(ref.system, 64, "reference system"),
        kind: oneOf(ref.kind, refKinds, "reference kind"),
        id: requiredString(ref.id, MAX_ID_CHARS, "reference ID"),
      };
    });
  }
  return record;
}

export function invalidFieldName(name: string): boolean {
  return !name.trim() || name.length > 120 || /[\u0000-\u001f]/.test(name) ||
    ["__proto__", "constructor", "prototype"].includes(name);
}
