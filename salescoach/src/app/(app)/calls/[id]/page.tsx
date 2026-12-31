import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { parseSegments } from "@/lib/types";
import {
  conversationEndMs,
  durationLabels,
  segmentsFromTurns,
  timelineWarnings,
  turnsFromSegments,
} from "@/lib/conversation-time";
import { GradeView } from "@/components/grade-view";
import { rubricFromStoredScores } from "@/lib/scoring-rubric";
import { TranscriptView } from "@/components/transcript-view";
import { ConversationFocus } from "@/components/conversation-focus";
import { GradeNowButton } from "@/components/calls/grade-now-button";
import { OverrideForm } from "@/components/calls/override-form";
import { DeleteCallButton } from "@/components/calls/delete-call-button";
import {
  Card,
  EmptyState,
  PageHeader,
  SamplingPill,
  StatusPill,
  callSourceLabel,
  fmtDateTime,
  fmtDuration,
} from "@/components/ui";

export default async function CallReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await currentUser();
  const manager = isManagerRole(user.role);

  const call = await db.call.findFirst({
    where: { id, orgId: user.orgId },
    include: { rep: true, transcript: true, grade: true },
  });
  if (!call || (!manager && call.repId !== user.id)) notFound();

  const segments = call.transcript ? segmentsFromTurns(turnsFromSegments(parseSegments(call.transcript.segmentsJson))) : [];
  const turns = turnsFromSegments(segments);
  const transcriptMs = conversationEndMs(turns);
  const recordedMs = Math.max(0, Math.round(call.durationSec)) * 1000;
  const callLabels = durationLabels({
    conversationMs: transcriptMs,
    billedSec: call.meteredSec || call.durationSec,
    recordedSec: call.durationSec,
  });
  const callWarnings = timelineWarnings(turns, recordedMs);
  const canGradeNow = !call.grade && (call.status === "INGESTED" || call.status === "SKIPPED");
  const gradeMethodology = call.grade
    ? await db.methodology.findUnique({ where: { id: call.grade.methodologyId }, select: { id: true, name: true } })
    : null;

  return (
    <div>
      <PageHeader
        title={call.prospectName || "Unknown prospect"}
        subtitle={`${call.rep.name} · ${fmtDateTime(call.callDate)} · ${call.callType.replaceAll("_", " ")} · ${call.direction} · Recording ${callLabels.recorded ?? "unavailable"}${
          callLabels.conversation && callLabels.conversation !== callLabels.recorded
            ? ` · Transcript ${callLabels.conversation}`
            : ""
        } · via ${callSourceLabel(call.source)}${
          call.meterStatus === "SETTLED" || call.meterStatus === "RESERVED"
            ? ` · ${fmtDuration(call.meteredSec)} of call review${call.meterEstimated ? " (estimated from the transcript)" : ""}`
            : ""
        }`}
        actions={
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <SamplingPill status={call.status === "FAILED" ? "FAILED" : call.samplingStatus} />
            <StatusPill status={call.status} />
            <DeleteCallButton callId={call.id} />
          </div>
        }
      />

      {call.status === "FAILED" && (
        <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-rose-700">Processing failed</p>
            <p className="text-sm text-muted mt-0.5">
              {call.failReason ?? "Scoring stopped without a detailed reason."}
            </p>
          </div>
          <GradeNowButton callId={call.id} label="Retry grading" variant="secondary" />
        </div>
      )}

      {call.audioPath && (
        <Card title="Recording" className="mb-6">
          <audio id="conversation-audio" controls preload="none" src={`/api/calls/${call.id}/audio`} className="w-full" />
        </Card>
      )}

      <ConversationFocus audioId={call.audioPath ? "conversation-audio" : undefined}>
      <div className="grid gap-6 xl:grid-cols-2 items-start">
        <div className="xl:sticky xl:top-8">
          {segments.length > 0 ? (
            <TranscriptView
              segments={segments}
              repName={call.rep.name}
              prospectName={call.prospectName || undefined}
              warnings={callWarnings}
            />
          ) : (
            <Card title="Transcript">
              <EmptyState
                title="No transcript yet"
                hint="A transcript is produced when the call is graded."
              />
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {call.grade ? (
            <>
              <GradeView
                grade={call.grade}
                segments={segments}
                repName={call.rep.name}
                prospectName={call.prospectName || "Prospect"}
                rubricName={rubricFromStoredScores(call.grade.dimensionScoresJson, gradeMethodology).name}
              />
              {manager && (
                <Card title="Manager override">
                  <OverrideForm
                    callId={call.id}
                    initialScore={call.grade.managerOverrideScore}
                    initialComment={call.grade.managerComment}
                  />
                </Card>
              )}
            </>
          ) : (
            <Card title="Grade">
              <div className="text-center py-10 space-y-4">
                <div>
                  <p className="font-medium text-foreground/70">This call has not been graded</p>
                  <p className="text-sm text-muted mt-1">
                    {call.status === "SKIPPED"
                      ? "This call was too short to score."
                      : call.status === "INGESTED"
                        ? "This call arrived, but it was not selected for scoring."
                        : call.status === "FAILED"
                          ? "Scoring failed. Retry it from the banner above."
                          : "Scoring is in progress."}
                  </p>
                </div>
                {canGradeNow && (
                  <div className="flex flex-col items-center gap-1">
                    <GradeNowButton callId={call.id} label="Grade this call now" />
                    <p className="text-xs text-muted">
                      {manager
                        ? "This scores the call now. It does not change which other calls are selected this month."
                        : "This asks for the call to be scored. It does not change which other calls are selected this month."}
                    </p>
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>
      </ConversationFocus>
    </div>
  );
}
