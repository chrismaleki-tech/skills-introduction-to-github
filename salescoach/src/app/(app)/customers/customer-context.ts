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
