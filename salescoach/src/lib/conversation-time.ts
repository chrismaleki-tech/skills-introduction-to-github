import type { QuoteRef, RoleplayMessage, TranscriptSegment } from "./types";

// Canonical relative conversation time is integer milliseconds from the start
// of the conversation timeline. Absolute database timestamps (startedAt,
// endedAt, meteredAt) stay separate and are never used as transcript offsets.
// Stored role-play turns keep atMs. Stored call segments keep startSec for
// backward compatibility; every read converts those seconds to milliseconds
// through secondsToMs before formatting or comparison.

export type Speaker = "rep" | "prospect";

export interface TimelineTurn {
  turnId: string;
  speaker: Speaker;
  startMs: number | null;
  endMs: number | null;
  text: string;
}

export interface ResolvedEvidence {
  turnId: string;
  speaker: Speaker;
  startMs: number;
  text: string;
}

export interface TimelineWarning {
  code: "missing_timestamp" | "invalid_timestamp" | "out_of_order" | "exceeds_timeline" | "duplicate_turn_id";
  turnId: string;
  message: string;
}

const TURN_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function secondsToMs(sec: number): number | null {
  if (typeof sec !== "number" || !Number.isFinite(sec)) return null;
  return Math.round(sec * 1000);
}

export function msToSeconds(ms: number): number {
  return ms / 1000;
}

export function isValidRelativeMs(ms: unknown): ms is number {
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0;
}

/** M:SS under one hour, H:MM:SS at one hour and beyond. Null when the value cannot be shown. */
export function formatConversationTime(ms: number | null | undefined): string | null {
  if (!isValidRelativeMs(ms)) return null;
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Parse M:SS or H:MM:SS into milliseconds. Returns null when the text is not a clock. */
export function parseConversationClock(value: string): number | null {
  const text = value.trim();
  const parts = text.split(":");
  if (parts.length !== 2 && parts.length !== 3) return null;
  if (parts.some((part) => !/^\d+$/.test(part))) return null;
  const nums = parts.map((part) => Number(part));
  if (parts.length === 2) {
    const [minutes, seconds] = nums;
    if (seconds > 59) return null;
    return (minutes * 60 + seconds) * 1000;
  }
  const [hours, minutes, seconds] = nums;
  if (minutes > 59 || seconds > 59) return null;
  return (hours * 3600 + minutes * 60 + seconds) * 1000;
}

export function positionalTurnId(index: number): string {
  return `turn_${String(index).padStart(3, "0")}`;
}

/** Pick an id that is not already used in this conversation. */
export function allocateTurnId(seen: Set<string>, preferred: string | null, index: number): string {
  if (preferred && !seen.has(preferred)) return preferred;
  let cursor = index;
  let id = positionalTurnId(cursor);
  while (seen.has(id)) {
    cursor += 1;
    id = positionalTurnId(cursor);
  }
  return id;
}

export function nextTurnId(messages: { id?: string }[]): string {
  const seen = new Set(messages.map((message) => message.id).filter((id): id is string => Boolean(id)));
  return allocateTurnId(seen, null, messages.length);
}

export function cleanTurnId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return TURN_ID.test(id) ? id : null;
}

export function normalizeMessages(messages: RoleplayMessage[]): RoleplayMessage[] {
  const seen = new Set<string>();
  return messages.map((message, index) => {
    const id = allocateTurnId(seen, cleanTurnId(message.id), index);
    seen.add(id);
    const atMs = typeof message.atMs === "number" && Number.isFinite(message.atMs) ? Math.round(message.atMs) : Number.NaN;
    return {
      id,
      role: message.role === "prospect" ? "prospect" : "rep",
      text: message.text,
      atMs,
    };
  });
}

export function turnsFromMessages(messages: RoleplayMessage[]): TimelineTurn[] {
  return normalizeMessages(messages).map((message) => ({
    turnId: message.id ?? positionalTurnId(0),
    speaker: message.role,
    startMs: Number.isFinite(message.atMs) ? message.atMs : null,
    endMs: Number.isFinite(message.atMs) ? message.atMs : null,
    text: message.text,
  }));
}

export function turnsFromSegments(segments: TranscriptSegment[]): TimelineTurn[] {
  const seen = new Set<string>();
  return segments.map((segment, index) => {
    const turnId = allocateTurnId(seen, cleanTurnId(segment.turnId), index);
    seen.add(turnId);
    const startMs = secondsToMs(segment.startSec);
    const endMs = secondsToMs(segment.endSec);
    return {
      turnId,
      speaker: segment.speaker === "prospect" ? "prospect" : "rep",
      startMs: startMs != null && Number.isFinite(startMs) ? startMs : null,
      endMs: endMs != null && Number.isFinite(endMs) ? endMs : null,
      text: segment.text,
    };
  });
}

export function segmentsFromTurns(turns: TimelineTurn[]): TranscriptSegment[] {
  return turns.map((turn) => ({
    turnId: turn.turnId,
    speaker: turn.speaker,
    startSec: turn.startMs == null ? Number.NaN : msToSeconds(turn.startMs),
    endSec: turn.endMs == null ? Number.NaN : msToSeconds(turn.endMs),
    text: turn.text,
  }));
}

export function conversationEndMs(turns: TimelineTurn[]): number | null {
  let end: number | null = null;
  for (const turn of turns) {
    const point = turn.endMs ?? turn.startMs;
    if (!isValidRelativeMs(point)) continue;
    end = end == null ? point : Math.max(end, point);
  }
  return end;
}

export function timelineWarnings(turns: TimelineTurn[], timelineMs: number | null): TimelineWarning[] {
  const warnings: TimelineWarning[] = [];
  const seen = new Set<string>();
  let previous: number | null = null;
  for (const turn of turns) {
    if (seen.has(turn.turnId)) {
      warnings.push({
        code: "duplicate_turn_id",
        turnId: turn.turnId,
        message: "Two transcript turns share an identifier.",
      });
    }
    seen.add(turn.turnId);
    if (turn.startMs == null || turn.startMs < 0) {
      warnings.push({
        code: turn.startMs == null ? "missing_timestamp" : "invalid_timestamp",
        turnId: turn.turnId,
        message: "A transcript turn has no reliable timestamp.",
      });
      continue;
    }
    if (previous != null && turn.startMs < previous) {
      warnings.push({
        code: "out_of_order",
        turnId: turn.turnId,
        message: "A transcript turn is earlier than the turn before it.",
      });
    }
    previous = turn.startMs;
    if (timelineMs != null && turn.startMs > timelineMs) {
      warnings.push({
        code: "exceeds_timeline",
        turnId: turn.turnId,
        message: "A transcript timestamp is later than the conversation timeline.",
      });
    }
  }
  return warnings;
}

function normalizeQuote(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function matchingTurns(turns: TimelineTurn[], quote: string): TimelineTurn[] {
  const needle = normalizeQuote(quote);
  if (!needle) return [];
  return turns.filter((turn) => normalizeQuote(turn.text).includes(needle));
}

function quotationFromTurn(turn: TimelineTurn, requested: string | undefined): string {
  const excerpt = requested?.trim() ?? "";
  if (excerpt && normalizeQuote(turn.text).includes(normalizeQuote(excerpt))) return excerpt;
  return turn.text;
}

/**
 * Resolve model or stored evidence against this conversation only.
 * A turn id from another session is absent from `turns` and is rejected.
 * Ambiguous text matches return null so the UI can omit the timestamp.
 */
export function resolveEvidence(
  turns: TimelineTurn[],
  ref: { evidenceTurnId?: unknown; turnId?: unknown; text?: unknown },
): ResolvedEvidence | null {
  const requestedId = cleanTurnId(ref.evidenceTurnId) ?? cleanTurnId(ref.turnId);
  const text = typeof ref.text === "string" ? ref.text : "";
  if (requestedId) {
    const turn = turns.find((item) => item.turnId === requestedId);
    const startMs = turn?.startMs;
    if (!turn || !isValidRelativeMs(startMs)) return null;
    return {
      turnId: turn.turnId,
      speaker: turn.speaker,
      startMs,
      text: quotationFromTurn(turn, text),
    };
  }
  const matches = matchingTurns(turns, text);
  const turn = matches.length === 1 ? matches[0] : null;
  const startMs = turn?.startMs;
  if (!turn || !isValidRelativeMs(startMs)) return null;
  return {
    turnId: turn.turnId,
    speaker: turn.speaker,
    startMs,
    text: quotationFromTurn(turn, text),
  };
}

export function evidenceFromModel(
  turns: TimelineTurn[],
  raw: { evidenceTurnId?: unknown; evidenceTurnIds?: unknown; turnId?: unknown; text?: unknown; quotes?: unknown },
): ResolvedEvidence[] {
  const ids: unknown[] = [];
  if (Array.isArray(raw.evidenceTurnIds)) ids.push(...raw.evidenceTurnIds);
  if (raw.evidenceTurnId !== undefined) ids.push(raw.evidenceTurnId);
  if (raw.turnId !== undefined) ids.push(raw.turnId);
  const resolved: ResolvedEvidence[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const hit = resolveEvidence(turns, { evidenceTurnId: id, text: raw.text });
    if (!hit || seen.has(hit.turnId)) continue;
    seen.add(hit.turnId);
    resolved.push(hit);
  }
  if (resolved.length) return resolved.slice(0, 3);
  const legacy = resolveEvidence(turns, { text: raw.text });
  return legacy ? [legacy] : [];
}

export function quoteFromEvidence(evidence: ResolvedEvidence): QuoteRef {
  return {
    atSec: msToSeconds(evidence.startMs),
    atMs: evidence.startMs,
    turnId: evidence.turnId,
    speaker: evidence.speaker,
    text: evidence.text,
  };
}

/** Display-time correction for grades stored before evidence ids existed. */
export function reconcileStoredQuote(turns: TimelineTurn[], quote: QuoteRef): QuoteRef {
  const resolved = resolveEvidence(turns, { turnId: quote.turnId, text: quote.text });
  if (!resolved) {
    return { ...quote, atSec: null, atMs: null, turnId: undefined };
  }
  return quoteFromEvidence({
    ...resolved,
    text: quotationFromTurn(
      turns.find((turn) => turn.turnId === resolved.turnId) ?? {
        turnId: resolved.turnId,
        speaker: resolved.speaker,
        startMs: resolved.startMs,
        endMs: resolved.startMs,
        text: resolved.text,
      },
      quote.text,
    ),
  });
}

export function durationLabels(input: {
  conversationMs: number | null;
  billedSec: number;
  recordedSec?: number | null;
}): { conversation: string | null; billed: string; recorded: string | null; differ: boolean } {
  const conversation = input.conversationMs == null ? null : formatConversationTime(input.conversationMs);
  const billedClock = formatConversationTime(Math.max(0, Math.round(input.billedSec)) * 1000);
  const recorded =
    input.recordedSec == null ? null : formatConversationTime(Math.max(0, Math.round(input.recordedSec)) * 1000);
  const conversationSec = input.conversationMs == null ? null : Math.floor(input.conversationMs / 1000);
  const differ = conversationSec != null && conversationSec !== Math.round(input.billedSec);
  return { conversation, billed: billedClock ?? "0:00", recorded, differ };
}

export function relativeMs(nowMs: number, startedAtMs: number): number {
  if (!Number.isFinite(nowMs) || !Number.isFinite(startedAtMs)) return 0;
  return Math.max(0, Math.round(nowMs - startedAtMs));
}
