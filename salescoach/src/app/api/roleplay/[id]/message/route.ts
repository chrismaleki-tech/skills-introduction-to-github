import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { prospectReply } from "@/lib/roleplay";
import { currentUser } from "@/lib/session";
import { parseCompanyProfile, parseMessages, parsePersona, type RoleplayMessage } from "@/lib/types";
import { nextTurnId, normalizeMessages } from "@/lib/conversation-time";
import { nextMessageAtMs } from "@/lib/retry-moment";
import { billingError } from "@/lib/billing";
import { meterRoleplaySession, roleplayCutoffMessage } from "@/lib/usage";
import { parseBuyerBrief } from "@/lib/grounded-roleplay";
import { resolveRoleplayAccess, visibleGroundedRoleplay } from "@/lib/roleplay-access";

const MAX_MESSAGE_CHARS = 2000;

// Rep sends a message; the AI prospect replies. Both turns are appended to the
// session transcript. If the prospect engine fails, the rep's message is still
// persisted so nothing typed is lost.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const paymentError = billingError(user.org);
  if (paymentError) return NextResponse.json(paymentError, { status: 402 });

  const session = await db.roleplaySession.findUnique({
    where: { id },
    include: { scenario: true, org: { include: { companyContext: true } } },
  });
  const access = session && await resolveRoleplayAccess(session, user);
  if (!session || !access || access.kind === "hidden") return missingSession();
  if (access.kind === "forbidden") {
    return NextResponse.json({ error: "Only the session owner can send messages" }, { status: 403 });
  }
  if (session.status !== "ACTIVE") {
    return NextResponse.json({ error: "Session is no longer active" }, { status: 409 });
  }

  const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return NextResponse.json({ error: "Message text required" }, { status: 400 });
  if (text.length > MAX_MESSAGE_CHARS) {
    return NextResponse.json(
      { error: `Message too long (max ${MAX_MESSAGE_CHARS} characters)` },
      { status: 400 },
    );
  }

  const prior = normalizeMessages(parseMessages(session.messagesJson));
  const atMs = nextMessageAtMs(prior, session.startedAt);
  const repMessage: RoleplayMessage = { id: nextTurnId(prior), role: "rep", text, atMs };
  const history = [...prior, repMessage];

  const grounded = access.kind === "grounded";
  const historyJson = JSON.stringify(history);
  const guardedSession = grounded
    ? { id, ...visibleGroundedRoleplay(user), customerBriefId: access.brief.id, status: "ACTIVE" }
    : null;
  // Persist the rep turn before anything that can fail, so nothing typed is lost.
  if (guardedSession) {
    const saved = await db.roleplaySession.updateMany({
      where: { ...guardedSession, messagesJson: session.messagesJson },
      data: { messagesJson: historyJson },
    });
    if (!saved.count) return changedSession(session, user);
  } else {
    await db.roleplaySession.update({ where: { id }, data: { messagesJson: historyJson } });
  }

  // Charge the (capped) time since the previous turn. If that empties the
  // allowance or the trial has expired, the session is completed and the
  // prospect does not reply; the rep's message is kept for grading.
  const meter = await meterRoleplaySession(id);
  if (meter.endedReason) {
    return NextResponse.json(
      {
        ...roleplayCutoffMessage(meter.endedReason),
        ended: meter.endedReason,
        remainingSeconds: meter.remainingSeconds,
        limitSeconds: meter.limitSeconds,
        billingUrl: "/billing",
      },
      { status: 402 },
    );
  }

  let reply: string;
  try {
    if (grounded && (await resolveRoleplayAccess(session, user)).kind !== "grounded") return missingSession();
    reply = await prospectReply(
      {
        persona: parsePersona(session.scenario.personaJson),
        difficulty: session.scenario.difficulty,
        callType: session.scenario.callType,
        ...(grounded
          ? { buyerBrief: parseBuyerBrief(access.brief.buyerJson) }
          : { companyDescription: parseCompanyProfile(session.org.companyContext?.profileJson ?? "{}").description }),
      },
      history,
      session.mode === "VOICE" ? "voice" : "text",
    );
  } catch {
    return NextResponse.json(
      { error: "The prospect engine failed to reply. Your message was saved — try sending again." },
      { status: 502 },
    );
  }

  const replyAtMs = nextMessageAtMs(history, session.startedAt);
  const prospectMessage: RoleplayMessage = {
    id: nextTurnId(history),
    role: "prospect",
    text: reply,
    atMs: replyAtMs,
  };
  const data = { messagesJson: JSON.stringify([...history, prospectMessage]) };
  if (guardedSession) {
    const saved = await db.roleplaySession.updateMany({ where: { ...guardedSession, messagesJson: historyJson }, data });
    if (!saved.count) return changedSession(session, user);
    if ((await resolveRoleplayAccess(session, user)).kind !== "grounded") return missingSession();
  } else {
    await db.roleplaySession.update({ where: { id }, data });
  }

  return NextResponse.json({
    reply,
    remainingSeconds: meter.remainingSeconds,
    limitSeconds: meter.limitSeconds,
    durationSec: meter.durationSec,
  }, grounded ? { headers: { "Cache-Control": "no-store" } } : undefined);
}

function missingSession() {
  return NextResponse.json({ error: "Session not found" }, { status: 404 });
}

async function changedSession(...args: Parameters<typeof resolveRoleplayAccess>) {
  if ((await resolveRoleplayAccess(...args)).kind !== "grounded") return missingSession();
  return NextResponse.json({ error: "The session changed while responding. Reload before continuing." }, { status: 409 });
}
