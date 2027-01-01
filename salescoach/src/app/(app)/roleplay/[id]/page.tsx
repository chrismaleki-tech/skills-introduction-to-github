import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { parseDimensionScores, parseMessages, parsePersona, parseStringArray } from "@/lib/types";
import {
  conversationEndMs,
  durationLabels,
  normalizeMessages,
  segmentsFromTurns,
  timelineWarnings,
  turnsFromMessages,
} from "@/lib/conversation-time";
import { Card, EmptyState, PageHeader, StatusPill, fmtDateTime } from "@/components/ui";
import { GradeView } from "@/components/grade-view";
import { TranscriptView } from "@/components/transcript-view";
import { ConversationFocus } from "@/components/conversation-focus";
import { RoleplayChat } from "@/components/roleplay/chat";
import { VoiceRoleplay } from "@/components/roleplay/voice-session";
import { voiceAvailable } from "@/lib/roleplay";
import { DifficultyPill, fmtCallType } from "@/components/roleplay/difficulty-pill";
import { GradeSessionButton } from "@/components/roleplay/grade-session-button";
import { buyerIdentity, parseBuyerBrief, practiceObjective } from "@/lib/grounded-roleplay";
import { resolveRoleplayAccess } from "@/lib/roleplay-access";
import { resolveScoringRubric, rubricFromStoredScores } from "@/lib/scoring-rubric";
import { RubricBrief } from "@/components/rubric-brief";
import { retryContextForGrade } from "@/lib/retry-moment";

export default async function RoleplaySessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const session = await db.roleplaySession.findUnique({
    where: { id },
    include: { scenario: { include: { methodology: true } }, rep: true, grade: { include: { methodology: { select: { id: true, name: true } } } } },
  });
  const access = session && await resolveRoleplayAccess(session, user, true);
  if (!session || !access || access.kind === "hidden" || access.kind === "forbidden") notFound();
  const isOwner = session.repId === user.id;

  const grounded = access.kind === "grounded";
  const buyer = grounded ? parseBuyerBrief(access.brief.buyerJson) : null;
  const persona = buyer
    ? { ...buyerIdentity(buyer), industry: "" }
    : parsePersona(session.scenario.personaJson);
  const title = grounded ? access.brief.title : session.scenario.title;
  const objective = grounded ? practiceObjective(access.brief.objective) : "";
  const winConditions = grounded ? (objective ? [objective] : []) : parseStringArray(session.scenario.winConditionsJson);
  const messages = normalizeMessages(parseMessages(session.messagesJson));
  const offlineGrade = Boolean(session.grade && session.grade.gradedBy === "mock");
  const gradeScores = session.grade ? parseDimensionScores(session.grade.dimensionScoresJson) : [];
  const gradedBy = session.grade?.gradedBy ?? "";
  const retryableSkillKeys =
    isOwner && session.grade && !session.retryOfId
      ? gradeScores
          .filter((dimension) => dimension.score <= 3 && retryContextForGrade(messages, dimension, gradedBy, gradeScores.map((score) => score.key)))
          .map((dimension) => dimension.key)
      : [];
  const methodology = session.scenario.methodology
    ?? (user.org.activeMethodologyId
      ? await db.methodology.findUnique({ where: { id: user.org.activeMethodologyId } })
      : null);
  const scoringRubric = resolveScoringRubric(session.scenario.callType, methodology);

  const briefing = (
    <Card title={grounded ? "Private customer briefing" : "Scenario briefing"} className="mb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="font-medium">
            {persona.name}
            {persona.title && <span className="text-muted"> — {persona.title}</span>}
          </div>
          <div className="text-sm text-muted mt-0.5">
            {[persona.company, persona.industry].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">{fmtCallType(session.scenario.callType)}</span>
          <DifficultyPill difficulty={session.scenario.difficulty} />
        </div>
      </div>
      {scoringRubric && (
        <div className="mt-4">
          <RubricBrief name={scoringRubric.name} dimensions={scoringRubric.dimensions} />
        </div>
      )}
      {winConditions.length > 0 && (
        <div className="mt-4">
          <div className="text-xs text-muted uppercase tracking-wider mb-1.5">{grounded ? "Practice objective" : "A winning conversation"}</div>
          <ul className="space-y-1 text-sm">
            {winConditions.map((w, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-brand shrink-0">•</span>
                {w}
              </li>
            ))}
          </ul>
        </div>
      )}
      {buyer?.situation && (
        <div className="mt-4">
          <div className="mb-1.5 text-xs uppercase tracking-wider text-muted">Simulated situation · assumption</div>
          <p className="text-sm">{buyer.situation}</p>
        </div>
      )}
    </Card>
  );

  // --- ACTIVE, owned by the current user: live call (voice) or chat (text) ---
  if (session.status === "ACTIVE" && isOwner) {
    const voice = session.mode === "VOICE" && voiceAvailable();
    const retry = Boolean(session.retryOfId);
    const contextTurns = retry ? messages.slice(0, session.retryContextCount) : [];
    const minRepTurns = retry
      ? contextTurns.filter((message) => message.role === "rep").length + 1
      : 2;
    const timelineOffsetMs = retry
      ? contextTurns.reduce((max, message) => Math.max(max, message.atMs || 0), 0)
      : 0;
    return (
      <div>
        <PageHeader
          title={title}
          subtitle={
            retry
              ? session.retryContextCount > 0
                ? `Retry of ${session.retrySkillName ?? "one skill"}. The earlier conversation is kept. Say that moment again.`
                : `Retry of ${session.retrySkillName ?? "one skill"}. Start from the opening and say that moment again.`
              : voice
                ? "You are the rep, the AI is the prospect — it's a live call, so just talk."
                : "You are the rep, the AI is the prospect — start with your opener."
          }
          actions={<StatusPill status={session.status} />}
        />
        {retry && (
          <p className="mb-6 rounded-xl border border-brand/30 bg-brand/5 px-4 py-3 text-sm">
            {session.retryContextCount > 0
              ? `This is a retry. The conversation before the weak moment stays as it was. Only ${session.retrySkillName ?? "that skill"} is scored, and this retry does not count as a full practice call.`
              : `This is a retry from the opening. Only ${session.retrySkillName ?? "that skill"} is scored, and this retry does not count as a full practice call.`}
          </p>
        )}
        {briefing}
        {voice ? (
          <VoiceRoleplay
            sessionId={session.id}
            grounded={grounded}
            initialMessages={messages}
            personaName={persona.name}
            personaTitle={persona.title}
            personaCompany={persona.company}
            repName={user.name}
            startedAtIso={session.startedAt.toISOString()}
            minRepTurns={minRepTurns}
            timelineOffsetMs={timelineOffsetMs}
            retry={retry}
          />
        ) : (
          <RoleplayChat
            sessionId={session.id}
            initialMessages={messages}
            personaName={persona.name}
            repName={user.name}
            startedAtIso={session.startedAt.toISOString()}
            minRepTurns={minRepTurns}
            retry={retry}
          />
        )}
      </div>
    );
  }

  // --- ACTIVE, viewed by someone else (a manager): read-only ---
  if (session.status === "ACTIVE") {
    return (
      <div>
        <PageHeader
          title={title}
          subtitle={`${session.rep.name} started this session ${fmtDateTime(session.startedAt)}.`}
          actions={<StatusPill status={session.status} />}
        />
        {briefing}
        <Card>
          <EmptyState
            title="Session in progress"
            hint={`${session.rep.name} is still in this role-play. The transcript and score will appear here once they finish.`}
          />
        </Card>
      </div>
    );
  }

  // --- COMPLETED / GRADED: transcript + grade ---
  const turns = turnsFromMessages(messages);
  const segments = segmentsFromTurns(turns);
  const conversationMs = conversationEndMs(turns);
  const elapsedMs =
    session.endedAt != null ? Math.max(0, session.endedAt.getTime() - session.startedAt.getTime()) : null;
  const labels = durationLabels({ conversationMs, billedSec: session.durationSec });
  const warnings = timelineWarnings(turns, elapsedMs ?? conversationMs);
  const durationText = [
    labels.conversation ? `Conversation ${labels.conversation}` : "Conversation time unavailable",
    elapsedMs != null && labels.conversation && Math.floor(elapsedMs / 1000) !== Math.floor((conversationMs ?? 0) / 1000)
      ? `Elapsed ${durationLabels({ conversationMs: elapsedMs, billedSec: session.durationSec }).conversation}`
      : null,
    `Billed ${labels.billed}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={`${session.rep.name} · ${fmtDateTime(session.startedAt)} · ${durationText} · ${session.mode === "VOICE" ? "Voice" : "Text"} role-play`}
        actions={
          <div className="flex items-center gap-3">
            <StatusPill status={session.status} />
            <Link href="/roleplay" className="text-sm text-muted hover:text-foreground transition-colors">
              Back to sessions
            </Link>
          </div>
        }
      />
      {briefing}

      <ConversationFocus>
      <div className="space-y-6">
        {session.status === "COMPLETED" && !session.grade && (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-muted">
                This session ended without a score. Score it to see the scorecard.
              </p>
              <GradeSessionButton sessionId={session.id} />
            </div>
          </Card>
        )}

        {segments.length > 0 ? (
          <TranscriptView
            segments={segments}
            repName={session.rep.name}
            prospectName={persona.name}
            warnings={warnings}
          />
        ) : (
          <Card>
            <EmptyState title="No transcript" hint="This session ended before any messages were exchanged." />
          </Card>
        )}

        {session.grade && (
          <>
            {offlineGrade && (
              <p className="rounded-lg border border-line p-3 text-sm text-muted">
                Offline practice score. Live AI scoring is not configured for this workspace, so this scorecard uses the practice transcript and the call scorecard.
              </p>
            )}
            <GradeView
              grade={session.grade}
              segments={segments}
              repName={session.rep.name}
              prospectName={persona.name}
              rubricName={rubricFromStoredScores(session.grade.dimensionScoresJson, session.grade.methodology).name}
              retrySessionId={isOwner && !session.retryOfId ? session.id : undefined}
              retryableSkillKeys={retryableSkillKeys}
            />
          </>
        )}
      </div>
      </ConversationFocus>
    </div>
  );
}
