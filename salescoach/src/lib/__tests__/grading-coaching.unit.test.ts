import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanBetterLine, keepCoachingLines } from "../grading";

describe("coaching passages", () => {
  it("keeps a multi-sentence practice passage and drops one on a strong score", () => {
    const passage = [
      "I hear the security review is the gate.",
      "We can send the retention summary and the systems the workspace connects to before anyone books time.",
      "If that checks out, who else needs to be on the demo?",
    ].join("\n\n");
    const [weak, strong] = keepCoachingLines([
      { key: "objection", score: 2, betterLine: `  ${passage}  ` },
      { key: "opening", score: 5, betterLine: "This should not appear." },
    ]);
    assert.equal(weak?.betterLine, passage);
    assert.equal(strong?.betterLine, undefined);
  });

  it("keeps a practice passage on each weak score listed in Work on next", () => {
    const scores = keepCoachingLines([
      { key: "a", score: 3, betterLine: "Passage A is long enough to practice the moment." },
      { key: "b", score: 1, betterLine: "Passage B is long enough to practice the moment." },
      { key: "c", score: 2, betterLine: "Passage C is long enough to practice the moment." },
      { key: "d", score: 3, betterLine: "Passage D is the fourth weak moment and stays off the list." },
      { key: "e", score: 5, betterLine: "This should not appear." },
    ]);
    const kept = scores.filter((score) => score.betterLine).map((score) => score.key);
    assert.deepEqual(kept, ["a", "b", "c"]);
  });

  it("preserves paragraph breaks and stops at a sentence inside the length cap", () => {
    const long = `${"This is a practice sentence. ".repeat(80)}\n\nNext paragraph.`;
    const cleaned = cleanBetterLine(long);
    assert.ok(cleaned);
    assert.ok(cleaned.length <= 1200);
    assert.match(cleaned, /\.$/);
    assert.equal(cleaned.includes("\n\n"), false);
  });
});
