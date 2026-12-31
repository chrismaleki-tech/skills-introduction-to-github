import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { METHODOLOGY_PRESETS } from "../presets";
import { rubricForCallType } from "../call-type-rubrics";
import { resolveScoringRubric, rubricLabel, scoreBreakdown } from "../scoring-rubric";
import { rollupScore } from "../scoring";

const discoveryFundamentals = METHODOLOGY_PRESETS.find((preset) => preset.name === "Discovery Call Fundamentals");

describe("scoring rubric", () => {
  it("scores a discovery role-play on the five discovery skills, not the six-skill team rubric", () => {
    assert.ok(discoveryFundamentals);
    const team = {
      name: discoveryFundamentals.name,
      dimensionsJson: JSON.stringify(discoveryFundamentals.dimensions),
    };
    const rubric = resolveScoringRubric("discovery", team);
    const callRubric = rubricForCallType("discovery");
    assert.ok(rubric);
    assert.ok(callRubric);
    assert.equal(rubric.source, "call_type");
    assert.equal(rubric.name, "Discovery");
    assert.equal(rubric.dimensions.length, 5);
    assert.equal(team.dimensionsJson && discoveryFundamentals.dimensions.length, 6);
    assert.deepEqual(
      rubric.dimensions.map((dimension) => dimension.key),
      callRubric.dimensions.map((dimension) => dimension.key),
    );
  });

  it("uses the team rubric only when the call type is unknown", () => {
    assert.ok(discoveryFundamentals);
    const team = {
      name: discoveryFundamentals.name,
      dimensionsJson: JSON.stringify(discoveryFundamentals.dimensions),
    };
    const rubric = resolveScoringRubric("unknown", team);
    assert.ok(rubric);
    assert.equal(rubric.source, "team");
    assert.equal(rubric.name, "Discovery Call Fundamentals");
    assert.equal(rubric.dimensions.length, 6);
    assert.equal(rubricLabel("unknown", team.name), "Discovery Call Fundamentals");
    assert.equal(rubricLabel("discovery", team.name), "Discovery");
  });

  it("explains the overall score with the same rollup the grader stores", () => {
    const scores = [
      { key: "discovery_open", name: "Open the meeting", score: 5, weight: 1 },
      { key: "discovery_questions", name: "Specific questions", score: 4, weight: 2 },
      { key: "discovery_depth", name: "Impact and who decides", score: 4, weight: 1.5 },
      { key: "discovery_listen", name: "Listening", score: 4, weight: 1.5 },
      { key: "discovery_next", name: "Dated next step", score: 5, weight: 1.5 },
    ];
    const breakdown = scoreBreakdown(scores);
    assert.equal(breakdown.overall, rollupScore(scores));
    assert.equal(breakdown.lines.length, 5);
    assert.equal(breakdown.lines[0]?.points, 100);
    assert.equal(breakdown.lines[1]?.points, 75);
    assert.match(breakdown.explanation, /weighted average/);
  });
});
