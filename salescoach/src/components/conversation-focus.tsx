"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { formatConversationTime } from "@/lib/conversation-time";

interface FocusState {
  activeTurnId: string | null;
  focusTurn: (turnId: string, startMs: number | null) => void;
}

const FocusContext = createContext<FocusState | null>(null);

export function ConversationFocus({
  children,
  audioId,
}: {
  children: ReactNode;
  audioId?: string;
}) {
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);

  const focusTurn = useCallback(
    (turnId: string, startMs: number | null) => {
      setActiveTurnId(turnId);
      const node = document.getElementById(`turn-${turnId}`);
      node?.scrollIntoView({ behavior: "smooth", block: "center" });
      node?.focus({ preventScroll: true });
      if (audioId && startMs != null) {
        const audio = document.getElementById(audioId);
        if (audio instanceof HTMLAudioElement) {
          audio.currentTime = startMs / 1000;
        }
      }
      window.setTimeout(() => {
        setActiveTurnId((current) => (current === turnId ? null : current));
      }, 2400);
    },
    [audioId],
  );

  const value = useMemo(() => ({ activeTurnId, focusTurn }), [activeTurnId, focusTurn]);
  return <FocusContext.Provider value={value}>{children}</FocusContext.Provider>;
}

export function useConversationFocus(): FocusState | null {
  return useContext(FocusContext);
}

export function TimestampButton({
  turnId,
  startMs,
  speakerLabel,
}: {
  turnId: string;
  startMs: number | null;
  speakerLabel?: string;
}) {
  const focus = useConversationFocus();
  const label = formatConversationTime(startMs);
  if (!label || !turnId) return null;
  const spoken = speakerLabel ? `${label}, ${speakerLabel}` : label;
  if (!focus) {
    return <span className="tabular-nums">{label}</span>;
  }
  return (
    <button
      type="button"
      className="tabular-nums text-brand underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
      aria-label={`Go to ${spoken}`}
      onClick={() => focus.focusTurn(turnId, startMs)}
    >
      {label}
    </button>
  );
}
