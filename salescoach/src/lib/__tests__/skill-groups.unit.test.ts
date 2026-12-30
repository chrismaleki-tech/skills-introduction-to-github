import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { skillGroups } from "../../components/dashboard/insights";

describe("skill groups", () => {
  it("keeps discovery practice separate from the team rubric used on an untyped call", () => {
    const groups = skillGroups(
      [
        {
          subjectType: "ROLEPLAY",
          callType: "discovery",
          personId: "rep-1",
          dimensionScoresJson: JSON.stringify([
            { key: "discovery_next", name: "Dated next step", score: 5, weight: 1.5, rationale: "", quotes: [] },
          ]),
        },
        {
          subjectType: "CALL",
          callType: "unknown",
          personId: "rep-1",
          dimensionScoresJson: JSON.stringify([
            { key: "next_steps", name: "Next-step close", score: 2, weight: 1.5, rationale: "", quotes: [] },
          ]),
        },
      ],
      "Discovery Call Fundamentals",
    );

    assert.equal(groups.length, 2);
    assert.equal(groups[0]?.title, "Calls · Discovery Call Fundamentals");
    assert.deepEqual(groups[0]?.dimensions.map((dimension) => dimension.key), ["next_steps"]);
    assert.equal(groups[1]?.title, "Practice · Discovery");
    assert.deepEqual(groups[1]?.dimensions.map((dimension) => dimension.key), ["discovery_next"]);
  });
});
