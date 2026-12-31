import type { Archive } from "./archive";
import { googleMetrics } from "./google";
import { promptPanel, type PromptPanel } from "./panel";
import { inspectSite } from "./site";

export async function collectVisibility(now: Date) {
  const [site, google, panel] = await Promise.all([
    inspectSite().catch(() => ({
      status: "error" as const, issues: ["Public site check failed"], pages: [], sitemapCount: null,
    })),
    googleMetrics(now).catch(() => {
      const failed = { status: "error" as const, reason: "Google measurement failed" };
      return { searchConsole: failed, analytics: failed };
    }),
    promptPanel().catch((): PromptPanel => ({
      status: "error", reason: "Prompt panel failed", date: now.toISOString().slice(0, 10),
      provider: "OpenAI", model: "", modes: [],
    })),
  ]);
  return { checkedAt: now.toISOString(), site, ...google, panel };
}

export type VisibilityReport = Awaited<ReturnType<typeof collectVisibility>>;

export function previousMonth(month: string) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}

export function concerns(report: VisibilityReport) {
  const { site, searchConsole, analytics, panel } = report;
  const results = [...site.issues];
  for (const page of site.pages) {
    if (page.issues.length) results.push(`${page.path}: ${page.issues.join("; ")}`);
  }
  if (searchConsole.status === "error") results.push(searchConsole.reason);
  if ("inspections" in searchConsole) {
    const { sitemap, inspections } = searchConsole;
    if (sitemap.status === "ok" && (sitemap.errors || sitemap.warnings || sitemap.isPending)) results.push("Review sitemap processing");
    for (const item of inspections) {
      if (item.status === "ok" && item.verdict !== "PASS") results.push(`${item.path}: Google index ${item.verdict}`);
    }
  }
  if (analytics.status === "error") results.push(analytics.reason);
  if (analytics.status === "ok" && analytics.sessions && !analytics.keyEvents) {
    results.push("GA4 recorded sessions but no key events. Check conversion tracking.");
  }
  if (panel.status === "error") results.push(panel.reason ?? "Prompt panel failed");
  return results;
}

export async function runMonthly(archive: Archive, now: Date, collect = collectVisibility) {
  const month = now.toISOString().slice(0, 7);
  const current = await archive.read(month);
  if (current?.snapshot.state === "complete") return { status: "already-complete", month } as const;
  // Vercel can deliver a cron more than once. Claim before making any metered
  // calls; only reclaim a crashed invocation after twice the function timeout.
  if (current && now.getTime() - Date.parse(current.snapshot.startedAt) < 600_000) {
    return { status: "running", month } as const;
  }
  const claim = await archive.write(month, {
    state: "running", startedAt: now.toISOString(),
  }, current?.version);
  if (!claim) return { status: "running", month } as const;
  const report = await collect(now);
  const saved = await archive.write(month, { state: "complete", report }, claim);
  if (!saved) throw new Error("Visibility report claim lost");
  return { status: "complete", month, concerns: concerns(report).length } as const;
}
