import { parse } from "csv-parse/sync";
import type { ExternalRef, RecordKind, SourceRecord } from "../contract";
import { invalidFieldName, normalizeRecord, object, oneOf, recordKinds, refKinds } from "./validation";

export const MAX_CSV_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 5_000;
const MAX_COLUMNS = 100;
const optional = ["text", "occurredAt", "updatedAt", "url", "visibility", "deleted", "matchRequired"] as const;

/** Properties other than kind are case-sensitive CSV header names or maps to them. */
export type CsvMapping = {
  kind: RecordKind;
  id: string;
  title: string;
  fields?: Record<string, string>;
  refs?: { system: string; kind: ExternalRef["kind"]; column: string }[];
} & Partial<Record<(typeof optional)[number], string>>;

function boolean(value: string): boolean {
  if (/^(true|1)$/i.test(value)) return true;
  if (/^(false|0)$/i.test(value)) return false;
  throw new Error("Expected true, false, 1, or 0.");
}

/**
 * Import the entire batch or fail. Blank optional cells are omitted and custom
 * fields stay strings, so amounts, postal codes, and leading IDs aren't altered.
 * The parser never evaluates spreadsheet formula syntax.
 */
export function parseMappedCsv(csv: string, mapping: unknown): SourceRecord[] {
  if (typeof csv !== "string" || Buffer.byteLength(csv) > MAX_CSV_BYTES || csv.includes("\0")) {
    throw new Error("CSV exceeds the size limit or contains invalid text.");
  }
  if (!object(mapping)) throw new Error("A CSV mapping is required.");
  const kind = oneOf(mapping.kind, recordKinds, "CSV record kind");
  let rows: string[][];
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true, max_record_size: 128 * 1024 });
  } catch {
    throw new Error("CSV has malformed quotes, inconsistent row widths, or a record exceeds 128 KiB.");
  }
  const [headers, ...data] = rows;
  if (!headers?.length || headers.length > MAX_COLUMNS || headers.some(invalidFieldName) ||
      new Set(headers).size !== headers.length) {
    throw new Error("CSV requires distinct, non-empty headers and at most 100 columns.");
  }
  if (data.length > MAX_ROWS) throw new Error("CSV exceeds 5,000 data records.");
  const column = (name: unknown) => {
    const index = typeof name === "string" ? headers.indexOf(name) : -1;
    if (index < 0) throw new Error("CSV maps a column not present in the header.");
    return index;
  };
  const id = column(mapping.id);
  const title = column(mapping.title);
  const options = optional.flatMap((name) => mapping[name] === undefined ? [] : [[name, column(mapping[name])] as const]);
  if (mapping.fields !== undefined && (!object(mapping.fields) || Object.keys(mapping.fields).length > MAX_COLUMNS)) {
    throw new Error("Invalid CSV custom field mapping.");
  }
  const fields = Object.entries(mapping.fields ?? {}).map(([key, name]) => {
    if (invalidFieldName(key)) throw new Error("Invalid CSV custom field name.");
    return [key, column(name)] as const;
  });
  if (mapping.refs !== undefined && (!Array.isArray(mapping.refs) || mapping.refs.length > 30)) {
    throw new Error("Invalid CSV reference mapping.");
  }
  const refs = (mapping.refs ?? []).map((ref) => {
    if (!object(ref) || typeof ref.system !== "string" || !ref.system.trim() || ref.system.length > 64 ||
        /[\u0000-\u001f]/.test(ref.system)) throw new Error("Invalid CSV reference system.");
    return { system: ref.system, kind: oneOf(ref.kind, refKinds, "CSV reference kind"), index: column(ref.column) };
  });
  const ids = new Set<string>();
  return data.map((row, i) => {
    try {
      const record = normalizeRecord({
        kind,
        id: row[id].trim(),
        title: row[title].trim(),
        fields: Object.fromEntries(fields.flatMap(([key, index]) => row[index] === "" ? [] : [[key, row[index]]])),
        refs: refs.flatMap(({ index, system, kind }) => {
          const value = row[index].trim();
          return value ? [{ system, kind, id: value }] : [];
        }),
        ...Object.fromEntries(options.flatMap(([key, index]) => {
          const value = row[index].trim();
          if (!value) return [];
          return [[key, key === "deleted" || key === "matchRequired" ? boolean(value) : value]];
        })),
      });
      if (ids.has(record.id)) throw new Error("Duplicate source ID.");
      ids.add(record.id);
      return record;
    } catch (error) {
      // Record number (not physical line), since quoted values may contain CR/LF.
      throw new Error(`CSV record ${i + 2}: ${error instanceof Error ? error.message : "Invalid record."}`);
    }
  });
}
