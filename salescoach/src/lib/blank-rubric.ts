import type { RubricDimension } from "./types";

// Starting point for a team rubric created from scratch. Three skills is the
// minimum a rubric can be saved with. The manager renames them in the editor.

export const BLANK_RUBRIC_NAME = "Untitled scorecard";

export const DEFAULT_LEVEL_DESCRIPTIONS = [
  "1 = No evidence of this on the call; the rep skips it entirely.",
  "2 = Attempted, but execution is weak or inconsistent.",
  "3 = Solid execution with clear room to improve.",
  "4 = Strong execution with only minor gaps.",
  "5 = Exemplary execution; could be used as a training example.",
];

export function blankRubricDimensions(): RubricDimension[] {
  return [1, 2, 3].map((n) => ({
    key: `skill_${n}`,
    name: `Skill ${n}`,
    description: "Describe what this skill looks like on a call.",
    weight: 1,
    companySpecific: true,
    levels: DEFAULT_LEVEL_DESCRIPTIONS.map((description, i) => ({
      score: i + 1,
      description,
    })),
  }));
}
