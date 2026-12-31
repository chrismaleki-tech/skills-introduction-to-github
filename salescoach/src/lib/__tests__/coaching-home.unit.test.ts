import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coachingPlan, pickPracticeScenario, type CoachingGrade } from "../coaching-home";

const now = new Date("2026-12-31T12:00:00Z");

function daysAgo(days: number): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

function scores(rows: { key: string; name: string; score: number }[]): string {
  return JSON.stringify(rows.map((row) => ({ ...row, weight: 1, rationale: "", quotes: [] })));
}

function grade(partial: Partial<CoachingGrade> & Pick<CoachingGrade, "dimensionScoresJson" | "activityAt">): CoachingGrade {
  return {
    subjectType: "ROLEPLAY",
    methodologyId: "team-1",
    methodologyName: "Discovery Call Fundamentals",
    ...partial,
  };
}

describe("coaching home", () => {
  it("names the skill that moved and keeps Discovery separate from the team rubric", () => {
    const plan = coachingPlan(
      [
        grade({
          activityAt: daysAgo(20),
          dimensionScoresJson: scores([
            { key: "discovery_listen", name: "Listening", score: 2 },
            { key: "discovery_next", name: "Dated next step", score: 3 },
          ]),
        }),
        grade({
          activityAt: daysAgo(3),
          dimensionScoresJson: scores([
            { key: "discovery_listen", name: "Listening", score: 4 },
            { key: "discovery_next", name: "Dated next step", score: 2 },
          ]),
        }),
        grade({
          subjectType: "CALL",
          activityAt: daysAgo(2),
          dimensionScoresJson: scores([{ key: "listening", name: "Listening", score: 5 }]),
        }),
      ],
      now,
    );

    assert.equal(plan.moved?.key, "discovery_listen");
    assert.equal(plan.moved?.rubricName, "Discovery");
    assert.equal(plan.moved?.from, 2);
    assert.equal(plan.moved?.to, 4);
    assert.equal(plan.weak?.key, "discovery_next");
    assert.equal(plan.practice.kind, "roleplay");
    assert.equal(plan.practice.callType, "discovery");
  });

  it("recommends a call upload when the weak skill belongs to the team rubric", () => {
    const plan = coachingPlan(
      [
        grade({
          subjectType: "CALL",
          activityAt: daysAgo(1),
          dimensionScoresJson: scores([
            { key: "opening", name: "Opening", score: 4 },
            { key: "next_steps", name: "Next-step close", score: 2 },
          ]),
        }),
      ],
      now,
    );

    assert.equal(plan.moved, null);
    assert.equal(plan.weak?.key, "next_steps");
    assert.equal(plan.practice.kind, "upload");
    assert.equal(plan.practice.href, "/calls/upload");
  });

  it("asks for a first role-play when nothing has been graded", () => {
    const plan = coachingPlan([], now);
    assert.equal(plan.moved, null);
    assert.equal(plan.weak, null);
    assert.equal(plan.practice.kind, "first");
    assert.equal(plan.practice.href, "/roleplay");
  });

  it("does not treat a flat skill as movement", () => {
    const plan = coachingPlan(
      [
        grade({
          activityAt: daysAgo(18),
          dimensionScoresJson: scores([{ key: "cold_meeting", name: "Book the meeting", score: 3 }]),
        }),
        grade({
          activityAt: daysAgo(2),
          dimensionScoresJson: scores([{ key: "cold_meeting", name: "Book the meeting", score: 3 }]),
        }),
      ],
      now,
    );

    assert.equal(plan.moved, null);
    assert.equal(plan.weak?.name, "Book the meeting");
    assert.equal(plan.practice.callType, "cold_call");
  });

  it("recommends the scenario whose title names the call type", () => {
    const picked = pickPracticeScenario(
      [
        { id: "obj", title: "Objection gauntlet: incumbent-happy ops manager", callType: "discovery" },
        { id: "disc", title: "Discovery: ROI-focused CFO", callType: "discovery" },
        { id: "cold", title: "Cold call: skeptical VP of Operations", callType: "cold_call" },
      ],
      "discovery",
    );
    assert.equal(picked?.id, "disc");
  });
});
