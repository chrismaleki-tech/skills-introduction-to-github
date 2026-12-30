import { rubricForCallType } from "./call-type-rubrics";
import { rollupScore } from "./scoring";
import { parseDimensions, type DimensionScore, type RubricDimension } from "./types";

// One rule for every graded conversation:
// a known call type uses that call's built-in rubric.
// An unknown call type uses the team's active rubric.

export const SCORING_RULE =
  "A role-play or uploaded call with a known call type is scored on that call's rubric. An uploaded call with no call type is scored on the team's active rubric.";

export interface ScoringRubric {
  name: string;
  source: "call_type" | "team";
  callType: string | null;
  dimensions: RubricDimension[];
}

export function resolveScoringRubric(
  callType: string | null | undefined,
  methodology: { name: string; dimensionsJson: string } | null,
): ScoringRubric | null {
  const builtIn = callType ? rubricForCallType(callType) : null;
  if (builtIn) {
    return {
      name: builtIn.name,
      source: "call_type",
      callType: builtIn.callType,
      dimensions: builtIn.dimensions,
    };
  }
  if (!methodology) return null;
  return {
    name: methodology.name,
    source: "team",
    callType: callType || null,
    dimensions: parseDimensions(methodology.dimensionsJson),
  };
}

export function rubricLabel(
  callType: string | null | undefined,
  teamRubricName: string | null | undefined,
): string {
  const builtIn = callType ? rubricForCallType(callType) : null;
  if (builtIn) return builtIn.name;
  return teamRubricName?.trim() || "Team rubric";
}

export interface ScoreLine {
  key: string;
  name: string;
  score: number;
  weight: number;
  points: number;
}

export interface ScoreBreakdown {
  lines: ScoreLine[];
  overall: number;
  explanation: string;
}

// Mirrors rollupScore: a skill score of 1 contributes 0, a 5 contributes 100,
// and the overall score is the weighted average of those contributions.
export function scoreBreakdown(scores: Pick<DimensionScore, "key" | "name" | "score" | "weight">[]): ScoreBreakdown {
  const lines = scores.map((score) => {
    const clamped = Math.max(1, Math.min(5, score.score));
    return {
      key: score.key,
      name: score.name,
      score: clamped,
      weight: score.weight,
      points: Math.round(((clamped - 1) / 4) * 100),
    };
  });
  return {
    lines,
    overall: rollupScore(scores),
    explanation:
      "Each skill is scored from 1 to 5. A 1 counts as 0 and a 5 counts as 100. The overall score is the weighted average of those skill scores.",
  };
}
