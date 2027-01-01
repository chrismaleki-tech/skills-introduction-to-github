"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import type { RoleplayMessage } from "@/lib/types";

// Live text role-play. The rep types; the AI prospect replies through
// POST /api/roleplay/[id]/message. Rep messages render optimistically.

export function RoleplayChat({
  sessionId,
  initialMessages,
  personaName,
  repName,
  startedAtIso,
  minRepTurns = 2,
  retry = false,
}: {
  sessionId: string;
  initialMessages: RoleplayMessage[];
  personaName: string;
  repName: string;
  startedAtIso: string;
  minRepTurns?: number;
  retry?: boolean;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState<RoleplayMessage[]>(initialMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [billingUrl, setBillingUrl] = useState<string | null>(null);
  const [cutoff, setCutoff] = useState(false);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  // Initialized to 0 (not Date.now()) so server render and client hydration agree.
  const [elapsedSec, setElapsedSec] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const startedAtMs = new Date(startedAtIso).getTime();

  useEffect(() => {
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [startedAtMs]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  const repTurns = messages.filter((m) => m.role === "rep").length;

  const returnToHistory = useCallback(() => {
    setMessages([]);
    setInput("");
    router.replace("/roleplay");
    router.refresh();
  }, [router]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || sending || ending) return;
    setError(null);
    setInput("");
    setSending(true);
    // Optimistic rep bubble; the server records its own timestamp.
    setMessages((prev) => [...prev, { role: "rep", text, atMs: Date.now() - startedAtMs }]);
    try {
      const res = await fetch(`/api/roleplay/${sessionId}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (res.status === 404) {
        returnToHistory();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        error?: string;
        ended?: string;
        billingUrl?: string;
        remainingSeconds?: number | null;
      };
      if (data.remainingSeconds !== undefined) setRemainingSec(data.remainingSeconds);
      if (res.status === 402) {
        // The server kept the message and ended the session (allowance used
        // up or trial expired). Only grading remains.
        setCutoff(true);
        setBillingUrl(data.billingUrl ?? "/billing");
        setError(data.error ?? "This session has ended because your workspace's AI Role Play minutes are used up.");
        return;
      }
      if (!res.ok || !data.reply) {
        setError(data.error ?? "The prospect did not reply. Try sending another message.");
        return;
      }
      setMessages((prev) => [
        ...prev,
        { role: "prospect", text: data.reply!, atMs: Date.now() - startedAtMs },
      ]);
    } catch {
      setError("Network error — your last message may not have been saved.");
    } finally {
      setSending(false);
    }
  }, [input, sending, ending, sessionId, startedAtMs, returnToHistory]);

  const endSession = useCallback(async () => {
    if (sending || ending) return;
    setError(null);
    setEnding(true);
    try {
      const res = await fetch(`/api/roleplay/${sessionId}/end`, { method: "POST" });
      if (res.status === 404) {
        returnToHistory();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not grade the session. Try again.");
        setEnding(false);
        return;
      }
      // The server component re-renders this route as the graded view.
      router.push(`/roleplay/${sessionId}`);
      router.refresh();
      return; // keep the button disabled while the graded view loads
    } catch {
      setError("Network error while ending the session. Try again.");
    }
    setEnding(false);
  }, [sending, ending, sessionId, router, returnToHistory]);

  return (
    <div className="bg-surface border border-line rounded-xl flex flex-col">
      <div className="flex flex-col items-start justify-between gap-1 border-b border-line px-4 py-3 sm:flex-row sm:items-center sm:gap-3 sm:px-5">
        <div className="text-sm font-medium">
          Live session with <span className="text-brand">{personaName || "the prospect"}</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted tabular-nums sm:gap-4">
          <span>{fmtClock(elapsedSec)} elapsed</span>
          {remainingSec !== null && (
            <span className={remainingSec <= 300 ? "font-semibold text-amber-700" : ""} title="AI Role Play minutes left for your whole workspace">
              {fmtClock(remainingSec)} left
            </span>
          )}
          <span>
            {repTurns} {repTurns === 1 ? "turn" : "turns"}
          </span>
        </div>
      </div>
      {remainingSec !== null && remainingSec <= 300 && !cutoff && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 sm:px-5" role="status">
          About {Math.max(1, Math.ceil(remainingSec / 60))} min of AI Role Play left for your workspace. The session ends automatically when they run out.
        </div>
      )}

      <div ref={scrollRef} className="min-h-64 flex-1 space-y-3 overflow-y-auto p-3 sm:min-h-72 sm:max-h-[28rem] sm:p-5">
        {messages.length === 0 && !sending && (
          <p className="text-sm text-muted text-center py-10">
            No messages yet. Deliver your opener to start the conversation.
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "rep" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[92%] break-words rounded-xl px-3.5 py-2.5 text-sm whitespace-pre-wrap sm:max-w-[80%] ${
                m.role === "rep"
                  ? "bg-brand/10 border border-brand/25"
                  : "bg-surface-2 border border-line"
              }`}
            >
              <div className={`text-xs font-medium mb-0.5 ${m.role === "rep" ? "text-brand" : "text-muted"}`}>
                {m.role === "rep" ? repName : personaName || "Prospect"}
              </div>
              {m.text}
            </div>
          </div>
        ))}
        {sending && (
          <div className="flex justify-start">
            <div className="rounded-xl px-3.5 py-2.5 text-sm bg-surface-2 border border-line text-muted italic">
              {personaName || "Prospect"} is typing...
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="mx-5 mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">
          {error}
          {billingUrl && (
            <a href={billingUrl} className="ml-2 font-medium underline underline-offset-2">
              Upgrade or view plan &amp; usage
            </a>
          )}
        </div>
      )}

      <div className="border-t border-line p-4 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Say something to the prospect... (Enter to send, Shift+Enter for a new line)"
            rows={2}
            maxLength={2000}
            disabled={sending || ending || cutoff}
            className="flex-1 resize-none rounded-lg bg-surface-2 border border-line px-3 py-2.5 text-sm placeholder:text-muted focus:outline-none focus:border-accent disabled:opacity-50"
          />
          <Button className="w-full sm:w-auto" onClick={() => void send()} disabled={sending || ending || cutoff || !input.trim()}>
            Send
          </Button>
        </div>
        <div className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
          <p className="text-xs text-muted">
            {cutoff
              ? repTurns < minRepTurns
                ? retry
                  ? "The session ended before you said the moment again."
                  : "The session ended before it could be scored. Two of your turns are needed."
                : "The session has ended. Get your feedback below."
              : repTurns < minRepTurns
                ? retry
                  ? "Scoring unlocks after you say this moment again."
                  : "Scoring unlocks after two of your turns."
                : "End whenever the conversation reaches a natural close."}
          </p>
          <Button className="w-full sm:w-auto" variant="secondary" onClick={() => void endSession()} disabled={sending || ending || repTurns < minRepTurns}>
            {ending ? "Scoring..." : "End session and get your score"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function fmtClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
