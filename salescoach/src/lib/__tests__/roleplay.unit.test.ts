import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildProspectSystemPrompt,
  buildVoiceRealtimeSession,
  buyerFitGuidance,
  callTypeBehavior,
  turnDetectionConfig,
  VOICE_PROSPECT_BEHAVIOR,
} from "../roleplay";
import type { ScenarioPersona } from "../types";

const persona: ScenarioPersona = {
  name: "Riley Chen",
  title: "VP of Operations",
  company: "Northwind Logistics",
  industry: "freight",
  personality: "skeptical and time-pressed",
  painPoints: ["Missed delivery windows"],
  objections: ["We already have a carrier scorecard"],
  budget: "Needs a clear payback before the CFO will look",
  notes: "Burned by a vendor last year",
  attitude: "skeptical",
  interest: "low",
  priorities: ["On-time delivery"],
  offering: "a dispatch tool that flags late loads",
  objective: "Book a working session with the operations lead",
  situation: "A cold call after a late-shipment quarter",
};

const promptInput = {
  persona,
  difficulty: "hard",
  callType: "discovery",
  companyDescription: "Erota helps revenue teams practice live calls",
};

describe("AI role-play prospect instructions", () => {
  it("keeps the scenario and adds the spoken behavior for voice", () => {
    const instructions = buildProspectSystemPrompt(promptInput, "voice");
    assert.ok(instructions.includes(VOICE_PROSPECT_BEHAVIOR));
    assert.ok(instructions.includes("Riley Chen"));
    assert.ok(instructions.includes("skeptical and time-pressed"));
    assert.ok(instructions.includes("Advanced"));
    assert.ok(instructions.includes("a dispatch tool that flags late loads"));
    assert.ok(instructions.includes("Book a working session with the operations lead"));
    assert.ok(instructions.includes("Missed delivery windows"));
    assert.ok(instructions.includes("We already have a carrier scorecard"));
  });

  it("keeps a cold call short and aimed at a booked meeting", () => {
    const cold = buildProspectSystemPrompt({ ...promptInput, callType: "cold_call", difficulty: "easy" }, "voice");
    const discovery = buildProspectSystemPrompt(promptInput, "voice");
    assert.match(cold, /booked meeting/);
    assert.match(cold, /specific day and time/);
    assert.match(cold, /Do not run a discovery interview/);
    assert.equal(cold.includes("Share a pain point after a decent question"), false);
    assert.match(discovery, /This is a meeting you agreed to/);
    assert.notEqual(callTypeBehavior("cold_call"), callTypeBehavior("negotiation"));
  });

  it("gives every call type its own realistic shape", () => {
    const markers: Record<string, RegExp> = {
      cold_call: /booked meeting/,
      discovery: /This is a meeting you agreed to/,
      demo: /not to tour the product/,
      follow_up: /You went quiet/,
      objection_handling: /biggest concern/,
      negotiation: /better deal/,
      closing: /leaning yes/,
      renewal: /already a customer/,
    };
    const seen = new Set<string>();
    for (const [callType, marker] of Object.entries(markers)) {
      const behavior = callTypeBehavior(callType);
      assert.match(behavior, marker);
      assert.ok(behavior.length > 280, callType);
      seen.add(behavior);
    }
    assert.equal(seen.size, Object.keys(markers).length);
  });

  it("keeps a sales-team product with the sales team", () => {
    const guidance = buyerFitGuidance("a sales role-play platform");
    assert.match(guidance, /Do not ask them to rebuild it for another department/);
    assert.match(guidance, /your sellers/);
    assert.match(guidance, /These rules win/);
    const salesCall = buildProspectSystemPrompt(
      {
        ...promptInput,
        persona: {
          ...persona,
          title: "Director of Production Training",
          painPoints: ["Onboarding producers, editors, and crew"],
          offering: "a sales role-play platform for revenue teams",
        },
        callType: "demo",
      },
      "voice",
    );
    assert.match(salesCall, /Stay on what they sell/);
    assert.match(salesCall, /practice for sales calls/);
    assert.match(salesCall, /Head of Sales/);
    assert.equal(salesCall.includes("Director of Production Training"), false);
    assert.equal(salesCall.includes("producers"), false);
    const otherProduct = buildProspectSystemPrompt(promptInput, "voice");
    assert.match(otherProduct, /a dispatch tool that flags late loads/);
    assert.match(otherProduct, /VP of Operations/);
    assert.equal(otherProduct.includes("Head of Sales"), false);
  });

  it("uses the same behavior for text role-play", () => {
    const instructions = buildProspectSystemPrompt(promptInput, "text");
    assert.ok(instructions.includes(VOICE_PROSPECT_BEHAVIOR));
    assert.ok(instructions.includes("Northwind Logistics"));
    assert.equal(instructions.includes("# How you speak"), false);
  });

  it("sends those instructions and existing interruption settings to the voice provider", () => {
    const previous = process.env.OPENAI_REALTIME_EAGERNESS;
    const previousMode = process.env.OPENAI_REALTIME_TURN_DETECTION;
    delete process.env.OPENAI_REALTIME_EAGERNESS;
    delete process.env.OPENAI_REALTIME_TURN_DETECTION;
    try {
      const instructions = buildProspectSystemPrompt(promptInput, "voice");
      const session = buildVoiceRealtimeSession({
        instructions,
        voice: "marin",
        transcriptionPrompt: "Sales call between a salesperson and Riley Chen at Northwind Logistics.",
      });
      assert.equal(session.instructions, instructions);
      assert.equal(session.model, "gpt-realtime-2.1");
      assert.equal(session.audio.output.voice, "marin");
      assert.equal(session.audio.input.turn_detection.type, "semantic_vad");
      assert.equal(session.audio.input.turn_detection.interrupt_response, true);
      assert.equal(session.audio.input.turn_detection.eagerness, "medium");
      assert.equal(turnDetectionConfig().interrupt_response, true);
    } finally {
      if (previous === undefined) delete process.env.OPENAI_REALTIME_EAGERNESS;
      else process.env.OPENAI_REALTIME_EAGERNESS = previous;
      if (previousMode === undefined) delete process.env.OPENAI_REALTIME_TURN_DETECTION;
      else process.env.OPENAI_REALTIME_TURN_DETECTION = previousMode;
    }
  });

  it("does not replace the session prompt when the voice call starts or reconnects", () => {
    const client = readFileSync(new URL("../../components/roleplay/voice-session.tsx", import.meta.url), "utf8");
    const route = readFileSync(new URL("../../app/api/roleplay/[id]/voice/token/route.ts", import.meta.url), "utf8");
    assert.match(client, /const primeConversation = [\s\S]*?sendEvent\(\{ type: "response\.create" \}\)/);
    assert.match(route, /buildVoiceRealtimeSession\(\{[\s\S]*instructions: buildProspectSystemPrompt/);
    assert.equal(route.includes("calls/"), false);
  });
});
