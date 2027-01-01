import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { gradeRoleplay, RoleplayAccessError } from "@/lib/pipeline";
import { currentUser } from "@/lib/session";
import { resolveRoleplayAccess, visibleGroundedRoleplay } from "@/lib/roleplay-access";
import { parseMessages } from "@/lib/types";
import { newRepTurnCount } from "@/lib/retry-moment";
import { meterRoleplaySession } from "@/lib/usage";

// End a session and grade it. Idempotent: an already-COMPLETED session is
// simply graded; an already-GRADED session returns its existing score.
//
// Ending is never blocked by billing: the minutes were charged while the
// session ran, and a session cut off by the allowance or by trial expiry must
// still be able to save its feedback.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();

  const session = await db.roleplaySession.findUnique({
    where: { id },
    include: { grade: true, org: true },
  });
  const access = session && await resolveRoleplayAccess(session, user, true);
  if (!session || !access || access.kind === "hidden") {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }
  if (access.kind === "forbidden") {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }

  if (access.kind === "generic" && session.status === "GRADED" && session.grade) {
    return NextResponse.json({ overallScore: session.grade.overallScore });
  }
  if (access.kind === "grounded" && session.status === "GRADED") return groundedScore(id, user);

  const messages = parseMessages(session.messagesJson);
  if (session.retryOfId) {
    if (newRepTurnCount(messages, session.retryContextCount) < 1) {
      return NextResponse.json(
        { error: "Say the moment again before scoring this retry." },
        { status: 422 },
      );
    }
  } else {
    const repTurns = messages.filter((m) => m.role === "rep").length;
    if (repTurns < 2) {
      return NextResponse.json(
        { error: "Have the conversation before scoring. Send at least two messages." },
        { status: 422 },
      );
    }
  }

  if (session.status === "ACTIVE") {
    // Charges the final (capped) gap since the last heartbeat and completes
    // the session under the org lock.
    await meterRoleplaySession(id, { final: true });
  }

  try {
    await gradeRoleplay(id, user);
  } catch (err) {
    if (err instanceof RoleplayAccessError) return NextResponse.json({ error: "Session not found" }, { status: 404 });
    return NextResponse.json(
      { error: access.kind === "generic" && err instanceof Error ? err.message : "Scoring failed" },
      { status: 500 },
    );
  }

  if (access.kind === "grounded") return groundedScore(id, user);
  const grade = await db.grade.findUnique({ where: { roleplayId: id } });
  if (!grade) return NextResponse.json({ error: "Grade was not created" }, { status: 500 });
  return NextResponse.json({ overallScore: grade.overallScore });
}

async function groundedScore(id: string, user: Awaited<ReturnType<typeof currentUser>>) {
  const result = await db.roleplaySession.findFirst({
    where: { id, ...visibleGroundedRoleplay(user) },
    select: { grade: { select: { overallScore: true, gradedBy: true } } },
  });
  if (!result?.grade) return NextResponse.json({ error: "Session not found" }, { status: 404 });
  return NextResponse.json({ overallScore: result.grade.overallScore }, { headers: { "Cache-Control": "no-store" } });
}
