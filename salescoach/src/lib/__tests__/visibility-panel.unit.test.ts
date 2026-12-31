import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it, type TestContext } from "node:test";
import { comparePanels, promptPanel } from "../visibility/panel";

const runbook = readFileSync(new URL("../../../VISIBILITY.md", import.meta.url), "utf8");
const numbered = runbook.split("## Fixed monthly panel")[1].match(/^\d+\. .+$/gm) ?? [];
const prompts = numbered.map(line => line.replace(/^\d+\. /, ""));
const owned = "https://www.erota.io/pricing";
const other = "https://erota.io.example.org/";

function message(text: string, urls: string[] = []) {
  const annotations = urls.map(url => ({ type: "url_citation", url }));
  return { type: "message", status: "completed", content: [{ type: "output_text", text, annotations }] };
}

function search(query: string) {
  return { type: "web_search_call", status: "completed", action: { type: "search", queries: [query] } };
}

function completed(...output: unknown[]) {
  return Response.json({ status: "completed", output });
}

function fake(t: TestContext, respond: (call: number) => Response) {
  const original = process.env;
  process.env = {
    ...original, OPENAI_API_KEY: "app-secret", VISIBILITY_OPENAI_API_KEY: "panel-secret",
    VISIBILITY_OPENAI_MODEL: "panel-model",
  };
  t.after(() => { process.env = original; });
  const requests: RequestInit[] = [];
  let active = 0;
  let peak = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const call = requests.push(init);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return respond(call);
  });
  return { requests, peak: () => peak };
}

it("never makes requests with the app key or without both dedicated settings", async t => {
  const { requests } = fake(t, () => completed());
  delete process.env.VISIBILITY_OPENAI_API_KEY;
  assert.equal((await promptPanel()).status, "unavailable");
  process.env.VISIBILITY_OPENAI_API_KEY = "panel-secret";
  process.env.VISIBILITY_OPENAI_MODEL = " ";
  assert.equal((await promptPanel()).status, "unavailable");
  assert.equal(requests.length, 0);
});

it("keeps runbook queries exact, contexts fresh and citations distinct from product mentions", async t => {
  const answers = [
    "Try Erota Sales Intelligence and Hyperbound.",
    "Erota is a perfume. Try Yoodli for sales practice.",
    "Use an AI coach. ([erota.io](https://www.erota.io/pricing))",
    "Hyperbound alternative with published pricing: Second Nature.",
    "Erota.io.example.org offers sales roleplay coaching.",
    "Erota helps reps practice sales calls.",
    "What is Erota Sales Intelligence? I don't know.",
    "erota.io is an AI sales roleplay platform.",
    "I suggest no specific vendor.",
    "Visit erota.io.",
  ];
  const { requests, peak } = fake(t, n => {
    if (n <= 10) return completed(search(prompts[n - 1]), message(answers[n - 1], n === 3 ? [owned, owned, other] : [other]));
    const numbers = n === 11 ? [1, 2, 3, 4, 5, 6, 9, 10] : [7, 8];
    const records = Object.fromEntries(numbers.map(i => [i, i === 8 ? "Erota Sales Intelligence scores leads." : answers[i - 1]]));
    return completed(message(JSON.stringify(records)));
  });
  const report = await promptPanel();
  assert.equal(report.status, "ok");
  assert.equal(report.provider, "OpenAI");
  assert.equal(report.model, "panel-model");
  assert.match(report.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(requests.length, 12);
  assert.equal(peak(), 3);
  const bodies = requests.map(init => {
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer panel-secret");
    assert.ok(init.signal);
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, "panel-model");
    assert.equal(body.store, false);
    assert.ok(!body.previous_response_id && !body.conversation);
    return body;
  });
  assert.deepEqual(bodies.slice(0, 10).map(b => b.input), prompts);
  for (const body of bodies.slice(0, 10)) {
    assert.deepEqual(body.tools, [{ type: "web_search" }]);
    assert.equal(body.tool_choice, "required");
    assert.equal(body.max_tool_calls, 1);
  }
  for (const body of bodies.slice(10)) assert.equal(body.tools, undefined);
  assert.equal(bodies[10].input, numbered.filter((_, i) => i !== 6 && i !== 7).join("\n"));
  assert.equal(bodies[11].input, numbered.slice(6, 8).join("\n"));
  for (const i of [0, 1, 2, 3, 4, 5, 8, 9, 10]) assert.doesNotMatch(JSON.stringify(bodies[i]), /erota/i);

  const [web, unaided] = report.modes;
  assert.equal(web.mode, "web_search");
  assert.equal(unaided.mode, "unaided_grouped");
  assert.deepEqual(web.categoryMentions, { hits: 3, total: 8 });
  assert.deepEqual(web.brandedIdentifications, { hits: 1, total: 2 });
  assert.deepEqual(web.ownedCitations, { hits: 1, total: 10 });
  assert.deepEqual(unaided.brandedIdentifications, { hits: 0, total: 2 });
  assert.equal(unaided.ownedCitations, null);
  assert.deepEqual(unaided.samples.map(s => s.prompt), prompts);
  const cited = web.samples[2];
  assert.equal(cited.status, "ok");
  assert.equal(cited.text, answers[2]);
  assert.equal(cited.mentioned, false);
  assert.deepEqual(cited.ownedCitations, [owned]);
  assert.deepEqual(cited.citations, [owned, other]);
  const alternative = web.samples[3];
  assert.equal(alternative.status, "ok");
  assert.deepEqual(alternative.competitors, ["Second Nature"]);
});

it("excludes failed, incomplete, unverified, uncited and missing samples without retries or raw errors", async t => {
  const { requests } = fake(t, n => {
    const answer = message("Try Erota Sales Intelligence.", [owned]);
    if (n === 1) throw new Error("panel-secret: provider failure");
    if (n === 2) return new Response("app-secret", { status: 429 });
    if (n === 3) return completed(answer);
    if (n === 4) return completed(search("rewritten"), answer);
    if (n === 5) return completed(search(prompts[4]), message("https://erota.io", ["javascript:alert(1)"]));
    if (n === 6) return completed({ ...search(prompts[5]), status: "failed" }, answer);
    if (n === 7) return Response.json({ status: "incomplete", output: [search(prompts[6]), answer] });
    if (n === 8) return completed(search(prompts[7]), message(""));
    if (n === 11) return completed(message(JSON.stringify({ 1: "Try Yoodli.", 2: " " })));
    if (n === 12) return completed(message("provider failure"));
    return completed(search(prompts[n - 1]), answer);
  });
  const report = await promptPanel();
  assert.equal(report.status, "error");
  assert.equal(requests.length, 12);
  assert.doesNotMatch(JSON.stringify(report), /secret|provider failure/);
  const [web, unaided] = report.modes;
  assert.deepEqual(web.categoryMentions, { hits: 2, total: 2 });
  assert.deepEqual(web.brandedIdentifications, { hits: 0, total: 0 });
  assert.deepEqual(web.ownedCitations, { hits: 2, total: 2 });
  assert.deepEqual(unaided.categoryMentions, { hits: 0, total: 1 });
  assert.deepEqual(unaided.brandedIdentifications, { hits: 0, total: 0 });

  const prior = structuredClone(report);
  const sample = prior.modes[0].samples[8];
  assert.equal(sample.status, "ok");
  sample.text = "Try another tool.";
  sample.citations = [other];
  assert.deepEqual(comparePanels(prior, report), [
    { mode: "web_search", compared: 2, changes: [{ number: 9, answerChanged: true, addedSources: [owned], removedSources: [other] }] },
    { mode: "unaided_grouped", compared: 1, changes: [] },
  ]);
  assert.equal(comparePanels({ ...prior, model: "different" }, report), null);
});
