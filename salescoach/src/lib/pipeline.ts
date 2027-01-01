import { db } from "./db";
import { pacificDayOfMonth, pacificDaysInMonth, pacificMonthStart } from "./pacific-time";
import { advanceAssignments } from "./assignments";
import { rubricForCallType } from "./call-type-rubrics";
import { resolveScoringRubric } from "./scoring-rubric";
import { callTypeLabel, difficultyLabel } from "./scenario-options";
import { gradeTranscript } from "./grading";
import { decideSampling, durationBand, type RepMonthStats } from "./sampling";
import { mockTranscript, parseProvidedTranscript, transcribeAudio } from "./transcription";
import {
  meterSecondsForCall,
  releaseCallReview,
  reserveCallReview,
  settleCallReview,
  UsageLimitError,
} from "./usage";
import { captureError } from "./monitoring";
import { resolveRoleplayAccess, visibleGroundedRoleplay } from "./roleplay-access";
import { normalizeMessages, segmentsFromTurns, turnsFromMessages, turnsFromSegments } from "./conversation-time";
import type { AppUser } from "./session";
import {
  EMPTY_COMPANY_PROFILE,
  parseCompanyProfile,
  parseIngestionPolicy,
  parseMessages,
  parsePersona,
  parseSegments,
  type TranscriptSegment,
} from "./types";

// Processing pipeline for ingested calls. Runs inline in dev; in production
// each step becomes a queue job (see README architecture notes).

export interface IngestCallInput {
  orgId: string;
  repId: string;
  source: "UPLOAD" | "WEBHOOK" | "API" | "DIALER";
  direction?: string;
  callType?: string;
  durationSec: number;
  externalId?: string;
  prospectName?: string;
  callDate?: Date;
  audio?: { buffer: Buffer; mimeType: string; path?: string };
  providedTranscript?: string; // text or JSON transcript, skips transcription
  repFlagged?: boolean;
}

export async function ingestCall(input: IngestCallInput) {
  // Dedup on provider call id.
  if (input.externalId) {
    const existing = await db.call.findUnique({
      where: { orgId_externalId: { orgId: input.orgId, externalId: input.externalId } },
    });
    if (existing) return { call: existing, deduped: true };
  }

  const org = await db.org.findUniqueOrThrow({ where: { id: input.orgId } });
  const policy = parseIngestionPolicy(org.ingestionPolicyJson);
  const now = input.callDate ?? new Date();

  const stats = await repMonthStats(input.orgId, input.repId, now, input.durationSec);
  const decision = decideSampling(
    policy,
    { durationSec: input.durationSec, source: input.source, repFlagged: input.repFlagged },
    stats,
  );

  const call = await db.call.create({
    data: {
      orgId: input.orgId,
      repId: input.repId,
      source: input.source,
      direction: input.direction ?? "outbound",
      callType: input.callType ?? "unknown",
      durationSec: input.durationSec,
      externalId: input.externalId,
      prospectName: input.prospectName ?? "",
      audioPath: input.audio?.path,
      callDate: now,
      status: decision.grade ? "QUEUED" : decision.samplingStatus === "BELOW_MIN_DURATION" ? "SKIPPED" : "INGESTED",
      samplingStatus: decision.samplingStatus,
    },
  });

  if (input.source === "UPLOAD") {
    await advanceAssignments({ repId: input.repId, type: "UPLOAD_CALLS", at: now });
  }

  if (decision.grade) {
    await processCall(call.id, input);
  } else if (input.providedTranscript) {
    // Store the transcript even when not graded, so "grade this call now" is instant.
    const segments = parseProvidedTranscript(input.providedTranscript);
    if (segments.length) await storeTranscript(call.id, segments, "provided");
  }

  return { call: await db.call.findUniqueOrThrow({ where: { id: call.id } }), deduped: false };
}

// Transcribe (if needed) and grade a call. Also used by "grade this call now".
//
// Call-review allowance is reserved before any paid work (transcription or
// grading) and settled when the grade is stored; a failure releases it. The
// reservation lives on the Call row, so a retry of a call that is already
// settled or still reserved does not charge a second time.
export async function processCall(callId: string, input?: Partial<IngestCallInput>) {
  const call = await db.call.findUniqueOrThrow({
    where: { id: callId },
    include: {
      transcript: true,
      grade: true,
      org: { include: { companyContext: true } },
    },
  });

  try {
    // Work out the transcript source first; none of this is paid work.
    let known: { segments: TranscriptSegment[]; engine: string } | null = null;
    if (call.transcript) {
      known = {
        segments: segmentsFromTurns(turnsFromSegments(parseSegments(call.transcript.segmentsJson))),
        engine: call.transcript.engine,
      };
    } else if (input?.providedTranscript) {
      known = {
        segments: segmentsFromTurns(turnsFromSegments(parseProvidedTranscript(input.providedTranscript))),
        engine: "provided",
      };
    }

    const meter = meterSecondsForCall({
      source: call.source,
      durationSec: call.durationSec,
      hasAudio: Boolean(call.audioPath || input?.audio),
      segments: known?.segments ?? null,
    });
    const reservation = await reserveCallReview(call.id, meter);
    if (!reservation.reserved) throw reservation.error;

    let segments: TranscriptSegment[];
    let engine: string;
    if (known) {
      ({ segments, engine } = known);
    } else if (input?.audio) {
      await db.call.update({ where: { id: callId }, data: { status: "TRANSCRIBING" } });
      const result = await transcribeAudio(input.audio.buffer, input.audio.mimeType);
      segments = result.segments;
      engine = result.engine;
    } else {
      // No audio and no transcript (e.g. seeded/demo webhook without payload).
      segments = mockTranscript(hashId(callId));
      engine = "mock";
    }

    if (!segments.length) throw new Error("Empty transcript — check the transcript format or audio file.");
    if (!call.transcript) await storeTranscript(callId, segments, engine);

    await db.call.update({ where: { id: callId }, data: { status: "GRADING" } });
    await gradeSubject({
      orgId: call.orgId,
      subjectType: "CALL",
      callId,
      segments,
      callType: call.callType,
    });
    await settleCallReview(callId);
    await db.call.update({ where: { id: callId }, data: { status: "GRADED" } });
  } catch (err) {
    if (!(err instanceof UsageLimitError)) {
      await captureError(err, {
        operation: "process_call",
        callId,
        orgId: call.orgId,
        repId: call.repId,
      });
      await releaseCallReview(callId);
    }
    await db.call.update({
      where: { id: callId },
      data: { status: "FAILED", failReason: err instanceof Error ? err.message : String(err) },
    });
    throw err;
  }
}

// Grade a completed role-play session through the same engine.
export class RoleplayAccessError extends Error {
  constructor() {
    super("Session not found");
  }
}

export async function gradeRoleplay(sessionId: string, user?: NonNullable<AppUser>) {
  const session = await db.roleplaySession.findUniqueOrThrow({
    where: { id: sessionId },
    include: { scenario: true },
  });
  const access = user && await resolveRoleplayAccess(session, user, true);
  if ((access && access.kind !== "generic" && access.kind !== "grounded") ||
      (session.customerBriefId !== null && access?.kind !== "grounded")) {
    throw new RoleplayAccessError();
  }
  const messages = normalizeMessages(parseMessages(session.messagesJson));
  const segments: TranscriptSegment[] = turnsFromMessages(messages).map((turn) => ({
    turnId: turn.turnId,
    speaker: turn.speaker,
    startSec: turn.startMs == null ? Number.NaN : turn.startMs / 1000,
    endSec:
      turn.startMs == null
        ? Number.NaN
        : turn.startMs / 1000 + Math.max(2, turn.text.split(/\s+/).length * 0.45),
    text: turn.text,
  }));
  if (!segments.length) throw new Error("Role-play has no transcript to grade.");

  if (access?.kind === "grounded" && user) {
    await gradeSubject({
      orgId: session.orgId,
      subjectType: "ROLEPLAY",
      roleplayId: sessionId,
      segments,
      callType: session.scenario.callType,
      methodologyId: session.scenario.methodologyId ?? undefined,
      grounded: { user, session, briefId: access.brief.id, objective: access.brief.objective },
      retrySkillKey: session.retrySkillKey ?? undefined,
      retrySkillName: session.retrySkillName ?? undefined,
    });
    // Private practice must not change a team assignment's observable progress.
    return;
  }

  const persona = parsePersona(session.scenario.personaJson);
  const winConditions = JSON.parse(session.scenario.winConditionsJson || "[]") as string[];
  const scenarioContext = [
    `The rep was practicing a ${callTypeLabel(session.scenario.callType).toLowerCase()} against ${persona.name}, ${persona.title} at ${persona.company} (${persona.industry}).`,
    persona.situation ? `Situation: ${persona.situation}` : "",
    persona.offering ? `The rep sells: ${persona.offering}` : "",
    persona.objective ? `The rep's objective for this call: ${persona.objective}. Judge the call primarily on progress toward this objective.` : "",
    `Prospect temperament: ${persona.personality}${persona.attitude ? ` (attitude: ${persona.attitude}` : ""}${persona.interest ? `${persona.attitude ? ", " : " ("}starting interest: ${persona.interest}` : ""}${persona.attitude || persona.interest ? ")" : ""}.`,
    persona.painPoints.length ? `Pain points the rep could have uncovered: ${persona.painPoints.join("; ")}.` : "",
    persona.objections.length ? `Scripted objections: ${persona.objections.join("; ")}.` : "",
    `Difficulty: ${difficultyLabel(session.scenario.difficulty)} (${session.scenario.difficulty}). ${difficultyGradingNote(session.scenario.difficulty, session.scenario.callType)}`,
    winConditions.length ? `A winning conversation: ${winConditions.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  await gradeSubject({
    orgId: session.orgId,
    subjectType: "ROLEPLAY",
    roleplayId: sessionId,
    segments,
    callType: session.scenario.callType,
    scenarioContext,
    methodologyId: session.scenario.methodologyId ?? undefined,
    retrySkillKey: session.retrySkillKey ?? undefined,
    retrySkillName: session.retrySkillName ?? undefined,
  });
  await db.roleplaySession.update({ where: { id: sessionId }, data: { status: "GRADED" } });
  // A retry is practice on one skill. It does not count as finishing an assignment.
  if (!session.retryOfId) {
    await advanceAssignments({ repId: session.repId, type: "ROLEPLAY", scenarioId: session.scenarioId });
  }
}

function difficultyGradingNote(d: string, callType: string): string {
  const rubric = rubricForCallType(callType);
  const lens = rubric
    ? `Score this call only on the ${rubric.name} skills. Do not mark the rep down for a skill this call is not supposed to include.`
    : "";
  const level =
    d === "easy"
      ? "This was a beginner scenario: reward a clean version of this call, and do not require advanced technique."
      : d === "hard"
        ? "This was an advanced scenario: the prospect was deliberately tough. Give credit for composure, and hold the rep to a high bar on the skills for this call."
        : "This was an intermediate scenario: expect a realistic version of this call, with the main skill done and the ending earned.";
  return [level, lens].filter(Boolean).join(" ");
}

// Shared grading entry: resolves rubric + company context, runs the engine,
// persists the Grade row. Pure function of transcript + rubric + context.
async function gradeSubject(args: {
  orgId: string;
  subjectType: "CALL" | "ROLEPLAY";
  callId?: string;
  roleplayId?: string;
  segments: TranscriptSegment[];
  callType?: string;
  scenarioContext?: string;
  methodologyId?: string;
  retrySkillKey?: string;
  retrySkillName?: string;
  grounded?: {
    user: NonNullable<AppUser>;
    session: Parameters<typeof resolveRoleplayAccess>[0] & { messagesJson: string };
    briefId: string;
    objective: string;
  };
}) {
  const org = await db.org.findUniqueOrThrow({
    where: { id: args.orgId },
    include: { companyContext: true },
  });
  const methodologyId = args.methodologyId ?? org.activeMethodologyId;
  if (!methodologyId) throw new Error("No active methodology configured for this team.");
  const methodology = await db.methodology.findUniqueOrThrow({ where: { id: methodologyId } });
  const scoringRubric = resolveScoringRubric(args.callType, methodology);
  if (!scoringRubric) throw new Error("No scoring rubric configured for this conversation.");
  const dimensions = args.retrySkillKey
    ? scoringRubric.dimensions.filter((dimension) => dimension.key === args.retrySkillKey)
    : scoringRubric.dimensions;
  if (args.retrySkillKey && dimensions.length !== 1) {
    throw new Error("This retry skill is not on the scorecard for this conversation.");
  }

  const grounded = args.grounded;
  if (grounded && (await resolveRoleplayAccess(grounded.session, grounded.user)).kind !== "grounded") {
    throw new RoleplayAccessError();
  }
  const result = await gradeTranscript({
    segments: segmentsFromTurns(turnsFromSegments(args.segments)),
    dimensions,
    company: grounded ? EMPTY_COMPANY_PROFILE : parseCompanyProfile(org.companyContext?.profileJson ?? "{}"),
    subjectType: args.subjectType,
    callType: args.callType,
    scenarioContext: args.scenarioContext,
    practiceObjective: grounded?.objective,
  });

  const summary = args.retrySkillName
    ? `This retry was scored on ${args.retrySkillName}.`
    : result.summary;

  const data = {
    orgId: args.orgId,
    subjectType: args.subjectType,
    methodologyId,
    dimensionScoresJson: JSON.stringify(result.dimensionScores),
    overallScore: result.overallScore,
    band: result.band,
    strengthsJson: JSON.stringify(result.strengths),
    improvementsJson: JSON.stringify(result.improvements),
    summary,
    mechanicsJson: JSON.stringify(result.mechanics),
    gradedBy: result.gradedBy,
  };

  if (args.callId) {
    await db.grade.upsert({
      where: { callId: args.callId },
      create: { ...data, callId: args.callId },
      update: data,
    });
  } else if (args.roleplayId && grounded) {
    const roleplayId = args.roleplayId;
    await db.$transaction(async (tx) => {
      // Recheck authorization and the exact practice transcript after model
      // work. Save the grade and state together; revocation also clears both.
      const updated = await tx.roleplaySession.updateMany({
        where: {
          id: roleplayId,
          ...visibleGroundedRoleplay(grounded.user),
          customerBriefId: grounded.briefId,
          messagesJson: grounded.session.messagesJson,
          status: { in: ["COMPLETED", "GRADED"] },
        },
        data: { status: "GRADED" },
      });
      if (!updated.count) throw new RoleplayAccessError();
      await tx.grade.upsert({
        where: { roleplayId },
        create: { ...data, roleplayId },
        update: data,
      });
    });
  } else if (args.roleplayId) {
    await db.grade.upsert({
      where: { roleplayId: args.roleplayId },
      create: { ...data, roleplayId: args.roleplayId },
      update: data,
    });
  }
  return result;
}

async function storeTranscript(callId: string, segments: TranscriptSegment[], engine: string) {
  const stored = segmentsFromTurns(turnsFromSegments(segments));
  await db.transcript.create({
    data: {
      callId,
      segmentsJson: JSON.stringify(stored),
      fullText: segments.map((s) => `${s.speaker.toUpperCase()}: ${s.text}`).join("\n"),
      engine,
    },
  });
}

async function repMonthStats(
  orgId: string,
  repId: string,
  now: Date,
  currentDurationSec: number,
): Promise<RepMonthStats> {
  const monthStart = pacificMonthStart(now);
  const daysInMonth = pacificDaysInMonth(now);

  const monthCalls = await db.call.findMany({
    where: {
      orgId,
      repId,
      callDate: { gte: monthStart },
      source: { not: "UPLOAD" },
      samplingStatus: { not: "BELOW_MIN_DURATION" },
    },
    select: { durationSec: true, samplingStatus: true },
  });

  const band = durationBand(currentDurationSec);
  const auto = monthCalls.filter(
    (c) => c.samplingStatus === "SAMPLED" || c.samplingStatus === "WITHIN_THRESHOLD",
  );
  return {
    eligibleCallsThisMonth: monthCalls.length + 1,
    autoGradedThisMonth: auto.length,
    sampledInSameDurationBand: auto.filter((c) => durationBand(c.durationSec) === band).length,
    dayOfMonth: pacificDayOfMonth(now),
    daysInMonth,
  };
}

function hashId(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
