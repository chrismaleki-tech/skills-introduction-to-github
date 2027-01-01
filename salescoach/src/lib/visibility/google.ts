import { absoluteUrl, PUBLIC_MARKETING_PATHS, SITE_URL } from "../seo";

const siteUrl = `${SITE_URL}/`;
const siteApi = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}`;
const sitemapUrl = absoluteUrl("/sitemap.xml");

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("Invalid Google response");
}

function object(value: unknown) {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

// GA4 metrics and Search Console sitemap counts are decimal strings.
function count(value: unknown, fractional = false) {
  check(typeof value === "string" && /^\d+(\.\d+)?$/.test(value));
  const n = Number(value);
  check(fractional ? Number.isFinite(n) : Number.isSafeInteger(n));
  return n;
}

function parseReport({ rows, rowCount }: Record<string, unknown>) {
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 50 && rows.length === rowCount);
  const channels = new Set<string>();
  let sessions = 0, organicSessions = 0, keyEvents = 0;
  for (const row of rows) {
    const { dimensionValues, metricValues } = object(row);
    check(Array.isArray(dimensionValues) && dimensionValues.length === 1);
    check(Array.isArray(metricValues) && metricValues.length === 2);
    const channel = object(dimensionValues[0]).value;
    check(typeof channel === "string" && channel.trim() && !channels.has(channel));
    channels.add(channel);
    const total = count(object(metricValues[0]).value);
    sessions += total;
    if (channel === "Organic Search") organicSessions = total;
    keyEvents += count(object(metricValues[1]).value, true);
  }
  check(Number.isSafeInteger(sessions) && Number.isFinite(keyEvents));
  return { sessions, organicSessions, keyEvents };
}

function parsePerformance({ rows }: Record<string, unknown>) {
  check(Array.isArray(rows) && rows.length === 1);
  const { clicks, impressions, ctr, position } = object(rows[0]);
  check(typeof clicks === "number" && Number.isSafeInteger(clicks) && clicks >= 0);
  check(typeof impressions === "number" && Number.isSafeInteger(impressions) && impressions >= clicks);
  check(typeof ctr === "number" && ctr >= 0 && ctr <= 1);
  check(typeof position === "number" && Number.isFinite(position) && position >= 0);
  return { clicks, impressions, ctr, position };
}

function parseSitemap({ path, lastDownloaded, isPending, errors, warnings }: Record<string, unknown>) {
  check(path === sitemapUrl && typeof isPending === "boolean");
  if (lastDownloaded !== undefined) {
    check(typeof lastDownloaded === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(lastDownloaded));
    check(Number.isFinite(Date.parse(lastDownloaded)));
  }
  return { lastDownloaded: lastDownloaded ?? null, isPending, errors: count(errors), warnings: count(warnings) };
}

function parseInspection({ inspectionResult }: Record<string, unknown>) {
  const { verdict } = object(object(inspectionResult).indexStatusResult);
  check(typeof verdict === "string" && ["PASS", "PARTIAL", "FAIL", "NEUTRAL", "VERDICT_UNSPECIFIED"].includes(verdict));
  return { verdict };
}

const unavailable = (reason: string) => ({ status: "unavailable" as const, reason });
const failure = (reason: string) => ({ status: "error" as const, reason });

/** Server-side only. The refresh token needs webmasters.readonly and, for GA4, analytics.readonly. */
export async function googleMetrics(now: Date, fetcher = fetch) {
  const client_id = process.env.VISIBILITY_GOOGLE_CLIENT_ID?.trim();
  const client_secret = process.env.VISIBILITY_GOOGLE_CLIENT_SECRET?.trim();
  const refresh_token = process.env.VISIBILITY_GOOGLE_REFRESH_TOKEN?.trim();
  const property = process.env.VISIBILITY_GA4_PROPERTY_ID?.trim();
  const gaIssue = !property ? unavailable("GA4 property not configured")
    : !/^[1-9]\d*$/.test(property) ? failure("Invalid GA4 property ID") : null;
  if (!client_id || !client_secret || !refresh_token) {
    const missing = unavailable("Google OAuth credentials not configured");
    return { searchConsole: missing, analytics: gaIssue ?? missing };
  }

  async function request(url: string, init: RequestInit) {
    const response = await fetcher(url, {
      ...init, signal: AbortSignal.timeout(6_000), cache: "no-store", redirect: "error",
    });
    check(response.ok);
    return object(await response.json());
  }

  let accessToken: string;
  try {
    const { access_token } = await request("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: "refresh_token" }),
    });
    check(typeof access_token === "string" && /^\S+$/.test(access_token));
    accessToken = access_token;
  } catch {
    const failed = failure("Google OAuth refresh failed");
    return { searchConsole: failed, analytics: gaIssue ?? failed };
  }

  async function read<T>(name: string, url: string, parse: (data: Record<string, unknown>) => T, body?: object) {
    try {
      const data = await request(url, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: "ok" as const, ...parse(data) };
    } catch {
      return failure(`${name} request failed or returned invalid data`);
    }
  }

  // Inclusive UTC calendar dates, allowing three days for reporting lag.
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const dates = { startDate: ago(30), endDate: ago(3) };
  async function inspect(path: typeof PUBLIC_MARKETING_PATHS[number]) {
    const result = await read("URL Inspection", "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
      parseInspection, { siteUrl, inspectionUrl: new URL(absoluteUrl(path)).href });
    return { path, ...result };
  }
  async function inspectAll() {
    const pages = [];
    for (let i = 0; i < PUBLIC_MARKETING_PATHS.length; i += 5) {
      pages.push(...await Promise.all(PUBLIC_MARKETING_PATHS.slice(i, i + 5).map(inspect)));
    }
    return pages;
  }
  const [sitemap, performance, inspections, analytics] = await Promise.all([
    read("Sitemap", `${siteApi}/sitemaps/${encodeURIComponent(sitemapUrl)}`, parseSitemap),
    read("Search Analytics", `${siteApi}/searchAnalytics/query`, parsePerformance, { ...dates, rowLimit: 1 }),
    inspectAll(),
    gaIssue ?? read("GA4", `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
      data => ({ ...dates, ...parseReport(data) }), {
        dateRanges: [dates], dimensions: [{ name: "sessionDefaultChannelGroup" }],
        metrics: [{ name: "sessions" }, { name: "keyEvents" }], limit: "50",
      }),
  ]);
  const searchConsole = sitemap.status === "ok" && performance.status === "ok" && inspections.every(i => i.status === "ok")
    ? { status: "ok" as const, ...dates, sitemap, performance, inspections }
    : { ...failure("Some Search Console checks failed"), ...dates, sitemap, performance, inspections };
  return { searchConsole, analytics };
}
