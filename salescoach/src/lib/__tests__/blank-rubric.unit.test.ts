import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankRubricDimensions } from "../blank-rubric";

describe("blank rubric", () => {
  it("starts with three editable skills and a full 1 to 5 scale", () => {
    const dimensions = blankRubricDimensions();
    assert.equal(dimensions.length, 3);
    const keys = new Set(dimensions.map((dimension) => dimension.key));
    assert.equal(keys.size, 3);
    for (const dimension of dimensions) {
      assert.ok(dimension.name.trim());
      assert.ok(dimension.description.trim());
      assert.equal(dimension.companySpecific, true);
      assert.ok(dimension.weight > 0);
      assert.equal(dimension.levels.length, 5);
      dimension.levels.forEach((level, index) => {
        assert.equal(level.score, index + 1);
        assert.ok(level.description.trim());
      });
    }
  });
});
