import { cronAuthorized } from "@/lib/cron-auth";
import { captureError } from "@/lib/monitoring";
import { SITE_URL } from "@/lib/seo";
import { visibilityArchive } from "@/lib/visibility/archive";
import { runMonthly } from "@/lib/visibility/report";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (process.env.VERCEL_ENV !== "production") {
    return Response.json({ error: "Production only" }, { status: 403 });
  }
  const context = { job: "visibility", report: `${SITE_URL}/admin/visibility` };
  try {
    const result = await runMonthly(visibilityArchive(), new Date());
    if (result.status === "complete" && result.concerns) {
      await captureError(`Monthly visibility report: ${result.concerns} items need review. ${context.report}`, context);
    }
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    await captureError("Monthly visibility run failed. Check private storage and cron logs.", context);
    return Response.json({ error: "Visibility run failed" }, { status: 500 });
  }
}
