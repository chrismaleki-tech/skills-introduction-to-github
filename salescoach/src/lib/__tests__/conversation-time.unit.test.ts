import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  conversationEndMs,
  durationLabels,
  evidenceFromModel,
  formatConversationTime,
  normalizeMessages,
  parseConversationClock,
  reconcileStoredQuote,
  relativeMs,
  resolveEvidence,
  timelineWarnings,
  turnsFromMessages,
  turnsFromSegments,
} from "../conversation-time";
import { buildGradingPrompt, resolveModelQuotes } from "../grading";
import { EMPTY_COMPANY_PROFILE } from "../types";
import { parseProvidedTranscript } from "../transcription";

const discovery = turnsFromMessages([
  { role: "rep", text: "Thanks for making the time today.", atMs: 63_000 },
  { role: "prospect", text: "We have a hard stop.", atMs: 141_000 },
  { role: "rep", text: "What happens when a forecast slips?", atMs: 535_000 },
  { role: "rep", text: "Do you have any time next week at 2 p.m. on Tuesday or Wednesday?", atMs: 813_000 },
  { role: "prospect", text: "Tuesday works.", atMs: 860_000 },
]);

describe("conversation timestamps", () => {
  it("formats the canonical millisecond clock", () => {
    assert.equal(formatConversationTime(0), "0:00");
    assert.equal(formatConversationTime(1000), "0:01");
    assert.equal(formatConversationTime(63_000), "1:03");
    assert.equal(formatConversationTime(141_000), "2:21");
    assert.equal(formatConversationTime(535_000), "8:55");
    assert.equal(formatConversationTime(813_000), "13:33");
    assert.equal(formatConversationTime(860_000), "14:20");
    assert.equal(formatConversationTime(3_600_000), "1:00:00");
  });

  it("does not format missing, invalid, or negative timestamps", () => {
    assert.equal(formatConversationTime(null), null);
    assert.equal(formatConversationTime(undefined), null);
    assert.equal(formatConversationTime(Number.NaN), null);
    assert.equal(formatConversationTime(-1000), null);
    assert.equal(parseConversationClock("1:03"), 63_000);
    assert.equal(parseConversationClock("1:00:00"), 3_600_000);
    assert.equal(parseConversationClock("nope"), null);
  });

  it("keeps a stable id on every turn, including older records", () => {
    const turns = turnsFromMessages([
      { role: "rep", text: "Hello", atMs: 1000 },
      { id: "turn_keep", role: "prospect", text: "Hi", atMs: 2000 },
    ]);
    assert.equal(turns[0].turnId, "turn_000");
    assert.equal(turns[1].turnId, "turn_keep");
    const again = normalizeMessages([
      { role: "rep", text: "Hello", atMs: 1000 },
      { id: "turn_keep", role: "prospect", text: "Hi", atMs: 2000 },
    ]);
    assert.equal(again[0].id, "turn_000");
  });

  it("replaces duplicate turn ids instead of letting two turns share one", () => {
    const turns = turnsFromMessages([
      { id: "same", role: "rep", text: "One", atMs: 1000 },
      { id: "same", role: "prospect", text: "Two", atMs: 2000 },
    ]);
    assert.equal(turns[0].turnId, "same");
    assert.notEqual(turns[1].turnId, "same");
    const collided = turnsFromMessages([
      { id: "turn_001", role: "rep", text: "Kept", atMs: 1000 },
      { role: "prospect", text: "Needs an id", atMs: 2000 },
    ]);
    assert.equal(collided[0].turnId, "turn_001");
    assert.notEqual(collided[1].turnId, "turn_001");
  });

  it("resolves evidence from the transcript turn and ignores a model timestamp", () => {
    const quotes = resolveModelQuotes(
      discovery.map((turn) => ({
        turnId: turn.turnId,
        speaker: turn.speaker,
        startSec: (turn.startMs ?? 0) / 1000,
        endSec: (turn.startMs ?? 0) / 1000,
        text: turn.text,
      })),
      [{ evidenceTurnId: "turn_003", text: "Do you have any time next week at 2 p.m. on Tuesday or Wednesday?", atSec: 13 }],
    );
    assert.equal(quotes.length, 1);
    assert.equal(quotes[0].atMs, 813_000);
    assert.equal(formatConversationTime(quotes[0].atMs), "13:33");
    assert.equal(quotes[0].speaker, "rep");
    assert.equal(quotes[0].text, "Do you have any time next week at 2 p.m. on Tuesday or Wednesday?");
  });

  it("corrects a historical minute-only timestamp when the quotation matches one turn", () => {
    const corrected = reconcileStoredQuote(discovery, {
      atSec: 1,
      text: "Thanks for making the time today.",
    });
    assert.equal(corrected.atMs, 63_000);
    assert.equal(formatConversationTime(corrected.atMs), "1:03");
    assert.equal(reconcileStoredQuote(discovery, { atSec: 2, text: "We have a hard stop." }).atMs, 141_000);
    assert.equal(reconcileStoredQuote(discovery, { atSec: 8, text: "What happens when a forecast slips?" }).atMs, 535_000);
    assert.equal(
      reconcileStoredQuote(discovery, {
        atSec: 13,
        text: "Do you have any time next week at 2 p.m. on Tuesday or Wednesday?",
      }).atMs,
      813_000,
    );
  });

  it("omits the timestamp when the quotation is missing or repeated", () => {
    const repeated = turnsFromMessages([
      { role: "rep", text: "Does that work?", atMs: 10_000 },
      { role: "rep", text: "Does that work?", atMs: 40_000 },
    ]);
    const ambiguous = reconcileStoredQuote(repeated, { atSec: 9, text: "Does that work?" });
    assert.equal(ambiguous.atMs, null);
    assert.equal(ambiguous.turnId, undefined);
    const missing = resolveEvidence(discovery, { evidenceTurnId: "turn_999", text: "not in this call" });
    assert.equal(missing, null);
    const fabricated = resolveModelQuotes(
      discovery.map((turn) => ({
        turnId: turn.turnId,
        speaker: turn.speaker,
        startSec: 0,
        endSec: 0,
        text: turn.text,
      })),
      [{ atSec: 13, text: "A sentence the rep never said." }],
    );
    assert.deepEqual(fabricated, []);
  });

  it("rejects a turn id that is not in this conversation", () => {
    const otherSession = turnsFromMessages([{ id: "turn_042", role: "rep", text: "Other call", atMs: 5000 }]);
    assert.equal(resolveEvidence(discovery, { evidenceTurnId: "turn_042" }), null);
    assert.equal(resolveEvidence(otherSession, { evidenceTurnId: "turn_003" }), null);
  });

  it("keeps buyer context separate from salesperson evidence", () => {
    const buyer = resolveEvidence(discovery, { evidenceTurnId: discovery[1].turnId });
    assert.equal(buyer?.speaker, "prospect");
    assert.equal(formatConversationTime(buyer?.startMs), "2:21");
  });

  it("supports more than one evidence turn", () => {
    const hits = evidenceFromModel(discovery, { evidenceTurnIds: ["turn_000", "turn_003"] });
    assert.deepEqual(
      hits.map((hit) => hit.startMs),
      [63_000, 813_000],
    );
  });

  it("warns when timestamps are missing, negative, out of order, or past the timeline", () => {
    const turns = turnsFromMessages([
      { role: "rep", text: "Later", atMs: 20_000 },
      { role: "prospect", text: "Earlier", atMs: 5_000 },
      { role: "rep", text: "Broken", atMs: -1 },
      { role: "prospect", text: "Past the end", atMs: 90_000 },
    ]);
    const warnings = timelineWarnings(turns, 60_000);
    assert.ok(warnings.some((warning) => warning.code === "out_of_order"));
    assert.ok(warnings.some((warning) => warning.code === "invalid_timestamp"));
    assert.ok(warnings.some((warning) => warning.code === "exceeds_timeline"));
    assert.equal(formatConversationTime(turns[2].startMs), null);
  });

  it("labels billed time separately when a pause makes it shorter than the transcript", () => {
    const labels = durationLabels({ conversationMs: 676_000, billedSec: 278 });
    assert.equal(labels.conversation, "11:16");
    assert.equal(labels.billed, "4:38");
    assert.equal(labels.differ, true);
  });

  it("keeps the conversation clock tied to session start across a refresh", () => {
    const startedAt = 1_000_000;
    assert.equal(relativeMs(startedAt + 63_000, startedAt), 63_000);
    assert.equal(relativeMs(startedAt + 63_000, startedAt), relativeMs(startedAt + 63_000, startedAt));
  });

  it("reads uploaded and pasted transcripts onto the same timeline", () => {
    const pasted = turnsFromSegments(
      parseProvidedTranscript("REP: Hello there\nPROSPECT: I have two minutes"),
    );
    assert.equal(pasted[0].turnId, "turn_000");
    assert.ok((pasted[1].startMs ?? 0) > (pasted[0].startMs ?? 0));
    const uploaded = turnsFromSegments([
      { speaker: "rep", startSec: 63, endSec: 70, text: "Thanks for making the time today." },
    ]);
    assert.equal(formatConversationTime(uploaded[0].startMs), "1:03");
    assert.equal(conversationEndMs(uploaded), 70_000);
  });

  it("asks the grader for turn ids and does not ask it to calculate timestamps", () => {
    const { system, user } = buildGradingPrompt({
      segments: [
        {
          turnId: "turn_003",
          speaker: "rep",
          startSec: 813,
          endSec: 820,
          text: "Do you have any time next week at 2 p.m. on Tuesday or Wednesday?",
        },
      ],
      dimensions: [{ key: "next", name: "Next step", weight: 1, description: "Propose a time", levels: [] }],
      company: EMPTY_COMPANY_PROFILE,
      subjectType: "ROLEPLAY",
      callType: "discovery",
    });
    assert.match(system, /evidenceTurnId/);
    assert.doesNotMatch(system, /atSec/);
    assert.match(user, /turn_003/);
    assert.match(user, /13:33/);
  });
});
