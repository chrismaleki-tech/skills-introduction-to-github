import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { sendDueTrialEmails } from "@/lib/trial-email";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await sendDueTrialEmails();
  return NextResponse.json({ ok: true, ...result });
}
