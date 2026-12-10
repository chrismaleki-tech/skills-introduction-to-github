import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runDiagnostics } from "@/lib/diagnostics";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const deep = new URL(req.url).searchParams.get("deep") === "1";
  if (deep) {
    const secret = process.env.OPS_SECRET;
    const supplied = req.headers.get("authorization");
    if (!secret || supplied !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const diagnostics = await runDiagnostics();
    return NextResponse.json(diagnostics, { status: diagnostics.ok ? 200 : 503 });
  }

  try {
    await db.$queryRaw`SELECT 1`;
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }

  // Separate from the database ping so uptime checks do not call HubSpot.
  if (new URL(req.url).searchParams.get("hubspot") === "1") {
    const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
    if (!token) return NextResponse.json({ ok: true, hubspot: "missing" });
    try {
      const response = await fetch("https://api.hubapi.com/crm/v3/pipelines/deals", {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      return NextResponse.json({ ok: true, hubspot: response.ok ? "ok" : `http_${response.status}` });
    } catch {
      return NextResponse.json({ ok: true, hubspot: "unreachable" });
    }
  }

  return NextResponse.json({ ok: true });
}
