import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { db } from "@/lib/db";
import { runCustomerFiles } from "@/lib/customer-context/files";
import { runCustomerSync } from "@/lib/customer-context/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!process.env.CUSTOMER_CONTEXT_WORKSPACES) return NextResponse.json({ ok: true, enabled: false });
  const [sync, files] = await Promise.all([runCustomerSync(db), runCustomerFiles(db)]);
  return NextResponse.json({ ok: true, ...sync, ...files });
}
