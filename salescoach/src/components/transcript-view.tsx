"use client";

import type { TranscriptSegment } from "@/lib/types";
import { turnsFromSegments, type TimelineWarning } from "@/lib/conversation-time";
import { Card } from "./ui";
import { TimestampButton, useConversationFocus } from "./conversation-focus";

// Shared transcript renderer for call review and role-play review pages.
export function TranscriptView({
  segments,
  repName,
  prospectName,
  warnings = [],
}: {
  segments: TranscriptSegment[];
  repName: string;
  prospectName?: string;
  warnings?: TimelineWarning[];
}) {
  const turns = turnsFromSegments(segments);
  const focus = useConversationFocus();

  return (
    <Card title="Transcript">
      {warnings.length > 0 && (
        <div className="mb-3 rounded-lg border border-amber-400/40 bg-amber-400/5 p-3 text-xs text-amber-800" role="status">
          {warnings[0].message}
          {warnings.length > 1 ? ` ${warnings.length - 1} more timeline warnings.` : ""}
        </div>
      )}
      <div className="space-y-3 max-h-[36rem] overflow-y-auto pr-1">
        {turns.map((turn) => {
          const speakerLabel = turn.speaker === "rep" ? repName : prospectName || "Prospect";
          const active = focus?.activeTurnId === turn.turnId;
          return (
            <div
              key={turn.turnId}
              id={`turn-${turn.turnId}`}
              tabIndex={-1}
              className={`flex gap-3 scroll-mt-24 ${turn.speaker === "rep" ? "" : "flex-row-reverse"}`}
            >
              <div
                className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm outline-none ${
                  turn.speaker === "rep"
                    ? "bg-brand/10 border border-brand/25"
                    : "bg-surface-2 border border-line"
                } ${active ? "ring-2 ring-brand" : ""}`}
              >
                <div className="flex items-baseline gap-2 mb-0.5">
                  <span className={`text-xs font-medium ${turn.speaker === "rep" ? "text-brand" : "text-muted"}`}>
                    {speakerLabel}
                  </span>
                  <span className="text-[10px] text-muted">
                    <TimestampButton turnId={turn.turnId} startMs={turn.startMs} speakerLabel={speakerLabel} />
                  </span>
                </div>
                {turn.text}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
