import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { billingError } from "@/lib/billing";
import { voiceAvailable } from "@/lib/roleplay";
import { parseDimensionScores, parseMessages } from "@/lib/types";
import { normalizeMessages } from "@/lib/conversation-time";
import { retryContextForGrade } from "@/lib/retry-moment";
import { resolveRoleplayAccess } from "@/lib/roleplay-access";
import { assertUsageAvailable, UsageLimitError, usageLimitPayload } from "@/lib/usage";

// Start a retry of one weak moment from a scored role-play. The earlier
// conversation stays, the weak rep line is dropped, and scoring later covers
// only that skill.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const paymentError = billingError(user.org);
  if (paymentError) return NextResponse.json(paymentError, { status: 402 });

  let remainingSeconds: number | null;
  try {
    remainingSeconds = (await assertUsageAvailable(user.org, user.id, "roleplay", 0)).remainingSeconds;
  } catch (error) {
    if (error instanceof UsageLimitError) {
      return NextResponse.json(usageLimitPayload(error), { status: 402 });
    }
    throw error;
  }

  const body = ((await req.json().catch(() => ({}))) ?? {}) as { skillKey?: unknown };
  if (typeof body.skillKey !== "string" || !body.skillKey.trim()) {
    return NextResponse.json({ error: "skillKey required" }, { status: 400 });
  }

  const session = await db.roleplaySession.findUnique({
    where: { id },
    include: { grade: true, scenario: true },
  });
  const access = session && (await resolveRoleplayAccess(session, user, true));
  if (!session || !access || access.kind === "hidden") {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }
  if (session.repId !== user.id || access.kind === "forbidden") {
    return NextResponse.json({ error: "Only the person who did this role-play can retry it." }, { status: 403 });
  }
  if (session.status !== "GRADED" || !session.grade) {
    return NextResponse.json({ error: "Score this role-play before retrying a moment." }, { status: 409 });
  }

  const scores = parseDimensionScores(session.grade.dimensionScoresJson);
  const skill = scores.find((dimension) => dimension.key === body.skillKey);
  if (!skill || skill.score > 3) {
    return NextResponse.json({ error: "That skill is not one to retry from this scorecard." }, { status: 400 });
  }

  const context = retryContextForGrade(
    normalizeMessages(parseMessages(session.messagesJson)),
    skill,
    session.grade.gradedBy,
    scores.map((dimension) => dimension.key),
  );
  if (!context) {
    return NextResponse.json({ error: "This moment could not be found in the transcript." }, { status: 422 });
  }

  const mode = session.mode === "VOICE" && voiceAvailable() ? "VOICE" : "TEXT";
  const retry = await db.roleplaySession.create({
    data: {
      orgId: user.orgId,
      repId: user.id,
      scenarioId: session.scenarioId,
      customerBriefId: session.customerBriefId,
      mode,
      status: "ACTIVE",
      messagesJson: JSON.stringify(context),
      retryOfId: session.id,
      retrySkillKey: skill.key,
      retrySkillName: skill.name,
      retryContextCount: context.length,
      meteredAt: mode === "TEXT" ? new Date() : null,
    },
  });

  return NextResponse.json({ id: retry.id, mode, remainingSeconds });
}
