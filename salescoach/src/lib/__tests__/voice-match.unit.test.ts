import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAN_VOICE, voiceMatchingName, WOMAN_VOICE } from "../voice-match";
import { voiceForPersona } from "../roleplay";
import type { ScenarioPersona } from "../types";

function persona(name: string, voice?: string): ScenarioPersona {
  return {
    name,
    title: "Head of Sales",
    company: "Northwind",
    industry: "logistics",
    personality: "direct",
    painPoints: [],
    objections: [],
    budget: "",
    notes: "",
    ...(voice ? { voice } : {}),
  };
}

describe("prospect voice matches the name", () => {
  it("plays Jessica with a woman's voice and Marcus with a man's voice", () => {
    assert.equal(voiceMatchingName("Jessica Thompson"), WOMAN_VOICE);
    assert.equal(voiceMatchingName("Dr. Jessica Thompson"), WOMAN_VOICE);
    assert.equal(voiceForPersona(persona("Jessica Thompson")), "marin");
    assert.equal(voiceMatchingName("Marcus Chen"), MAN_VOICE);
    assert.equal(voiceForPersona(persona("Marcus Chen")), "cedar");
    assert.equal(voiceForPersona(persona("Priya Raman")), "marin");
    assert.equal(voiceForPersona(persona("Victor Lindqvist")), "cedar");
  });

  it("keeps one voice for a name it cannot place, and honors an explicit pick", () => {
    const first = voiceForPersona(persona("Jordan Blake"));
    assert.ok(first === "marin" || first === "cedar");
    assert.equal(voiceForPersona(persona("Jordan Blake")), first);
    assert.equal(voiceForPersona(persona("Jessica Thompson", "cedar")), "cedar");
  });

  it("lets a server-wide voice override win", () => {
    const previous = process.env.OPENAI_REALTIME_VOICE;
    process.env.OPENAI_REALTIME_VOICE = "echo";
    try {
      assert.equal(voiceForPersona(persona("Jessica Thompson")), "echo");
    } finally {
      if (previous === undefined) delete process.env.OPENAI_REALTIME_VOICE;
      else process.env.OPENAI_REALTIME_VOICE = previous;
    }
  });
});
