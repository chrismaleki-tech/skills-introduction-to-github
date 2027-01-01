import { notFound } from "next/navigation";
import { VisibilitySummary } from "@/components/admin/visibility-summary";
import { requirePlatformOwnerPage } from "@/lib/platform-admin";
import { validMonth, visibilityArchive } from "@/lib/visibility/archive";
import { previousMonth } from "@/lib/visibility/report";
import { formatPacificDateTime } from "@/lib/pacific-time";

export const dynamic = "force-dynamic";

async function readReports(month: string) {
  try {
    const archive = visibilityArchive();
    const current = await archive.read(month);
    if (!current) return <p>No report saved for {month}. Check the production cron logs if the run is overdue.</p>;
    if (current.snapshot.state === "running") {
      return <p>Run started at {formatPacificDateTime(current.snapshot.startedAt)}. If it has been over ten minutes, check the cron logs.</p>;
    }
    const prior = await archive.read(previousMonth(month));
    return <VisibilitySummary report={current.snapshot.report}
      previous={prior?.snapshot.state === "complete" ? prior.snapshot.report : undefined} />;
  } catch {
    return <p role="alert">Could not read the private report archive. Check storage configuration and permissions.</p>;
  }
}

export default async function VisibilityPage({ searchParams }: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  await requirePlatformOwnerPage();
  const { month: requested } = await searchParams;
  const now = new Date().toISOString();
  const current = now.slice(0, 7);
  const month = requested ?? (now < `${current}-28T15:00:00Z` ? previousMonth(current) : current);
  if (typeof month !== "string" || !validMonth(month) || month < "2026-01" || month > current) notFound();
  return (
    <main>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Search and AI visibility</h1>
          <p className="mt-1 text-sm text-muted">Monthly check of www.erota.io · 28th at 7:00 AM PST (8:00 AM PDT)</p>
        </div>
        <form className="flex items-center gap-2 text-sm">
          <label htmlFor="month">Report</label>
          <input className="rounded border border-line p-2" id="month" name="month" type="month"
            defaultValue={month} min="2026-01" max={current} required />
          <button className="rounded bg-accent px-4 py-2 text-white hover:bg-accent-hover">View</button>
        </form>
      </div>
      {await readReports(month)}
    </main>
  );
}
