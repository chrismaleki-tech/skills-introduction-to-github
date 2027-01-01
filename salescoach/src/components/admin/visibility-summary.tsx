import { comparePanels } from "@/lib/visibility/panel";
import { concerns, type VisibilityReport } from "@/lib/visibility/report";

const card = "min-w-0 space-y-2 rounded-lg border border-line p-5";
const heading = "text-base font-semibold";

function change(value: number, prior?: number) {
  if (prior === undefined) return "";
  const delta = value - prior;
  return ` (${delta > 0 ? "+" : ""}${Number(delta.toFixed(2))} vs prior report)`;
}

function tally({ hits, total }: { hits: number; total: number }) {
  return total ? `${hits}/${total}` : "no valid samples";
}

export function VisibilitySummary({ report, previous }: { report: VisibilityReport; previous?: VisibilityReport }) {
  const { site, searchConsole: sc, analytics: ga, panel } = report;
  const issues = concerns(report);
  const passed = site.pages.filter(p => !p.issues.length).length;
  const search = "inspections" in sc ? sc : null;
  const prior = previous?.searchConsole;
  const lastSearch = prior && "performance" in prior && prior.performance.status === "ok" ? prior.performance : null;
  const lastGa = previous?.analytics.status === "ok" ? previous.analytics : null;
  const comparison = previous && comparePanels(previous.panel, panel);
  return (
    <div className="space-y-5 text-sm leading-relaxed">
      <p className="text-muted">Checked {report.checkedAt} · Unavailable sources are excluded.</p>
      {issues.length > 0 && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-5">
          <h2 className={heading}>Needs review ({issues.length})</h2>
          <ul className="mt-2 list-disc pl-5">{issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>
        </section>
      )}
      <section className={card}>
        <h2 className={heading}>Public SEO</h2>
        <p>{site.pages.length ? `${passed}/${site.pages.length} pages passed` : "Page checks unavailable"}
          {" · "}Sitemap URLs: {site.sitemapCount ?? "unknown"}. Public access does not prove Google indexing.</p>
        <details>
          <summary className="cursor-pointer font-medium">Page checks and Google index verdicts</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left">
              <thead><tr><th>Path and title</th><th>Public SEO</th><th>Google index</th></tr></thead>
              <tbody>{site.pages.map(page => {
                const check = search?.inspections.find(i => i.path === page.path);
                return (
                  <tr key={page.path} className="border-t border-line">
                    <td className="py-2 pr-4">{page.path}<div className="text-xs text-muted">{page.title}</div></td>
                    <td className="pr-4">{page.issues.join("; ") || "Pass"}</td>
                    <td>{check?.status === "ok" ? check.verdict : check?.reason ?? "Unavailable"}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </details>
      </section>
      <div className="grid gap-5 md:grid-cols-2">
        <section className={card}>
          <h2 className={heading}>Google Search Console</h2>
          {sc.status !== "ok" && <p>{sc.reason}</p>}
          {search && <>
            <p className="text-muted">{search.startDate} – {search.endDate}</p>
            {search.performance.status === "ok" ? <>
              <p>Clicks: {search.performance.clicks}{change(search.performance.clicks, lastSearch?.clicks)}</p>
              <p>Impressions: {search.performance.impressions}{change(search.performance.impressions, lastSearch?.impressions)}</p>
              <p>CTR: {(search.performance.ctr * 100).toFixed(2)}% · Average position: {search.performance.position.toFixed(2)}</p>
            </> : <p>{search.performance.reason}</p>}
            <p>{search.sitemap.status === "ok"
              ? `Sitemap last read: ${search.sitemap.lastDownloaded ?? "unknown"} · ${search.sitemap.isPending ? "pending" : "processed"} · ${search.sitemap.errors} errors, ${search.sitemap.warnings} warnings`
              : search.sitemap.reason}</p>
          </>}
        </section>
        <section className={card}>
          <h2 className={heading}>Google Analytics 4</h2>
          {ga.status === "ok" ? <>
            <p className="text-muted">{ga.startDate} – {ga.endDate}</p>
            <p>Sessions: {ga.sessions}{change(ga.sessions, lastGa?.sessions)}</p>
            <p>Organic Search sessions: {ga.organicSessions}{change(ga.organicSessions, lastGa?.organicSessions)}</p>
            <p>Key events: {ga.keyEvents}{change(ga.keyEvents, lastGa?.keyEvents)}</p>
          </> : <p>{ga.reason}</p>}
        </section>
      </div>
      <section className={`${card} [overflow-wrap:anywhere]`}>
        <h2 className={heading}>AI answers · {panel.provider} {panel.model}</h2>
        {panel.reason && <p>{panel.reason}</p>}
        {panel.modes.length > 0 && <p className="text-muted">Automated scoring. Expand a question to review the answer and sources.</p>}
        {panel.modes.map(mode => {
          const diff = comparison?.find(d => d.mode === mode.mode);
          return (
            <div key={mode.mode} className="space-y-2 pt-3">
              <h3 className="font-semibold">{mode.mode === "web_search" ? "Web search" : "Unaided · grouped"}</h3>
              <p>Category mentions: {tally(mode.categoryMentions)} · Correct brand identification: {tally(mode.brandedIdentifications)}
                {mode.ownedCitations && ` · Answers citing our site: ${tally(mode.ownedCitations)}`}</p>
              <p className="text-muted">{diff?.compared ? `${diff.changes.length} of ${diff.compared} comparable answers or sources changed since last month.` : "No comparable prior sample."}</p>
              {mode.samples.map(sample => {
                const delta = diff?.changes.find(d => d.number === sample.number);
                return (
                  <details key={sample.number} className="border-t border-line pt-2">
                    <summary className="cursor-pointer">{sample.number}. {sample.prompt}{delta && " · Changed"}</summary>
                    {sample.status === "error" ? <p>Excluded: {sample.reason}</p> : (
                      <div className="space-y-2 bg-background p-3">
                        <p>{sample.branded ? `Identified: ${sample.identified ? "yes" : "no"}` : `Mentioned: ${sample.mentioned ? "yes" : "no"}`}
                          {" · "}Competitors detected: {sample.competitors.join(", ") || "none"}</p>
                        <p className="whitespace-pre-line">{sample.text}</p>
                        {sample.citations.map(url => <p key={url}>{sample.ownedCitations.includes(url) ? "Owned" : "External"}: {url}</p>)}
                        {delta?.answerChanged && <p>Answer text changed.</p>}
                        {delta?.addedSources.map(url => <p key={url}>Added: {url}</p>)}
                        {delta?.removedSources.map(url => <p key={url}>Removed: {url}</p>)}
                      </div>
                    )}
                  </details>
                );
              })}
            </div>
          );
        })}
      </section>
    </div>
  );
}
