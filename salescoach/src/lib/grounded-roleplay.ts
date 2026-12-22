// Only this projection of the immutable brief can reach the simulated buyer.
// Imported text is untrusted data, even when it came from an authorized source.
const MAX_BUYER_JSON = 32_000;
const MAX_ITEMS = 6;
const MAX_ITEM_CHARS = 320;
const MAX_IDENTITY_CHARS = 120;
const MAX_SITUATION_CHARS = 600;
const MAX_OBJECTIVE_CHARS = 600;

export type BuyerBrief = {
  facts: string[];
  painPoints: string[];
  objections: string[];
  situation?: string;
  personaName?: string;
  personaTitle?: string;
  company?: string;
};

function boundedText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value
    // Drop controls, line separators, and bidi/zero-width format characters.
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, max).trim() || undefined;
}

function boundedList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, MAX_ITEMS)
    .map((item) => boundedText(item, MAX_ITEM_CHARS))
    .filter((item): item is string => item !== undefined);
}

export function parseBuyerBrief(json: string): BuyerBrief {
  let raw: Record<string, unknown> = {};
  if (json.length <= MAX_BUYER_JSON) {
    try {
      const data: unknown = JSON.parse(json);
      if (data && typeof data === "object" && !Array.isArray(data)) raw = data as typeof raw;
    } catch { /* Treat malformed data as an empty buyer view, never as plain text. */ }
  }
  return normalizeBuyerBrief(raw);
}

export function normalizeBuyerBrief(raw: Partial<Record<keyof BuyerBrief, unknown>>): BuyerBrief {
  return {
    facts: boundedList(raw.facts),
    painPoints: boundedList(raw.painPoints),
    objections: boundedList(raw.objections),
    situation: boundedText(raw.situation, MAX_SITUATION_CHARS),
    personaName: boundedText(raw.personaName, MAX_IDENTITY_CHARS),
    personaTitle: boundedText(raw.personaTitle, MAX_IDENTITY_CHARS),
    company: boundedText(raw.company, MAX_IDENTITY_CHARS),
  };
}

export function practiceObjective(value: string): string {
  return boundedText(value, MAX_OBJECTIVE_CHARS) ?? "";
}

export function buyerIdentity(buyer: BuyerBrief) {
  return {
    name: buyer.personaName || "Prospect",
    title: buyer.personaTitle || "",
    company: buyer.company || "",
  };
}

// Serialize as one line with quotes and tag delimiters escaped so source text
// cannot create a new instruction section or a new structured field.
export function promptData(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export const PRIVATE_VOICE_TTL_SECONDS = 30;
export const PRIVATE_VOICE_GREETING = "Hello?";

// The browser-owned Realtime session only transcribes and renders dialogue.
// Never pass it a brief or even the accumulated grounded practice history.
export function privateVoiceResponse(text: string) {
  return {
    type: "response.create",
    response: {
      conversation: "none",
      input: [],
      instructions: `Speak the exact dialogue in this JSON string, without commentary: ${promptData(text)}`,
    },
  };
}
