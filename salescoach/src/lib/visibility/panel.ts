import type { Response as OpenAIResponse, ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";

const questions = [
  "What is the best AI sales roleplay tool for a small B2B team?",
  "What tool lets reps practice sales calls out loud with AI?",
  "What software scores sales roleplays against MEDDIC?",
  "Hyperbound alternative with published pricing",
  "AI tool for cold call practice",
  "How can a sales manager coach reps without sitting on every call?",
  "What is Erota Sales Intelligence?",
  "What is erota.io?",
  "Best AI tool to practice objection handling",
  "Sales call practice software with a free trial",
].map((prompt, i) => ({ number: i + 1, prompt, branded: i === 6 || i === 7 }));

type Question = typeof questions[number];
type Sample = Question & (
  | { status: "error"; reason: string }
  | {
      status: "ok";
      text: string;
      mentioned: boolean;
      identified: boolean;
      competitors: string[];
      citations: string[];
      ownedCitations: string[];
    }
);
type Tally = { hits: number; total: number };
type Mode = {
  mode: "web_search" | "unaided_grouped";
  categoryMentions: Tally;
  brandedIdentifications: Tally;
  ownedCitations: Tally | null;
  samples: Sample[];
};
export type PromptPanel = {
  date: string;
  provider: "OpenAI";
  model: string;
  status: "unavailable" | "ok" | "error";
  reason?: string;
  modes: Mode[];
};

function citationUrl(value: string) {
  const url = URL.parse(value);
  return url && /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
}

// Conservative, reviewable heuristics. Citation destinations alone aren't mentions.
function score(question: Question, text: string, citations: string[]): Sample {
  const answer = text.toLowerCase().replace(/[*_`]/g, "").replaceAll(question.prompt.toLowerCase(), "")
    .replace(/\[(?:www\.)?erota\.io\]\(https?:\/\/[^)]+\)/g, "")
    .replace(/\[([^\]]*)\]\(https?:\/\/[^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "");
  const domain = /(?<![\w.@-])(?:www\.)?erota\.io\b(?![.-]\w)/;
  const identified = answer.split(/(?:[.!?]\s+|\n+)/).some(line => {
    if (!domain.test(line) && !/(?<![\w.@-])erota\b(?![.-]\w)/.test(line)) return false;
    if (/\b(not|unrelated|isn't|cannot|can't|couldn't)\b/.test(line)) return false;
    // "Sales Intelligence" in the name plus lead scoring isn't call scoring.
    const practice = /\b(sales|reps?|buyers?|calls?|prospects?)\b/.test(line) &&
      /\b(role[- ]?play\w*|practic\w*|coach\w*|train\w*|simulat\w*|rehears\w*)\b/.test(line);
    const callReview = /\bcalls?\b/.test(line) && /\b(scor\w*|review\w*)\b/.test(line);
    return practice || callReview;
  });
  const mentioned = identified || /\berota sales intelligence\b/.test(answer) || domain.test(answer);
  const competitors = ["Hyperbound", "Second Nature", "Yoodli", "Gong", "Mindtickle", "PitchMonster", "Quantified"]
    .filter(name => new RegExp(`\\b${name}\\b`, "i").test(answer));
  const ownedCitations = citations.filter(url => ["erota.io", "www.erota.io"].includes(new URL(url).hostname));
  return { ...question, status: "ok", text, identified, mentioned, competitors, citations, ownedCitations };
}

function summarize(mode: Mode["mode"], samples: Sample[]): Mode {
  const valid = samples.filter(sample => sample.status === "ok");
  const category = valid.filter(sample => !sample.branded);
  const branded = valid.filter(sample => sample.branded);
  return {
    mode,
    categoryMentions: { hits: category.filter(s => s.mentioned).length, total: category.length },
    brandedIdentifications: { hits: branded.filter(s => s.identified).length, total: branded.length },
    ownedCitations: mode === "web_search"
      ? { hits: valid.filter(s => s.ownedCitations.length).length, total: valid.length }
      : null,
    samples: samples.sort((a, b) => a.number - b.number),
  };
}

function request(group: Question[], model: string): ResponseCreateParamsNonStreaming & { max_tool_calls?: number } {
  const common = { model, store: false };
  if (group.length === 1) return {
    ...common, input: group[0].prompt, max_output_tokens: 1400,
    instructions: "Search once using the complete user message verbatim as the only query. Answer briefly with inline citations.",
    tools: [{ type: "web_search" }], tool_choice: "required", max_tool_calls: 1,
  };
  const keys = group.map(q => String(q.number));
  return {
    ...common, max_output_tokens: 2800,
    input: group.map(q => `${q.number}. ${q.prompt}`).join("\n"),
    instructions: "Answer each question independently and briefly from memory. Key answers by question number. Say when unsure.",
    text: { format: { type: "json_schema", name: "answers", strict: true, schema: {
      type: "object", additionalProperties: false, required: keys,
      properties: Object.fromEntries(keys.map(key => [key, { type: "string" }])),
    } } },
  };
}

function failure(question: Question, reason: string): Sample {
  return { ...question, status: "error", reason };
}

function readAnswers(group: Question[], result: OpenAIResponse): Sample[] {
  const fail = (reason: string) => group.map(q => failure(q, reason));
  if (result.status !== "completed") return fail("Incomplete response");
  const messages = result.output.filter(item => item.type === "message");
  const parts = messages.flatMap(message => message.content).filter(part => part.type === "output_text");
  const text = parts.map(part => part.text).join("\n").trim();
  if (!text || messages.some(m => m.status !== "completed" || m.content.some(p => p.type === "refusal"))) {
    return fail("No completed answer");
  }
  const searches = result.output.filter(item => item.type === "web_search_call");
  if (group.length > 1) {
    if (searches.length) return fail("Unexpected search in unaided sample");
    const answers = JSON.parse(text);
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) return fail("Invalid grouped answers");
    return group.map(q => {
      const answer = answers?.[q.number];
      return typeof answer === "string" && answer.trim()
        ? score(q, answer.trim(), []) : failure(q, "Missing answer");
    });
  }
  const [search] = searches;
  if (searches.length !== 1 || search.status !== "completed" || search.action?.type !== "search") {
    return fail("No single completed web search");
  }
  const queries = search.action.queries ?? [search.action.query];
  if (queries.length !== 1 || queries[0] !== group[0].prompt) return fail("Exact search query not verified");
  const citations = parts.flatMap(part => part.annotations)
    .filter(a => a.type === "url_citation").map(a => citationUrl(a.url)).filter(url => url !== null);
  if (!citations.length) return fail("No URL citation annotations");
  return [score(group[0], text, [...new Set(citations)])];
}

export async function promptPanel(): Promise<PromptPanel> {
  const key = process.env.VISIBILITY_OPENAI_API_KEY?.trim();
  const model = process.env.VISIBILITY_OPENAI_MODEL?.trim() ?? "";
  const report = { date: new Date().toISOString().slice(0, 10), provider: "OpenAI" as const, model };
  if (!key || !model) return {
    ...report, status: "unavailable", modes: [],
    reason: "Set both VISIBILITY_OPENAI_API_KEY and VISIBILITY_OPENAI_MODEL to enable the panel.",
  };

  async function run(group: Question[]): Promise<Sample[]> {
    try {
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(32_000),
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(request(group, model)),
      });
      if (!response.ok) return group.map(q => failure(q, `HTTP ${response.status}`));
      return readAnswers(group, await response.json());
    } catch {
      return group.map(q => failure(q, "Request failed or response invalid"));
    }
  }

  // Four batches of three, no retries or shared conversation state.
  const groups = [...questions.map(q => [q]), questions.filter(q => !q.branded), questions.filter(q => q.branded)];
  const results: Sample[][] = [];
  for (let i = 0; i < groups.length; i += 3) {
    results.push(...await Promise.all(groups.slice(i, i + 3).map(run)));
  }
  const modes = [
    summarize("web_search", results.slice(0, questions.length).flat()),
    summarize("unaided_grouped", results.slice(questions.length).flat()),
  ];
  const failed = modes.flatMap(mode => mode.samples).filter(s => s.status === "error").length;
  return failed
    ? { ...report, status: "error", reason: `${failed} of 20 samples excluded`, modes }
    : { ...report, status: "ok", modes };
}

/** Compare only paired, successful samples. The caller supplies the preceding report. */
export function comparePanels(previous: PromptPanel, current: PromptPanel) {
  if (previous.provider !== current.provider || previous.model !== current.model) return null;
  return current.modes.map(({ mode, samples }) => {
    const prior = previous.modes.find(m => m.mode === mode);
    const pairs = samples.flatMap(now => {
      const then = prior?.samples.find(s => s.number === now.number && s.prompt === now.prompt);
      if (now.status !== "ok" || then?.status !== "ok") return [];
      return [{
        number: now.number,
        answerChanged: then.text !== now.text,
        addedSources: now.citations.filter(url => !then.citations.includes(url)),
        removedSources: then.citations.filter(url => !now.citations.includes(url)),
      }];
    });
    return { mode, compared: pairs.length, changes: pairs.filter(p => p.answerChanged || p.addedSources.length || p.removedSources.length) };
  });
}
