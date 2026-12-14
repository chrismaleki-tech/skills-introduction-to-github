import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CALL_TYPE_RUBRICS, rubricForCallType } from "../call-type-rubrics";

describe("call type rubrics", () => {
  it("scores a cold call on booking a meeting and not on a discovery interview", () => {
    const rubric = rubricForCallType("cold_call");
    assert.ok(rubric);
    const names = rubric.dimensions.map((dimension) => dimension.name).join(" ");
    const levels = rubric.dimensions.flatMap((dimension) => dimension.levels.map((level) => level.description)).join(" ");
    assert.match(names, /Book the meeting/);
    assert.match(levels, /specific day and time/);
    assert.match(levels, /discovery call/);
    assert.equal(rubric.dimensions.some((dimension) => dimension.key === "discovery"), false);
  });

  it("has a distinct rubric for every practiced call type", () => {
    const types = ["cold_call", "discovery", "demo", "follow_up", "objection_handling", "negotiation", "closing", "renewal"];
    const names = new Set<string>();
    for (const callType of types) {
      const rubric = rubricForCallType(callType);
      assert.ok(rubric, callType);
      assert.ok(rubric.dimensions.length >= 5, callType);
      names.add(rubric.name);
      for (const dimension of rubric.dimensions) {
        assert.equal(dimension.levels.length, 5);
        assert.ok(dimension.weight > 0);
      }
    }
    assert.equal(names.size, types.length);
    assert.equal(CALL_TYPE_RUBRICS.length, types.length);
    assert.equal(rubricForCallType("unknown"), null);
  });
});
