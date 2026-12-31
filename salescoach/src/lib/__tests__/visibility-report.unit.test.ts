import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import config from "../../../vercel.json";
import VisibilityPage from "../../app/admin/(console)/visibility/page";
import { VisibilitySummary } from "../../components/admin/visibility-summary";
import { GET } from "../../app/api/cron/visibility/route";
import { visibilityArchive, type Archive, type Snapshot } from "../visibility/archive";
import { concerns, previousMonth, runMonthly, type VisibilityReport } from "../visibility/report";

const original = process.env;
const now = new Date("2027-01-28T15:00:00Z");
const unavailable = { status: "unavailable", reason: "Not connected" } as const;
const report: VisibilityReport = {
  checkedAt: now.toISOString(), analytics: unavailable, searchConsole: unavailable,
  panel: { ...unavailable, provider: "OpenAI", model: "", date: "2027-01-28", modes: [] },
  site: { status: "ok", issues: [], sitemapCount: 1, pages: [{ path: "/", title: "Home", issues: [] }] },
};
const request = () => new Request("https://www.erota.io/api/cron/visibility", {
  headers: { Authorization: "Bearer test-cron" },
});

beforeEach(() => {
  process.env = {
    ...original, VERCEL_ENV: "production", CRON_SECRET: "test-cron", CLERK_SECRET_KEY: "",
    S3_BUCKET: "test", S3_ACCESS_KEY_ID: "test", S3_SECRET_ACCESS_KEY: "test",
    ALERT_WEBHOOK_URL: "", VISIBILITY_OPENAI_API_KEY: "", VISIBILITY_GOOGLE_CLIENT_ID: "",
    VISIBILITY_GA4_PROPERTY_ID: "",
  };
});
afterEach(() => { process.env = original; });

it("schedules the authenticated production route only, and denies non-owners before reading storage", async t => {
  const storage = t.mock.method(S3Client.prototype, "send", async () => { throw new Error("unexpected read"); });
  assert.deepEqual(config.crons.filter(c => c.path === new URL(request().url).pathname),
    [{ path: "/api/cron/visibility", schedule: "0 15 28 * *" }]);
  assert.equal((await GET(new Request(request().url))).status, 401);
  process.env.VERCEL_ENV = "preview";
  assert.equal((await GET(request())).status, 403);
  await assert.rejects(VisibilityPage({ searchParams: Promise.resolve({}) }), /NEXT_REDIRECT/);
  assert.equal(storage.mock.callCount(), 0);
  delete process.env.S3_BUCKET;
  assert.throws(visibilityArchive, /Private storage/);
});

it("uses conditional private writes, saves partial results, and returns and alerts only a summary", async t => {
  const commands: (GetObjectCommand | PutObjectCommand)[] = [];
  t.mock.method(S3Client.prototype, "send", async (command: GetObjectCommand | PutObjectCommand) => {
    commands.push(command);
    if (command instanceof GetObjectCommand) throw Object.assign(new Error(), { name: "NoSuchKey" });
    return { ETag: `"v${commands.length}"` };
  });
  const alerts: string[] = [];
  process.env.ALERT_WEBHOOK_URL = "https://example.invalid/alerts";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === process.env.ALERT_WEBHOOK_URL) alerts.push(String(init.body));
    return new Response("private response", { status: 503 });
  });
  t.mock.method(console, "error", () => {});
  await assert.rejects(visibilityArchive().read("../orgs"), /Invalid report month/);
  const response = await GET(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.deepEqual(Object.keys(result).sort(), ["concerns", "month", "status"]);
  assert.ok(result.concerns > 0);
  assert.equal(commands.length, 3);
  assert.ok(commands.every(c => c.input.Key === `operations/visibility/${result.month}.json`));
  const [, claim, save] = commands;
  assert.ok(claim instanceof PutObjectCommand && save instanceof PutObjectCommand);
  assert.equal(claim.input.IfNoneMatch, "*");
  assert.equal(save.input.IfMatch, '"v2"');
  assert.equal(save.input.CacheControl, "private, no-store");
  const saved = JSON.parse(String(save.input.Body));
  assert.equal(saved.state, "complete");
  assert.equal(saved.report.site.status, "error");
  assert.equal(saved.report.analytics.status, "unavailable");
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /admin\/visibility/);
  assert.doesNotMatch(alerts[0], /private response|meddic|Not connected|VISIBILITY_|test-cron/);
});

it("records one result across competing invocations, completed retries and the UTC year boundary", async () => {
  assert.equal(previousMonth("2027-01"), "2026-12");
  let entry: { snapshot: Snapshot; version: string } | null = null;
  let revision = 0, calls = 0;
  const archive: Archive = {
    async read() { return entry; },
    async write(_month, snapshot, version) {
      if (entry?.version !== version) return null;
      entry = { snapshot, version: String(++revision) };
      return entry.version;
    },
  };
  const run = () => runMonthly(archive, now, async () => { calls++; return report; });
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.map(r => r.status).sort(), ["complete", "running"]);
  assert.equal((await run()).status, "already-complete");
  assert.equal(calls, 1);
  assert.equal(revision, 2);
  assert.deepEqual(concerns(report), []);
});

it("only reclaims a stale run using its version and never reports a lost write as successful", async () => {
  const archive: Archive = {
    async read() { return { snapshot: { state: "running", startedAt: now.toISOString() }, version: "old" }; },
    async write(_month, snapshot, version) {
      assert.equal(version, snapshot.state === "running" ? "old" : "new");
      return snapshot.state === "running" ? "new" : null;
    },
  };
  const collect = async () => report;
  assert.equal((await runMonthly(archive, now, collect)).status, "running");
  await assert.rejects(runMonthly(archive, new Date(+now + 600_000), collect), /claim lost/);
});

it("renders unavailable sources without zeroes and shows month-over-month changes and tracking issues", () => {
  const render = (current: VisibilityReport, previous?: VisibilityReport) =>
    renderToStaticMarkup(createElement(VisibilitySummary, { report: current, previous }));
  assert.match(render(report), /Not connected/);
  assert.doesNotMatch(render(report), /Sessions:|Category mentions:/);
  const analytics = {
    status: "ok" as const, startDate: "2026-12-29", endDate: "2027-01-25",
    sessions: 50, organicSessions: 10, keyEvents: 0,
  };
  const searchConsole: VisibilityReport["searchConsole"] = {
    status: "ok", startDate: analytics.startDate, endDate: analytics.endDate,
    performance: { status: "ok", clicks: 2, impressions: 20, ctr: 0.1, position: 3 },
    sitemap: { status: "ok", isPending: false, errors: 0, warnings: 0, lastDownloaded: null },
    inspections: [{ path: "/", status: "ok", verdict: "NEUTRAL" }],
  };
  const current = { ...report, analytics, searchConsole };
  const html = render(current, { ...current, analytics: { ...analytics, organicSessions: 4 } });
  assert.match(html, /Google index NEUTRAL/);
  assert.match(html, /Organic Search sessions: 10 \(\+6 vs prior report\)/);
  assert.match(html, /Check conversion tracking/);
});
