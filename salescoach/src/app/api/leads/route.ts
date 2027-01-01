import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { demoBookingUrl, sendDemoRequestEmail } from "@/lib/demo-email";
import { syncLeadToHubSpot } from "@/lib/hubspot";
import { captureError } from "@/lib/monitoring";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rate = await checkRateLimit({
    scope: "lead",
    identity: ip,
    limit: 5,
    windowSeconds: 60 * 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Try again later." },
      {
        status: 429,
        headers: { "retry-after": String(rate.retryAfterSeconds) },
      },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const data = body as { name?: unknown; email?: unknown; company?: unknown; source?: unknown };
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  const company = typeof data.company === "string" ? data.company.trim() : "";
  const source = typeof data.source === "string" ? data.source.trim().slice(0, 64) : "website";

  if (name.length < 2 || name.length > 120) {
    return NextResponse.json({ error: "Please enter your name." }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    return NextResponse.json({ error: "Please enter a valid work email." }, { status: 400 });
  }
  if (company.length > 160) {
    return NextResponse.json({ error: "Company name is too long." }, { status: 400 });
  }

  const lead = await db.lead.create({
    data: { name, email, company, source },
  });

  // The visitor already has a saved request. A HubSpot outage must not fail
  // the form; the error is logged so the deal can be created by hand.
  try {
    await syncLeadToHubSpot(lead);
  } catch (error) {
    await captureError(error, { scope: "hubspot-lead", leadId: lead.id });
  }

  // The request is already saved. A mail outage must not fail the form.
  const bookingUrl = demoBookingUrl();
  let emailed = false;
  try {
    const mail = await sendDemoRequestEmail({ name: lead.name, email: lead.email });
    emailed = mail.status === "sent";
  } catch (error) {
    await captureError(error, { scope: "demo-email", leadId: lead.id });
  }

  return NextResponse.json({ ok: true, id: lead.id, bookingUrl, emailed });
}
