import { normalizeMessages } from "./conversation-time";
import type { DimensionScore, RoleplayMessage } from "./types";

// Keep the conversation up to the weak moment, and drop the rep's line so they
// can say it again. The kept turns stay in order, with their original times.
export function retryContext(
  messages: RoleplayMessage[],
  dimension: Pick<DimensionScore, "quotes">,
): RoleplayMessage[] | null {
  const turns = normalizeMessages(messages);
  const quote =
    dimension.quotes.find((item) => item.turnId) ??
    dimension.quotes.find((item) => item.text.trim());
  if (!quote) return null;

  let index = quote.turnId ? turns.findIndex((turn) => turn.id === quote.turnId) : -1;
  if (index < 0 && quote.text.trim()) {
    const needle = quote.text.trim();
    index = turns.findIndex((turn) => turn.text.trim() === needle);
  }
  if (index < 0) return null;

  return contextBefore(turns, index);
}

// Offline scores cite the same opening line for every skill, so a mock retry
// picks the moment from the skill instead of that shared quote.
export function retryContextForGrade(
  messages: RoleplayMessage[],
  dimension: Pick<DimensionScore, "key" | "quotes">,
  gradedBy: string,
  skillKeys: string[] = [],
): RoleplayMessage[] | null {
  if (gradedBy !== "mock") return retryContext(messages, dimension);
  const turns = normalizeMessages(messages);
  const repIndexes = turns.flatMap((turn, index) => (turn.role === "rep" ? [index] : []));
  if (repIndexes.length === 0) return null;
  const keys = skillKeys.length > 0 ? skillKeys : [dimension.key];
  const skillIndex = Math.max(0, keys.indexOf(dimension.key));
  let slot = 0;
  if (keys.length > 1 && skillIndex === keys.length - 1) slot = repIndexes.length - 1;
  else if (skillIndex > 0) slot = repIndexes.length === 1 ? 0 : Math.max(1, Math.floor((repIndexes.length - 1) / 2));
  const index = repIndexes[slot];
  if (index == null) return null;
  return contextBefore(turns, index);
}

function contextBefore(turns: RoleplayMessage[], index: number): RoleplayMessage[] {
  let end = turns[index]?.role === "rep" ? index : index + 1;
  while (end > 0 && turns[end - 1]?.role !== "prospect") end -= 1;
  return turns.slice(0, end);
}

export function newRepTurnCount(messages: RoleplayMessage[], contextCount: number): number {
  return normalizeMessages(messages)
    .slice(Math.max(0, contextCount))
    .filter((message) => message.role === "rep" && message.text.trim()).length;
}

export function nextMessageAtMs(messages: RoleplayMessage[], startedAt: Date, now = Date.now()): number {
  const elapsed = Math.max(0, now - startedAt.getTime());
  const last = messages.reduce((max, message) => {
    const at = typeof message.atMs === "number" && Number.isFinite(message.atMs) ? message.atMs : 0;
    return Math.max(max, at);
  }, 0);
  return Math.max(elapsed, last + 1);
}

export function repairRetryTimeline(messages: RoleplayMessage[], contextCount: number): RoleplayMessage[] {
  if (contextCount <= 0) return messages;
  const turns = normalizeMessages(messages);
  let cursor = turns.slice(0, contextCount).reduce((max, message) => Math.max(max, message.atMs || 0), 0);
  return turns.map((message, index) => {
    if (index < contextCount) return message;
    if (message.atMs > cursor) {
      cursor = message.atMs;
      return message;
    }
    cursor += 1;
    return { ...message, atMs: cursor };
  });
}

export function mergeRetryTranscript(
  existing: RoleplayMessage[],
  incoming: RoleplayMessage[],
  contextCount: number,
): RoleplayMessage[] {
  if (contextCount <= 0) return incoming.length >= existing.length ? incoming : existing;
  const kept = normalizeMessages(existing).slice(0, contextCount);
  const incomingRest = incoming.length >= contextCount ? incoming.slice(contextCount) : [];
  const existingRest = existing.slice(contextCount);
  const rest = incomingRest.length >= existingRest.length ? incomingRest : existingRest;
  return repairRetryTimeline([...kept, ...rest], contextCount);
}

export function countsTowardOverall(roleplay: { retryOfId?: string | null } | null | undefined): boolean {
  return !roleplay?.retryOfId;
}
