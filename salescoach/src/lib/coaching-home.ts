import { rubricForCallType } from "./call-type-rubrics";
import { callTypeLabel } from "./scenario-options";
import { rubricFromStoredScores } from "./scoring-rubric";
import { parseDimensionScores, parseDimensions } from "./types";

// The signed-in home screen answers three questions from stored skill scores:
// which skill improved, which skill needs practice, and which practice to start.
// Scores stay inside the rubric that produced them. A Discovery skill is never
// compared with a similarly named skill on the team's rubric.

const DAY_MS = 86_400_000;
const RECENT_DAYS = 14;
const COMPARE_DAYS = 28;
const WEAK_DAYS = 30;
const MOVE_THRESHOLD = 0.25;

export interface CoachingGrade {
  subjectType: string;
  dimensionScoresJson: string;
  methodologyId?: string | null;
  methodologyName?: string | null;
  activityAt: Date;
}

export interface SkillMove {
  key: string;
  name: string;
  rubricId: string;
  rubricName: string;
  from: number;
  to: number;
  delta: number;
}

export interface WeakSkill {
  key: string;
  name: string;
  rubricId: string;
  rubricName: string;
  score: number;
  samples: number;
}

export type PracticePlan =
  | { kind: "first"; title: string; detail: string; href: string; callType: null }
  | { kind: "roleplay"; title: string; detail: string; href: string; callType: string }
  | { kind: "upload"; title: string; detail: string; href: string; callType: null };

export interface CoachingPlan {
  moved: SkillMove | null;
  weak: WeakSkill | null;
  practice: PracticePlan;
  gradeCount: number;
}

interface SkillPoint {
  key: string;
  name: string;
  rubricId: string;
  rubricName: string;
  score: number;
  at: number;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function avg(nums: number[]): number {
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}

function pointsFrom(grades: CoachingGrade[]): SkillPoint[] {
  const points: SkillPoint[] = [];
  for (const grade of grades) {
    const rubric = rubricFromStoredScores(grade.dimensionScoresJson, {
      id: grade.methodologyId,
      name: grade.methodologyName,
    });
    const at = grade.activityAt.getTime();
    for (const score of parseDimensionScores(grade.dimensionScoresJson)) {
      if (!score.key) continue;
      points.push({
        key: score.key,
        name: score.name,
        rubricId: rubric.id,
        rubricName: rubric.name,
        score: score.score,
        at,
      });
    }
  }
  return points;
}

function groupPoints(points: SkillPoint[]): Map<string, SkillPoint[]> {
  const groups = new Map<string, SkillPoint[]>();
  for (const point of points) {
    const id = `${point.rubricId}:${point.key}`;
    const list = groups.get(id) ?? [];
    list.push(point);
    groups.set(id, list);
  }
  for (const list of groups.values()) list.sort((a, b) => a.at - b.at);
  return groups;
}

function windowMove(groups: Map<string, SkillPoint[]>, now: number): SkillMove | null {
  const recentStart = now - RECENT_DAYS * DAY_MS;
  const priorStart = now - COMPARE_DAYS * DAY_MS;
  let best: { move: SkillMove; delta: number } | null = null;
  for (const list of groups.values()) {
    const recent = list.filter((point) => point.at >= recentStart).map((point) => point.score);
    const prior = list.filter((point) => point.at >= priorStart && point.at < recentStart).map((point) => point.score);
    if (recent.length === 0 || prior.length === 0) continue;
    const from = avg(prior);
    const to = avg(recent);
    const delta = to - from;
    if (delta < MOVE_THRESHOLD) continue;
    const sample = list[0];
    if (!best || delta > best.delta) {
      best = {
        delta,
        move: {
          key: sample.key,
          name: sample.name,
          rubricId: sample.rubricId,
          rubricName: sample.rubricName,
          from: round1(from),
          to: round1(to),
          delta: round1(delta),
        },
      };
    }
  }
  return best?.move ?? null;
}

function latestMove(groups: Map<string, SkillPoint[]>): SkillMove | null {
  let best: { move: SkillMove; delta: number } | null = null;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const latest = list[list.length - 1];
    const earlier = list.slice(0, -1).map((point) => point.score);
    const from = avg(earlier);
    const delta = latest.score - from;
    if (delta < MOVE_THRESHOLD) continue;
    if (!best || delta > best.delta) {
      best = {
        delta,
        move: {
          key: latest.key,
          name: latest.name,
          rubricId: latest.rubricId,
          rubricName: latest.rubricName,
          from: round1(from),
          to: round1(latest.score),
          delta: round1(delta),
        },
      };
    }
  }
  return best?.move ?? null;
}

function weakest(groups: Map<string, SkillPoint[]>, now: number): WeakSkill | null {
  const since = now - WEAK_DAYS * DAY_MS;
  let pool = [...groups.values()].map((list) => list.filter((point) => point.at >= since)).filter((list) => list.length > 0);
  if (pool.length === 0) pool = [...groups.values()];

  let best: { skill: WeakSkill; rawScore: number; at: number } | null = null;
  for (const list of pool) {
    const rawScore = avg(list.map((point) => point.score));
    const sample = list[list.length - 1];
    const candidate = {
      skill: {
        key: sample.key,
        name: sample.name,
        rubricId: sample.rubricId,
        rubricName: sample.rubricName,
        score: round1(rawScore),
        samples: list.length,
      },
      rawScore,
      at: sample.at,
    };
    if (
      !best ||
      candidate.rawScore < best.rawScore ||
      (candidate.rawScore === best.rawScore && candidate.at > best.at) ||
      (candidate.rawScore === best.rawScore && candidate.at === best.at && candidate.skill.name < best.skill.name)
    ) {
      best = candidate;
    }
  }
  return best?.skill ?? null;
}

function callTypeFromRubric(rubricId: string): string | null {
  return rubricId.startsWith("call_type:") ? rubricId.slice("call_type:".length) : null;
}

function practiceFor(weak: WeakSkill | null, gradeCount: number): PracticePlan {
  if (gradeCount === 0 || !weak) {
    return {
      kind: "first",
      title: "Start a practice call",
      detail: "Finish one scored practice call or uploaded call. Home will then show which skill improved and which skill to practice next.",
      href: "/roleplay",
      callType: null,
    };
  }
  const callType = callTypeFromRubric(weak.rubricId);
  if (callType) {
    return {
      kind: "roleplay",
      title: practiceTitle(callType),
      detail: `Start this practice call and focus on ${weak.name}.`,
      href: "/roleplay",
      callType,
    };
  }
  return {
    kind: "upload",
    title: "Upload a call",
    detail: `Your lowest recent score is ${weak.name} on the ${weak.rubricName} scorecard. Upload a call so the next conversation can be scored the same way.`,
    href: "/calls/upload",
    callType: null,
  };
}

export function coachingPlan(grades: CoachingGrade[], now = new Date()): CoachingPlan {
  const points = pointsFrom(grades);
  const groups = groupPoints(points);
  const moved = windowMove(groups, now.getTime()) ?? latestMove(groups);
  const weak = weakest(groups, now.getTime());
  return {
    moved,
    weak,
    practice: practiceFor(weak, grades.length),
    gradeCount: grades.length,
  };
}

export function formatSkillScore(score: number): string {
  return score.toFixed(1);
}

export function scorecardCaption(rubricId: string, rubricName: string): string {
  if (rubricId.startsWith("call_type:")) {
    return `${callTypeLabel(rubricId.slice("call_type:".length))} scorecard`;
  }
  return `${rubricName} scorecard`;
}

export function skillHelp(
  rubricId: string,
  key: string,
  teamRubrics: { id: string; dimensionsJson: string }[] = [],
): string | null {
  if (rubricId.startsWith("call_type:")) {
    const rubric = rubricForCallType(rubricId.slice("call_type:".length));
    return rubric?.dimensions.find((dimension) => dimension.key === key)?.description ?? null;
  }
  const methodologyId = rubricId.startsWith("team:") ? rubricId.slice("team:".length) : rubricId;
  const rubric = teamRubrics.find((item) => item.id === methodologyId);
  if (!rubric) return null;
  const description = parseDimensions(rubric.dimensionsJson).find((dimension) => dimension.key === key)?.description?.trim();
  return description || null;
}

function practiceTitle(callType: string): string {
  if (callType === "objection_handling") return "Practice handling objections";
  if (callType === "negotiation") return "Practice pricing and negotiation";
  if (callType === "closing") return "Practice closing the sale";
  if (callType === "renewal") return "Practice a renewal call";
  return `Practice a ${callTypeLabel(callType).toLowerCase()}`;
}

export interface PracticeScenario {
  id: string;
  title: string;
  callType: string;
}

// Generated scenario titles use the builder's short names: Demo, Objection
// handling, Negotiation, Closing, Renewal. Display labels such as Product demo
// are matched too. Seed libraries can tag an objection exercise as discovery,
// so the newest row of that call type is only the fallback.
const TITLE_HINTS: Record<string, string[]> = {
  cold_call: ["cold call"],
  discovery: ["discovery"],
  demo: ["demo", "product demo"],
  follow_up: ["follow-up", "follow up"],
  objection_handling: ["objection handling", "handling objections"],
  negotiation: ["negotiation"],
  closing: ["closing"],
  renewal: ["renewal"],
};

export function pickPracticeScenario(scenarios: PracticeScenario[], callType: string): PracticeScenario | null {
  const matches = scenarios.filter((scenario) => scenario.callType === callType);
  if (matches.length === 0) return null;
  const hints = TITLE_HINTS[callType] ?? [callTypeLabel(callType).toLowerCase()];
  return (
    matches.find((scenario) => {
      const title = scenario.title.toLowerCase();
      return hints.some((hint) => title.includes(hint));
    }) ?? matches[0]
  );
}
