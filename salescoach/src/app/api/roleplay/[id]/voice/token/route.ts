import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getClient } from "@/lib/ai";
import { currentUser } from "@/lib/session";
import { parseCompanyProfile, parsePersona } from "@/lib/types";
import { billingError } from "@/lib/billing";
import { buyerIdentity, parseBuyerBrief, PRIVATE_VOICE_TTL_SECONDS } from "@/lib/grounded-roleplay";
import { resolveRoleplayAccess, visibleGroundedRoleplay } from "@/lib/roleplay-access";
import {
  buildPrivateVoiceRealtimeSession,
  buildProspectSystemPrompt,
  buildVoiceRealtimeSession,
  voiceAvailable,
  voiceForPersona,
} from "@/lib/roleplay";
import {
  assertUsageAvailable,
  meterRoleplaySession,
  roleplayCutoffMessage,
  UsageLimitError,
  usageLimitPayload,
} from "@/lib/usage";

// Mint a short-lived OpenAI Realtime client secret for a live voice role-play.
// The browser uses it to open a WebRTC call directly with OpenAI; the real
// API key never leaves the server. For private practice the session is just a
// transcription/audio renderer: a browser Realtime client can see its session
// instructions, and an issued secret cannot enforce a later source revocation.
const TOKEN_TTL_SECONDS = 600;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const paymentError = billingError(user.org);
  if (paymentError) return NextResponse.json(paymentError, { status: 402 });

  const session = await db.roleplaySession.findUnique({
    where: { id },
    include: { scenario: true, org: { include: { companyContext: true } } },
  });
  const access = session && await resolveRoleplayAccess(session, user);
  if (!session || !access || access.kind === "hidden") {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }
  if (access.kind === "forbidden") {
    return NextResponse.json({ error: "Only the session owner can join the call" }, { status: 403 });
  }
  if (session.status !== "ACTIVE") {
    return NextResponse.json({ error: "Session is no longer active" }, { status: 409 });
  }
  if (!voiceAvailable()) {
    return NextResponse.json(
      {
        error:
          "Voice role-play is not configured on this server (OPENAI_API_KEY is missing). Use the text role-play instead.",
        code: "VOICE_UNAVAILABLE",
      },
      { status: 503 },
    );
  }

  try {
    await assertUsageAvailable(session.org, session.repId, "roleplay", 0);
  } catch (error) {
    if (error instanceof UsageLimitError) {
      return NextResponse.json(usageLimitPayload(error), { status: 402 });
    }
    throw error;
  }

  const persona = parsePersona(session.scenario.personaJson);
  const grounded = access.kind === "grounded";
  const voice = voiceForPersona(grounded ? { ...persona, ...buyerIdentity(parseBuyerBrief(access.brief.buyerJson)) } : persona);
  const realtime = grounded
    ? buildPrivateVoiceRealtimeSession(voice)
    : buildVoiceRealtimeSession({
        instructions: buildProspectSystemPrompt({
          persona,
          difficulty: session.scenario.difficulty,
          callType: session.scenario.callType,
          companyDescription: parseCompanyProfile(session.org.companyContext?.profileJson ?? "{}").description,
        }, "voice"),
        voice,
        transcriptionPrompt: `Sales call between a salesperson and ${persona.name} at ${persona.company}.`,
      });

  // Metering starts now: the microphone prompt is already behind us and the
  // WebRTC handshake takes a second or two. On a reconnect this also charges
  // the (capped) gap since the last heartbeat of the dropped leg.
  const meter = await meterRoleplaySession(id);
  if (meter.endedReason) {
    return NextResponse.json(
      {
        ...roleplayCutoffMessage(meter.endedReason),
        remainingSeconds: meter.remainingSeconds,
        limitSeconds: meter.limitSeconds,
        billingUrl: "/billing",
      },
      { status: 402 },
    );
  }

  let secret: { value: string; expires_at: number };
  try {
    secret = await getClient().realtime.clientSecrets.create({
      expires_after: { anchor: "created_at", seconds: grounded ? PRIVATE_VOICE_TTL_SECONDS : TOKEN_TTL_SECONDS },
      session: realtime,
    });
  } catch (err) {
    if (!grounded) console.error("[voice] realtime client secret failed", err);
    return NextResponse.json(
      {
        error: "Could not start the voice call. Try again, or switch to text.",
        code: "VOICE_CONNECT_FAILED",
      },
      { status: 502 },
    );
  }

  if (grounded) {
    if (session.mode !== "VOICE") {
      const updated = await db.roleplaySession.updateMany({
        where: { id, ...visibleGroundedRoleplay(user), status: "ACTIVE" },
        data: { mode: "VOICE" },
      });
      if (!updated.count) return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    if ((await resolveRoleplayAccess(session, user)).kind !== "grounded") {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
  } else if (session.mode !== "VOICE") {
    await db.roleplaySession.update({ where: { id }, data: { mode: "VOICE" } });
  }

  return NextResponse.json({
    clientSecret: secret.value,
    expiresAt: secret.expires_at,
    voice,
    ...(!grounded ? { personaName: persona.name } : {}),
    remainingSeconds: meter.remainingSeconds,
    limitSeconds: meter.limitSeconds,
    durationSec: meter.durationSec,
  }, { headers: { "Cache-Control": "no-store" } });
}
