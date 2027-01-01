import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { PUBLIC_MARKETING_PATHS } from "../seo";
import { googleMetrics } from "../visibility/google";

const now = new Date("2024-03-03T00:01:00Z");
const dates = { startDate: "2024-02-02", endDate: "2024-02-29" };
const site = "https://www.erota.io/";
const gsc = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}`;
const token = "https://oauth2.googleapis.com/token";
const sitemap = `${gsc}/sitemaps/${encodeURIComponent(`${site}sitemap.xml`)}`;
const query = `${gsc}/searchAnalytics/query`;
const inspect = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";
const ga4 = "https://analyticsdata.googleapis.com/v1beta/properties/123:runReport";
const credentials = {
  VISIBILITY_GOOGLE_CLIENT_ID: "test-client",
  VISIBILITY_GOOGLE_CLIENT_SECRET: "test-secret",
  VISIBILITY_GOOGLE_REFRESH_TOKEN: "test-refresh",
  VISIBILITY_GA4_PROPERTY_ID: "123",
};
const performance = { clicks: 3, impressions: 20, ctr: 0.15, position: 4.2 };
const lastDownloaded = "2024-03-01T18:05:00Z";
const report = {
  rowCount: 2,
  rows: ["Direct", "Organic Search"].map((value, i) => ({
    dimensionValues: [{ value }],
    metricValues: [{ value: i ? "10" : "5" }, { value: i ? "1.5" : "2" }],
  })),
};

function mockGoogle(overrides: Record<string, unknown> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const replies: Record<string, unknown> = {
    [token]: { access_token: "test-access" },
    [sitemap]: { path: `${site}sitemap.xml`, lastDownloaded, errors: "0", warnings: "1", isPending: false },
    [query]: { rows: [performance] },
    [inspect]: { inspectionResult: { indexStatusResult: { verdict: "PASS" } } },
    [ga4]: report,
    ...overrides,
  };
  const fetcher: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const reply = replies[url];
    if (reply instanceof Error) throw reply;
    if (reply instanceof Response) return reply;
    return Response.json(reply);
  };
  return { calls, fetcher };
}

describe("optional visibility metrics", () => {
  const original = process.env;
  beforeEach(() => { process.env = { ...original, ...credentials }; });
  afterEach(() => { process.env = original; });

  it("makes no requests without complete dedicated credentials", async () => {
    delete process.env.VISIBILITY_GOOGLE_REFRESH_TOKEN;
    process.env.GOOGLE_REFRESH_TOKEN = "unrelated";
    const { calls, fetcher } = mockGoogle();
    const result = await googleMetrics(now, fetcher);
    assert.equal(calls.length, 0);
    for (const source of Object.values(result)) {
      assert.equal(source.status, "unavailable");
      assert.ok(source.reason);
    }
  });

  it("refreshes once, inspects only the public sitemap pages and aggregates the same 28 days", async () => {
    const { calls, fetcher } = mockGoogle();
    const { searchConsole, analytics } = await googleMetrics(now, fetcher);
    assert.equal(calls.length, 19);
    assert.ok(calls.every(({ init }) => init.signal && init.redirect === "error" && init.cache === "no-store"));
    assert.equal(calls[0].url, token);
    assert.equal(calls[0].init.method, "POST");
    const form = new URLSearchParams(String(calls[0].init.body));
    assert.equal(form.get("grant_type"), "refresh_token");
    assert.ok(form.get("refresh_token") === credentials.VISIBILITY_GOOGLE_REFRESH_TOKEN);
    assert.ok(form.get("client_id") === credentials.VISIBILITY_GOOGLE_CLIENT_ID);
    assert.ok(form.get("client_secret") === credentials.VISIBILITY_GOOGLE_CLIENT_SECRET);
    for (const { url, init } of calls.slice(1)) {
      assert.equal(init.method, url === sitemap ? "GET" : "POST");
      assert.ok(new Headers(init.headers).get("authorization") === "Bearer test-access");
    }
    const bodies = (endpoint: string) => calls.filter(({ url }) => url === endpoint)
      .map(({ init }) => JSON.parse(String(init.body)));
    assert.deepEqual(bodies(query), [{ ...dates, rowLimit: 1 }]);
    assert.deepEqual(bodies(ga4), [{
      dateRanges: [dates], dimensions: [{ name: "sessionDefaultChannelGroup" }],
      metrics: [{ name: "sessions" }, { name: "keyEvents" }], limit: "50",
    }]);
    assert.deepEqual(bodies(inspect).map(b => [b.siteUrl, b.inspectionUrl]),
      PUBLIC_MARKETING_PATHS.map(path => [site, new URL(path, site).href]));
    assert.equal(searchConsole.status, "ok");
    assert.deepEqual(searchConsole.performance, { status: "ok", ...performance });
    assert.deepEqual(searchConsole.sitemap, { status: "ok", lastDownloaded, errors: 0, warnings: 1, isPending: false });
    assert.equal(searchConsole.inspections.length, 15);
    assert.deepEqual(searchConsole.inspections.find(p => p.path === "/meddic-roleplay"),
      { path: "/meddic-roleplay", status: "ok", verdict: "PASS" });
    assert.deepEqual(analytics, { status: "ok", ...dates, sessions: 15, organicSessions: 10, keyEvents: 3.5 });
  });

  it("distinguishes a pending sitemap and negative verdicts from request errors", async () => {
    const { fetcher } = mockGoogle({
      [sitemap]: { path: `${site}sitemap.xml`, isPending: true, errors: "0", warnings: "0" },
      [inspect]: { inspectionResult: { indexStatusResult: { verdict: "FAIL" } } },
      [ga4]: { rowCount: 1, rows: [report.rows[0]] },
    });
    const { searchConsole, analytics } = await googleMetrics(now, fetcher);
    assert.equal(searchConsole.status, "ok");
    assert.equal(searchConsole.sitemap.lastDownloaded, null);
    assert.ok(searchConsole.inspections.every(i => i.verdict === "FAIL"));
    assert.equal(analytics.status, "ok");
    assert.equal(analytics.organicSessions, 0);
  });

  it("skips GA4 for absent or invalid property IDs without losing Search Console", async () => {
    for (const property of ["", "G-123", "123/elsewhere"]) {
      process.env.VISIBILITY_GA4_PROPERTY_ID = property;
      const { calls, fetcher } = mockGoogle();
      const result = await googleMetrics(now, fetcher);
      assert.equal(result.searchConsole.status, "ok");
      assert.equal(result.analytics.status, property ? "error" : "unavailable");
      assert.equal(calls.length, 18);
    }
  });

  it("stops at failed OAuth and never reports credentials, errors or raw bodies", async () => {
    for (const reply of [new Error("private"), new Response("private", { status: 401 }), { access_token: " " }]) {
      const { calls, fetcher } = mockGoogle({ [token]: reply });
      const result = await googleMetrics(now, fetcher);
      assert.equal(calls.length, 1);
      assert.equal(result.searchConsole.status, "error");
      assert.equal(result.analytics.status, "error");
      assert.ok(!/private|test-/.test(JSON.stringify(result)));
    }
  });

  it("retains valid measurements when one inspection times out and the sitemap fails", async () => {
    const { fetcher } = mockGoogle({ [sitemap]: new Response("private", { status: 403 }) });
    const result = await googleMetrics(now, async (url, init) => {
      if (url === inspect && String(init?.body).includes("/meddic-roleplay")) {
        throw new DOMException("private", "TimeoutError");
      }
      return fetcher(url, init);
    });
    assert.equal(result.analytics.status, "ok");
    const sc = result.searchConsole;
    assert.equal(sc.status, "error");
    assert.ok(sc.reason && "inspections" in sc);
    assert.equal(sc.performance.status, "ok");
    assert.equal(sc.sitemap.status, "error");
    assert.equal(sc.inspections.filter(p => p.status === "ok").length, 14);
    assert.equal(sc.inspections.find(p => p.path === "/meddic-roleplay")?.status, "error");
    assert.ok(!/private|test-/.test(JSON.stringify(result)));
  });

  it("rejects malformed or incomplete GA4 rows instead of reporting zero sessions", async () => {
    for (const bad of [{}, { ...report, rowCount: 3 }, { rowCount: 1, rows: [
      { ...report.rows[0], metricValues: [{ value: "" }, { value: "NaN" }] },
    ] }]) {
      const { fetcher } = mockGoogle({ [ga4]: bad });
      const result = await googleMetrics(now, fetcher);
      assert.equal(result.analytics.status, "error");
      assert.equal(result.searchConsole.status, "ok");
    }
  });

  it("does not turn malformed search data into zeroes or echo arbitrary results", async () => {
    const { fetcher } = mockGoogle({
      [sitemap]: { path: `${site}private`, errors: "0", warnings: "0" },
      [query]: { rows: [{ ...performance, impressions: null }] },
      [inspect]: { inspectionResult: { indexStatusResult: { verdict: "private" } } },
    });
    const { searchConsole: sc, analytics } = await googleMetrics(now, fetcher);
    assert.equal(analytics.status, "ok");
    assert.equal(sc.status, "error");
    assert.ok("inspections" in sc);
    assert.equal(sc.performance.status, "error");
    assert.equal(sc.sitemap.status, "error");
    assert.ok(sc.inspections.every(i => i.status === "error"));
    assert.ok(!JSON.stringify(sc).includes("private"));
  });
});
