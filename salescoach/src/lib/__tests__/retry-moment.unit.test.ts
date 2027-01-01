import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeRetryTranscript, newRepTurnCount, nextMessageAtMs, retryContext, retryContextForGrade } from "../retry-moment";

const messages = [
  { id: "turn_000", role: "prospect" as const, text: "We already have a provider.", atMs: 1000 },
  { id: "turn_001", role: "rep" as const, text: "Our platform is different.", atMs: 4000 },
  { id: "turn_002", role: "prospect" as const, text: "Wednesday at 2 works.", atMs: 8000 },
  { id: "turn_003", role: "rep" as const, text: "I'll send Tuesday.", atMs: 12000 },
];

describe("retry this moment", () => {
  it("keeps the buyer line and drops the rep line being retried", () => {
    const kept = retryContext(messages, {
      quotes: [{ atSec: 12, atMs: 12000, turnId: "turn_003", speaker: "rep", text: "I'll send Tuesday." }],
    });
    assert.deepEqual(
      kept?.map((message) => message.id),
      ["turn_000", "turn_001", "turn_002"],
    );
  });

  it("uses the skill, not the shared offline quote, to place a mock retry", () => {
    const longer = [
      ...messages,
      { id: "turn_004", role: "prospect" as const, text: "Send it to the CFO.", atMs: 16000 },
      { id: "turn_005", role: "rep" as const, text: "I will follow up next week.", atMs: 20000 },
    ];
    const shared = { quotes: [{ atSec: 4, turnId: "turn_001", text: "Our platform is different." }] };
    const discovery = ["discovery_open", "discovery_questions", "discovery_depth", "discovery_listen", "discovery_next"];
    const closing = ["close_past", "close_stall", "close_risk", "close_ask", "close_date"];
    assert.deepEqual(
      retryContextForGrade(longer, { key: "discovery_open", ...shared }, "mock", discovery)?.map((message) => message.id),
      ["turn_000"],
    );
    assert.deepEqual(
      retryContextForGrade(longer, { key: "discovery_questions", ...shared }, "mock", discovery)?.map((message) => message.id),
      ["turn_000", "turn_001", "turn_002"],
    );
    assert.deepEqual(
      retryContextForGrade(longer, { key: "close_ask", ...shared }, "mock", closing)?.map((message) => message.id),
      ["turn_000", "turn_001", "turn_002"],
    );
    assert.deepEqual(
      retryContextForGrade(longer, { key: "discovery_next", ...shared }, "mock", discovery)?.map((message) => message.id),
      ["turn_000", "turn_001", "turn_002", "turn_003", "turn_004"],
    );
  });

  it("starts from the opening when the weak moment is the first rep line", () => {
    const kept = retryContext(messages.slice(0, 2), {
      quotes: [{ atSec: 4, turnId: "turn_001", text: "Our platform is different." }],
    });
    assert.deepEqual(kept?.map((message) => message.id), ["turn_000"]);
  });

  it("counts only the rep turns after the kept conversation", () => {
    assert.equal(newRepTurnCount(messages, 3), 1);
    assert.equal(newRepTurnCount(messages, 4), 0);
  });

  it("places a new turn after the kept conversation time", () => {
    const started = new Date("2027-01-01T00:00:00Z");
    assert.equal(nextMessageAtMs(messages, started, started.getTime() + 500), 12001);
  });

  it("keeps the saved opening when a voice snapshot starts over", () => {
    const kept = messages.slice(0, 3);
    const merged = mergeRetryTranscript(
      kept,
      [...kept, { id: "turn_010", role: "rep", text: "What would a better fit look like?", atMs: 200 }],
      3,
    );
    const keptOnly = mergeRetryTranscript(kept, [{ id: "turn_010", role: "rep", text: "short", atMs: 200 }], 3);
    assert.equal(keptOnly.length, 3);
    assert.equal(merged.length, 4);
    assert.equal(merged[0]?.text, "We already have a provider.");
    assert.ok((merged[3]?.atMs ?? 0) > (merged[2]?.atMs ?? 0));
  });
});
