import { formatPacificDateTime } from "@/lib/pacific-time";

export type CustomerScope = { accountId?: string; dealId?: string; contactId?: string };

export type CustomerConnection = {
  id: string;
  name: string;
  provider: string;
  status: string;
  lastSyncedAt?: string | null;
  error?: string | null;
  capabilities?: string[];
  allowedUserIds?: string[];
};

export type CustomerAccount = { id: string; title: string; fields?: Record<string, unknown>; updatedAt?: string | null; url?: string | null; connectionId?: string };

export type CustomerRecord = {
  id: string;
  title: string;
  kind: string;
  fields?: Record<string, unknown>;
  occurredAt?: string | null;
  visibility?: string | null;
  url?: string | null;
  text?: string | null;
  contactId?: string | null;
  connectionId: string;
};

export type CustomerIndex = {
  connections: CustomerConnection[];
  accounts: CustomerAccount[];
  nextOffset?: number | null;
  canManage: boolean;
  viewerId: string;
  scenarios?: { id: string; title: string; callType: string }[];
  members?: { id: string; name: string; email: string }[];
};

export type CustomerDetails = {
  account?: CustomerAccount;
  deals: CustomerRecord[];
  contacts: CustomerRecord[];
  evidence: CustomerRecord[];
  fileJobs?: { id: string; recordId: string; fileName: string; status: string }[];
};

export type CustomerDraft = {
  fingerprint: string;
  scenarioId?: string;
  scenarioTitle?: string;
  title: string;
  objective: string;
  buyer: {
    facts: string[];
    painPoints: string[];
    objections: string[];
    situation?: string;
    sources?: { id: string; excerpt: string }[];
    personaName?: string;
    personaTitle?: string;
    company?: string;
  };
  seller: { facts: string[]; evidence: (CustomerRecord & { excerpts?: string[] })[] };
  evidenceIds: string[];
};

export function editDraft(draft: CustomerDraft, objective: string, situation: string): CustomerDraft {
  return { ...draft, objective: objective.trim(), buyer: { ...draft.buyer, situation: situation.trim() } };
}

export const contextApi = "/api/customer-context";

export function withScope(path: string, { accountId, dealId, contactId }: CustomerScope): string {
  if (!accountId) return path;
  const query = new URLSearchParams({ accountId });
  if (dealId) query.set("dealId", dealId);
  if (contactId) query.set("contactId", contactId);
  return `${path}?${query}`;
}

export function scopeFromParams(params: Record<string, string | string[] | undefined>): CustomerScope {
  function get(key: string) {
    const value = params[key];
    return typeof value === "string" && value.trim() ? value : undefined;
  }
  const accountId = get("accountId");
  return accountId ? { accountId, dealId: get("dealId"), contactId: get("contactId") } : {};
}

export function safeSourceUrl(value?: string | null): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.href;
  } catch {
    // The source did not provide a usable URL.
  }
}

export function label(value: string) {
  const words = value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1).toLowerCase() : "";
}

export function dateLabel(value?: string | null) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : formatPacificDateTime(date);
}

export function isBuyerVisible(value?: string | null) {
  return /^(buyer|buyer[_ -]?(visible|known))$/i.test(value ?? "");
}

export function isRevoked(connection: CustomerConnection) {
  return /^(revoked|disabled|disconnected)$/i.test(connection.status);
}

export function gongMediaKinds(record: CustomerRecord, connection?: CustomerConnection): ("audio" | "video")[] {
  const fields = record.fields;
  if (connection?.provider !== "GONG" || fields?.evidenceType !== "CALL") return [];
  const media = fields.media && typeof fields.media === "object" ? fields.media as Record<string, unknown> : {};
  return (["audio", "video"] as const).filter((kind) =>
    fields[`${kind}LinkProvided`] === true || media[kind] === true || media[`${kind}Available`] === true);
}

// Read just the header record. Leave row parsing and import validation to the API.
export function readCsvHeaders(csv: string): string[] {
  const input = csv.replace(/^\uFEFF/, "").replace(/^(?:\r\n|\r|\n)+/, "");
  const headers: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (quoted && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      headers.push(cell);
      cell = "";
    } else if ((char === "\r" || char === "\n") && !quoted) {
      break;
    } else {
      cell += char;
    }
  }
  headers.push(cell);
  if (quoted || headers.some((header) => !header.trim()) || new Set(headers).size !== headers.length) {
    throw new Error("Use a CSV with a header row of unique, non-empty column names.");
  }
  return headers;
}

const csvIdentityHeaders = {
  ACCOUNT: { id: ["accountid", "companyid"], title: ["accountname", "companyname"] },
  CONTACT: { id: ["contactid", "buyercontactid"], title: ["contactname", "buyername", "fullname"] },
  DEAL: { id: ["opportunityid", "dealid"], title: ["opportunityname", "dealname"] },
} as const;
type CsvIdentityKind = keyof typeof csvIdentityHeaders;
const csvIdentityKinds = Object.keys(csvIdentityHeaders) as CsvIdentityKind[];
const genericIds = ["id", "recordid", "externalid"];
const genericTitles = ["name", "recordname", "recordtitle"];

function indexCsvHeaders(headers: string[]) {
  const index = new Map<string, string[]>();
  for (const header of headers) {
    const key = header.toLowerCase().replace(/[^a-z0-9]/g, "");
    index.set(key, [...(index.get(key) ?? []), header]);
  }
  return index;
}

function uniqueCsvHeader(index: Map<string, string[]>, aliases: readonly string[]) {
  const matches = aliases.flatMap((alias) => index.get(alias) ?? []);
  return matches.length === 1 ? matches[0] : undefined;
}

export function guessCsvRecordType(headers: string[]): CsvIdentityKind | undefined {
  const index = indexCsvHeaders(headers);
  // The pilot opportunity template uses generic ID and Name headers.
  if (headers.length === 4 && ["id", "name", "accountid", "stage"].every((key) => index.has(key))) return "DEAL";

  // Generic identity headers can describe any record type. Avoid guessing from
  // related-account columns when the primary type is not clear.
  if ([...genericIds, ...genericTitles].some((key) => index.has(key))) return undefined;
  const candidates = csvIdentityKinds.filter((kind) =>
    uniqueCsvHeader(index, csvIdentityHeaders[kind].id) && uniqueCsvHeader(index, csvIdentityHeaders[kind].title));
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function suggestCsvColumns(headers: string[], kind: string): Record<string, string> {
  const index = indexCsvHeaders(headers);
  const identity = csvIdentityKinds.find((candidate) => candidate === kind);
  const aliases = identity ? csvIdentityHeaders[identity] : undefined;
  const fields: Record<string, readonly string[]> = {
    id: [...genericIds, ...(aliases?.id ?? [])],
    title: [...genericTitles, ...(aliases?.title ?? []), ...(kind === "CONTACT" ? [] : ["title"])],
    ...(kind !== "ACCOUNT" && { accountId: csvIdentityHeaders.ACCOUNT.id }),
    // Accounts, opportunities and contacts can be imported before their related
    // records exist. Don't auto-map additional links that could block that import.
    ...(!identity && { dealId: csvIdentityHeaders.DEAL.id, contactId: csvIdentityHeaders.CONTACT.id }),
    stage: ["stage", "stagename", "dealstage", "opportunitystage"],
    contactTitle: kind === "CONTACT" ? ["title", "jobtitle", "buyerjobtitle"] : ["buyerjobtitle"],
    amount: ["amount", "dealamount", "opportunityamount"],
    owner: ["owner", "recordowner", "dealowner"],
    forecast: ["forecast", "forecastcategory"],
    occurredAt: ["occurredat", "activitydate"],
    updatedAt: ["updatedat", "sourceupdatedate", "lastmodifieddate"],
    url: ["url", "sourceurl", "sourcelink"],
    text: ["notes", "excerpt", "notesexcerpt"],
  };
  return Object.fromEntries(Object.entries(fields).flatMap(([field, names]) => {
    const header = uniqueCsvHeader(index, names);
    return header === undefined ? [] : [[field, header]];
  }));
}

export function csvMapping(kind: string, system: string, columns: Record<string, string>) {
  const refs = ([
    ["ACCOUNT", kind === "ACCOUNT" ? "id" : "accountId"],
    ["CONTACT", kind === "CONTACT" ? "id" : "contactId"],
    ["DEAL", kind === "DEAL" ? "id" : "dealId"],
  ] as const).flatMap(([kind, key]) => columns[key] ? [{ system, kind, column: columns[key] }] : []);
  const fields = Object.fromEntries(
    ["stage", "amount", "title", "owner", "forecast"].flatMap((key) => {
      const column = key === "title" ? columns.contactTitle : columns[key];
      return column ? [[key, column]] : [];
    }),
  );
  const common = Object.fromEntries(["id", "title", "occurredAt", "updatedAt", "url", "text"].flatMap((key) => columns[key] ? [[key, columns[key]]] : []));
  return { kind, ...common, refs, fields };
}

export async function customerRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const message = typeof data?.error === "string" ? data.error : "The request could not be completed. Try again.";
    throw new Error(message);
  }
  return data as T;
}

export function postCustomer<T>(body: Record<string, unknown>) {
  return customerRequest<T>(contextApi, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function errorMessage(error: unknown) {
  return error instanceof Error && error.message !== "Failed to fetch"
    ? error.message
    : "Could not reach Erota. Check your connection and try again.";
}
