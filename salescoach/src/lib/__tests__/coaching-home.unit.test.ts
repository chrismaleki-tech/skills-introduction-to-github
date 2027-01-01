import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coachingPlan, pickPracticeScenario, scorecardCaption, skillHelp, type CoachingGrade } from "../coaching-home";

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
    assert.equal(plan.practice.title, "Practice a discovery call");
  });

  it("explains a skill in plain language from the scorecard that produced it", () => {
    assert.equal(scorecardCaption("call_type:demo", "Demo"), "Product demo scorecard");
    assert.equal(
      skillHelp("call_type:demo", "demo_fit"),
      "Shows the path this team would actually use. Skips the rest.",
    );
    assert.equal(
      skillHelp("team:team-1", "next_steps", [
        {
          id: "team-1",
          dimensionsJson: JSON.stringify([
            { key: "next_steps", name: "Next step", description: "Agrees a dated next step.", weight: 1, levels: [] },
          ]),
        },
      ]),
      "Agrees a dated next step.",
    );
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

  it("picks the larger unrounded skill movement even when both deltas round to the same tenth", () => {
    const prior = daysAgo(20);
    const recent = daysAgo(2);
    const grades: CoachingGrade[] = [
      grade({
        activityAt: prior,
        dimensionScoresJson: scores([
          { key: "discovery_listen", name: "Listening", score: 2 },
          { key: "discovery_next", name: "Dated next step", score: 2 },
        ]),
      }),
    ];
    // 13 recent listening scores average 2.4615 (delta 0.4615, rounds to 0.5).
    // 50 recent next-step scores average 2.48 (delta 0.48, also rounds to 0.5).
    for (let i = 0; i < 13; i++) {
      grades.push(
        grade({
          activityAt: new Date(recent.getTime() + i * 1000),
          dimensionScoresJson: scores([{ key: "discovery_listen", name: "Listening", score: i < 6 ? 3 : 2 }]),
        }),
      );
    }
    for (let i = 0; i < 50; i++) {
      grades.push(
        grade({
          activityAt: new Date(recent.getTime() + 20_000 + i * 1000),
          dimensionScoresJson: scores([{ key: "discovery_next", name: "Dated next step", score: i < 24 ? 3 : 2 }]),
        }),
      );
    }

    const plan = coachingPlan(grades, now);
    assert.equal(plan.moved?.key, "discovery_next");
    assert.equal(plan.moved?.delta, 0.5);
  });

  it("picks the truly lower weak skill when two averages round to the same displayed score", () => {
    const grades: CoachingGrade[] = [];
    // Next step averages 2.36 and listening averages 2.44. Both display as 2.4.
    // Listening is more recent, so a rounded tie-break would pick the wrong skill.
    for (let i = 0; i < 25; i++) {
      grades.push(
        grade({
          activityAt: new Date(daysAgo(3).getTime() + i * 1000),
          dimensionScoresJson: scores([{ key: "discovery_next", name: "Dated next step", score: i < 9 ? 3 : 2 }]),
        }),
      );
      grades.push(
        grade({
          activityAt: new Date(daysAgo(1).getTime() + i * 1000),
          dimensionScoresJson: scores([{ key: "discovery_listen", name: "Listening", score: i < 11 ? 3 : 2 }]),
        }),
      );
    }

    const plan = coachingPlan(grades, now);
    assert.equal(plan.weak?.key, "discovery_next");
    assert.equal(plan.weak?.score, 2.4);
  });

  it("matches generated scenario titles that use the builder's short call-type names", () => {
    const picked = pickPracticeScenario(
      [
        { id: "tour", title: "Feature tour for procurement", callType: "demo" },
        { id: "demo", title: "Demo: CFO in logistics", callType: "demo" },
      ],
      "demo",
    );
    assert.equal(picked?.id, "demo");
  });
});
