import { SOURCE_PROVIDERS, type SourceProvider } from "./contract";

export function customerContextEnabled(orgId: string, slug?: string) {
  const enabled = (process.env.CUSTOMER_CONTEXT_WORKSPACES ?? "").split(",").map((value) => value.trim());
  return enabled.includes(orgId) || (!!slug && enabled.includes(slug));
}

export function isSourceProvider(value: unknown): value is SourceProvider {
  return typeof value === "string" && SOURCE_PROVIDERS.some((provider) => provider === value);
}

export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function parseObject(value: string) {
  try { return object(JSON.parse(value)); } catch { return {}; }
}

export function shortText(value: unknown, limit: number) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, limit)
    : "";
}

export function safeSourceUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    // URLs persisted as provenance are record links, not signed media URLs.
    const identifiers = new URLSearchParams();
    for (const [key, val] of url.searchParams) {
      if (["id", "call-id", "objectId", "etn", "pagetype", "appid"].includes(key)
        && /^[A-Za-z0-9._{}-]{1,120}$/.test(val)) identifiers.set(key, val);
    }
    url.search = "";
    url.search = identifiers.toString();
    url.hash = "";
    return url.href;
  } catch { return null; }
}

export function provisionedSource(orgId: string, provider: string, key: string | null) {
  if (!key || !/^[A-Za-z0-9_-]{1,80}$/.test(key)) return null;
  const map = parseObject(process.env.CUSTOMER_CONTEXT_SOURCES ?? "{}");
  if (!Object.hasOwn(map, key)) return null;
  const source = object(map[key]);
  if (source.orgId !== orgId || source.provider !== provider) return null;
  const namespace = shortText(source.namespace, 80) || "primary";
  if (!/^[A-Za-z0-9_-]+$/.test(namespace)) return null;
  return { namespace, config: object(source.config), credentials: object(source.credentials) };
}

export const SOURCE_CAPABILITIES: Record<SourceProvider, string[]> = {
  GONG: ["Call-linked CRM fields", "Call participants", "Speaker-attributed transcripts", "Topics and trackers", "Recording references when available"],
  SALESFORCE: ["Accounts and contacts", "Live opportunity fields", "Opportunity history when enabled"],
  HUBSPOT: ["Companies and contacts", "Live deal fields", "Deal stage history when available"],
  DYNAMICS: ["Accounts and contacts", "Live opportunity fields"],
  WAREHOUSE: ["Mapped read-only views", "Gong Data Cloud activity and forecasts when configured"],
  CSV: ["Mapped CRM or Gong Deal Board rows", "Point-in-time snapshot"],
  FILES: ["Documents and media", "Derived evidence when processing is configured"],
};
