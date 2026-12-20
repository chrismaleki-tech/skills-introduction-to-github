import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { parseDimensionScores, parseMessages, parsePersona, parseStringArray, type TranscriptSegment } from "@/lib/types";
import { Card, EmptyState, PageHeader, StatusPill, fmtDateTime, fmtDuration } from "@/components/ui";
import { GradeView } from "@/components/grade-view";
import { TranscriptView } from "@/components/transcript-view";
import { RoleplayChat } from "@/components/roleplay/chat";
import { VoiceRoleplay } from "@/components/roleplay/voice-session";
import { voiceAvailable } from "@/lib/roleplay";
import { DifficultyPill, fmtCallType } from "@/components/roleplay/difficulty-pill";
import { GradeSessionButton } from "@/components/roleplay/grade-session-button";
import { buyerIdentity, parseBuyerBrief, practiceObjective } from "@/lib/grounded-roleplay";
import { resolveRoleplayAccess } from "@/lib/roleplay-access";

export default async function RoleplaySessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const session = await db.roleplaySession.findUnique({
    where: { id },
    include: { scenario: true, rep: true, grade: true },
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
  const messages = parseMessages(session.messagesJson);
  const offline = grounded && session.grade?.gradedBy === "mock";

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
    return (
      <div>
        <PageHeader
          title={title}
          subtitle={
            voice
              ? "You are the rep, the AI is the prospect — it's a live call, so just talk."
              : "You are the rep, the AI is the prospect — start with your opener."
          }
          actions={<StatusPill status={session.status} />}
        />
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
          />
        ) : (
          <RoleplayChat
            sessionId={session.id}
            initialMessages={messages}
            personaName={persona.name}
            repName={user.name}
            startedAtIso={session.startedAt.toISOString()}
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
            hint={`${session.rep.name} is still in this role-play. The transcript and grade will appear here once they finish.`}
          />
        </Card>
      </div>
    );
  }

  // --- COMPLETED / GRADED: transcript + grade ---
  const segments: TranscriptSegment[] = messages.map((m) => ({
    speaker: m.role,
    startSec: m.atMs / 1000,
    endSec: m.atMs / 1000,
    text: m.text,
  }));

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={`${session.rep.name} · ${fmtDateTime(session.startedAt)} · ${fmtDuration(session.durationSec)} · ${session.mode === "VOICE" ? "Voice" : "Text"} role-play`}
        actions={
          <div className="flex items-center gap-3">
            <StatusPill status={offline ? "COMPLETED" : session.status} />
            <Link href="/roleplay" className="text-sm text-muted hover:text-foreground transition-colors">
              Back to sessions
            </Link>
          </div>
        }
      />
      {briefing}

      <div className="space-y-6">
        {session.status === "COMPLETED" && !session.grade && (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-muted">
                This session ended without being graded. Run it through the grading engine to get the scorecard.
              </p>
              <GradeSessionButton sessionId={session.id} />
            </div>
          </Card>
        )}

        {segments.length > 0 ? (
          <TranscriptView segments={segments} repName={session.rep.name} prospectName={persona.name} />
        ) : (
          <Card>
            <EmptyState title="No transcript" hint="This session ended before any messages were exchanged." />
          </Card>
        )}

        {session.grade && (
          offline ? (
            <Card title="Practice saved · not scored">
              <p className="text-sm text-muted">Live AI scoring is not configured for this workspace. Review your transcript against the practice objective and rubric.</p>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
                {parseDimensionScores(session.grade.dimensionScoresJson).map(({ key, name }) => <li key={key}>{name}</li>)}
              </ul>
            </Card>
          ) : <GradeView grade={session.grade} />
        )}
      </div>
    </div>
  );
}
