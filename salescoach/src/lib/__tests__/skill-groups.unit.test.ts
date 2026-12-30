import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { skillGroups } from "../../components/dashboard/insights";
import { rubricFromStoredScores } from "../scoring-rubric";

const discoveryScores = JSON.stringify([
  { key: "discovery_next", name: "Dated next step", score: 5, weight: 1.5, rationale: "", quotes: [] },
]);
const teamScores = JSON.stringify([
  { key: "next_steps", name: "Next-step close", score: 2, weight: 1.5, rationale: "", quotes: [] },
]);

describe("skill groups", () => {
  it("keeps discovery practice separate from the team rubric used on an untyped call", () => {
    const groups = skillGroups([
      {
        subjectType: "ROLEPLAY",
        personId: "rep-1",
        methodologyId: "team-1",
        methodologyName: "Discovery Call Fundamentals",
        dimensionScoresJson: discoveryScores,
      },
      {
        subjectType: "CALL",
        personId: "rep-1",
        methodologyId: "team-1",
        methodologyName: "Discovery Call Fundamentals",
        dimensionScoresJson: teamScores,
      },
    ]);

    assert.equal(groups.length, 2);
    assert.equal(groups[0]?.title, "Calls · Discovery Call Fundamentals");
    assert.deepEqual(groups[0]?.dimensions.map((dimension) => dimension.key), ["next_steps"]);
    assert.equal(groups[1]?.title, "Practice · Discovery");
    assert.deepEqual(groups[1]?.dimensions.map((dimension) => dimension.key), ["discovery_next"]);
  });

  it("keeps a stored discovery score on the discovery rubric after the scenario call type changes", () => {
    const rubric = rubricFromStoredScores(discoveryScores, { id: "team-1", name: "Discovery Call Fundamentals" });
    assert.equal(rubric.name, "Discovery");
    assert.equal(rubric.id, "call_type:discovery");
  });

  it("keeps an untyped call on the rubric that scored it after the active rubric changes", () => {
    const groups = skillGroups([
      {
        subjectType: "CALL",
        personId: "rep-1",
        methodologyId: "old-rubric",
        methodologyName: "Discovery Call Fundamentals",
        dimensionScoresJson: teamScores,
      },
      {
        subjectType: "CALL",
        personId: "rep-1",
        methodologyId: "new-rubric",
        methodologyName: "MEDDIC",
        dimensionScoresJson: JSON.stringify([
          { key: "metrics", name: "Metrics", score: 4, weight: 1, rationale: "", quotes: [] },
        ]),
      },
    ]);

    assert.deepEqual(
      groups.map((group) => group.title).sort(),
      ["Calls · Discovery Call Fundamentals", "Calls · MEDDIC"],
    );
  });

  it("does not merge a team rubric named Discovery with the built-in discovery rubric", () => {
    const groups = skillGroups([
      {
        subjectType: "CALL",
        personId: "rep-1",
        methodologyId: "typed",
        methodologyName: "Discovery Call Fundamentals",
        dimensionScoresJson: discoveryScores,
      },
      {
        subjectType: "CALL",
        personId: "rep-1",
        methodologyId: "custom-discovery",
        methodologyName: "Discovery",
        dimensionScoresJson: teamScores,
      },
    ]);

    assert.equal(groups.length, 2);
    assert.notEqual(groups[0]?.id, groups[1]?.id);
  });
});
