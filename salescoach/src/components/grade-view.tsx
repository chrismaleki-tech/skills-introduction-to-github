"use client";

import type { Grade } from "@prisma/client";
import {
  parseDimensionScores,
  parseMechanics,
  parseStringArray,
  WORK_ON_NEXT_COUNT,
  type QuoteRef,
  type TranscriptSegment,
} from "@/lib/types";
import { reconcileStoredQuote, turnsFromSegments } from "@/lib/conversation-time";
import { scoreBreakdown } from "@/lib/scoring-rubric";
import { BandPill, Card, ScoreBadge } from "./ui";
import { formatPacificDateTime } from "@/lib/pacific-time";
import { TimestampButton } from "./conversation-focus";
import { RetryMomentButton } from "./roleplay/retry-moment-button";

// Shared grade scorecard, rendered identically for uploaded calls and
// role-plays so both activity types read on the same 0-100 scale.

export function GradeView({
  grade,
  segments = [],
  repName = "Rep",
  prospectName = "Prospect",
  rubricName,
  retrySessionId,
  retryableSkillKeys = [],
}: {
  grade: Grade;
  segments?: TranscriptSegment[];
  repName?: string;
  prospectName?: string;
  rubricName?: string;
  retrySessionId?: string;
  retryableSkillKeys?: string[];
}) {
  const turns = turnsFromSegments(segments);
  const dims = parseDimensionScores(grade.dimensionScoresJson).map((dimension) => ({
    ...dimension,
    quotes: dimension.quotes.map((quote) => reconcileStoredQuote(turns, quote)),
  }));
  const mech = parseMechanics(grade.mechanicsJson);
  const strengths = parseStringArray(grade.strengthsJson);
  const nextUp = [...dims].filter((d) => d.score <= 3).sort((a, b) => a.score - b.score).slice(0, WORK_ON_NEXT_COUNT);
  const effective = grade.managerOverrideScore ?? grade.overallScore;
  const breakdown = scoreBreakdown(dims);

  const evidenceFor = (line: string): QuoteRef | undefined => {
    const dimension = dims.find((item) => line.startsWith(`${item.name}:`));
    if (!dimension) return undefined;
    const repQuotes = dimension.quotes.filter(
      (quote) => quote.speaker === "rep" && quote.turnId && quote.atMs != null,
    );
    const mentioned = repQuotes.filter((quote) => quote.text && line.includes(quote.text));
    if (mentioned.length === 1) return mentioned[0];
    if (mentioned.length === 0 && repQuotes.length === 1) return repQuotes[0];
    return undefined;
  };

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-center gap-4">
          <ScoreBadge score={effective} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <BandPill score={effective} />
              {grade.managerOverrideScore != null && (
                <span className="text-xs text-amber-700">
                  Manager changed this score (original score {grade.overallScore})
                </span>
              )}
            </div>
            <p className="text-sm text-muted mt-2">{plainSummary(grade.summary)}</p>
          </div>
          <div className="w-full text-left text-xs text-muted sm:w-auto sm:text-right">
            <div>{formatPacificDateTime(grade.createdAt)}</div>
          </div>
        </div>
        {grade.managerComment && (
          <div className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-sm">
            <span className="font-medium text-amber-700">Manager note: </span>
            {grade.managerComment}
          </div>
        )}
      </Card>

      <Card title="How this score was calculated">
        <p className="text-sm text-muted">
          {rubricName ? `Scored on the ${rubricName} scorecard. ` : ""}
          {breakdown.explanation}
        </p>
        <ul className="mt-3 space-y-1.5 text-sm">
          {breakdown.lines.map((line) => (
            <li key={line.key} className="flex items-baseline justify-between gap-3">
              <span>{line.name}</span>
              <span className="tabular-nums text-muted">
                {line.score}/5 · weight {line.weight} · {line.points} points
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm">
          Overall score {breakdown.overall}
          {grade.managerOverrideScore != null ? ` · manager changed this score to ${grade.managerOverrideScore}` : ""}
        </p>
      </Card>

      <Card title="Skill scores">
        <div className="space-y-4">
          {dims.map((d) => (
            <div key={d.key} className="border-b border-line last:border-0 pb-4 last:pb-0">
              <div className="flex items-center justify-between gap-3">
                <div className="font-medium text-sm">{d.name}</div>
                <div className="flex items-center gap-2 shrink-0">
                  <DimensionDots score={d.score} />
                  <span className="text-sm tabular-nums text-muted">{d.score}/5</span>
                </div>
              </div>
              <p className="text-sm text-muted mt-1">{d.rationale}</p>
              {d.quotes.length > 0 && (
                <div className="mt-2 space-y-1">
                  {d.quotes.map((q, i) => (
                    <EvidenceQuote
                      key={`${d.key}-${i}`}
                      quote={q}
                      repName={repName}
                      prospectName={prospectName}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      <Card title="Strengths">
        <ul className="space-y-2 text-sm">
          {strengths.length === 0 && <li className="text-muted">None identified at 4+ this time.</li>}
          {strengths.map((s, i) => {
            const evidence = evidenceFor(s);
            return (
              <li key={i} className="flex gap-2">
                <span className="text-emerald-700 shrink-0">+</span>
                <span>
                  {evidence?.turnId && (
                    <span className="mr-1.5">
                      <TimestampButton
                        turnId={evidence.turnId}
                        startMs={evidence.atMs ?? null}
                        speakerLabel={evidence.speaker === "prospect" ? prospectName : repName}
                      />
                    </span>
                  )}
                  {s}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card title="Work on next">
        <ul className="space-y-5 text-sm">
          {nextUp.length === 0 && <li className="text-muted">Nothing scored 3 or below.</li>}
          {nextUp.map((d) => {
            const said = d.quotes.find((q) => q.text.trim());
            return (
              <li key={d.key}>
                <div className="font-medium">{d.name}</div>
                <p className="mt-1 text-muted">{d.rationale}</p>
                {said && (
                  <p className="mt-2">
                    {said.turnId && said.atMs != null && (
                      <span className="mr-1.5">
                        <TimestampButton
                          turnId={said.turnId}
                          startMs={said.atMs}
                          speakerLabel={said.speaker === "prospect" ? prospectName : repName}
                        />
                      </span>
                    )}
                    {said.speaker === "prospect" ? "Buyer said" : "You said"}: “{said.text.trim()}”
                  </p>
                )}
                {d.betterLine?.trim() && (
                  <div className="mt-3 rounded-lg border border-line bg-surface-2/60 p-3">
                    <div className="font-medium">What you can say next time</div>
                    <p className="mt-1 whitespace-pre-line">{d.betterLine.trim()}</p>
                  </div>
                )}
                {retrySessionId && retryableSkillKeys.includes(d.key) && (
                  <RetryMomentButton sessionId={retrySessionId} skillKey={d.key} />
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card title="Call habits (not part of the score)">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-center">
          <Mech label="Talk ratio" value={`${Math.round(mech.talkRatio * 100)}%`} warn={mech.talkRatio > 0.65} />
          <Mech label="Questions" value={String(mech.questionCount)} warn={mech.questionCount < 3} />
          <Mech label="Longest monologue" value={`${mech.longestMonologueSec}s`} warn={mech.longestMonologueSec > 90} />
          <Mech label="Filler words" value={String(mech.fillerWords)} warn={mech.fillerWords > 8} />
          <Mech label="Interruptions" value={String(mech.interruptions)} warn={mech.interruptions > 2} />
        </div>
      </Card>
    </div>
  );
}

function plainSummary(summary: string): string {
  return summary
    .replace(/^Call graded across (\d+) dimensions\./, "This call was scored on $1 skills.")
    .replace(/^Role-play graded across (\d+) dimensions\./, "This practice call was scored on $1 skills.");
}

function EvidenceQuote({
  quote,
  repName,
  prospectName,
}: {
  quote: QuoteRef;
  repName: string;
  prospectName: string;
}) {
  const speakerLabel = quote.speaker === "prospect" ? prospectName : quote.speaker === "rep" ? repName : undefined;
  return (
    <blockquote className="text-xs text-foreground/70 border-l-2 border-brand/50 pl-2 italic">
      {quote.turnId && quote.atMs != null && (
        <span className="text-muted not-italic mr-1.5">
          <TimestampButton turnId={quote.turnId} startMs={quote.atMs} speakerLabel={speakerLabel} />
        </span>
      )}
      {speakerLabel && <span className="not-italic text-muted mr-1.5">{speakerLabel}:</span>}
      &ldquo;{quote.text}&rdquo;
    </blockquote>
  );
}

function DimensionDots({ score }: { score: number }) {
  return (
    <div className="flex gap-1">
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`h-2 w-2 rounded-full ${i <= score ? "bg-brand" : "bg-line"}`}
        />
      ))}
    </div>
  );
}

function Mech({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <div className={`text-xl font-semibold tabular-nums ${warn ? "text-amber-700" : ""}`}>{value}</div>
      <div className="text-xs text-muted mt-0.5">{label}</div>
    </div>
  );
}
