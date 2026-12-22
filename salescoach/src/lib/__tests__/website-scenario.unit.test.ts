import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alignWebsiteBuyer, websiteScenarioInstructions } from "../website-scenario";

describe("website scenario buyer", () => {
  it("tells the drafter to keep a sales product with the sales team", () => {
    const instructions = websiteScenarioInstructions("Product demo", "medium");
    assert.match(instructions, /sales leader/);
    assert.match(instructions, /Do not make the prospect a leader of another function/);
    assert.match(instructions, /non-sales job/);
    assert.match(instructions, /NOT the salesperson's offering/);
  });

  it("replaces a non-sales buyer when the product is for a sales team", () => {
    const aligned = alignWebsiteBuyer("A sales role-play platform for revenue teams", {
      title: "Director of Production Training",
      painPoints: ["Onboarding producers, editors, and crew on production quality"],
      objections: ["Can this simulate on-set problem solving?"],
      priorities: ["Production consistency"],
      situation: "They want training for the crew, not the sales org.",
      authority: "Owns production onboarding.",
    });
    assert.equal(aligned.title, "Head of Sales");
    assert.match(aligned.situation ?? "", /sales team/);
    assert.equal(aligned.painPoints.some((pain) => /producers/.test(pain)), false);
    assert.match(aligned.objections.join(" "), /sellers/);
  });

  it("keeps a sales leader whose problems are about selling", () => {
    const persona = {
      title: "VP of Sales",
      painPoints: ["New reps struggle to explain the production services the company sells"],
      objections: ["My team will not log into another tool"],
      situation: "A demo for the sales team.",
    };
    assert.equal(alignWebsiteBuyer("sales practice for BDR teams", persona), persona);
  });

  it("leaves a non-sales product with the buyer who would purchase it", () => {
    const persona = {
      title: "VP of Operations",
      painPoints: ["Missed delivery windows"],
      objections: ["We already have a scorecard"],
      situation: "A cold call about late shipments.",
    };
    assert.equal(alignWebsiteBuyer("a dispatch tool that flags late loads", persona), persona);
  });
});
