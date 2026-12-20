import assert from "node:assert/strict";
import test from "node:test";
import { csvMapping, editDraft, gongMediaKinds, isBuyerVisible, readCsvHeaders, safeSourceUrl, scopeFromParams, withScope, type CustomerDraft } from "./customer-context";

test("customer scope URL keeps IDs distinct and cannot persist an orphaned opportunity", () => {
  const scope = { accountId: "a&b", dealId: "deal/42", contactId: "buyer#3" };
  const url = new URL(withScope("/customers/rehearse", scope), "https://erota.example");
  assert.deepEqual(scopeFromParams(Object.fromEntries(url.searchParams)), scope);
  assert.equal(withScope("/customers", { dealId: "other-account-deal" }), "/customers");
  assert.deepEqual(scopeFromParams({ accountId: ["a", "b"], contactId: "buyer" }), {});
});

test("review edits preserve fingerprint, facts, and evidence without mutating the draft", () => {
  const draft: CustomerDraft = {
    title: "Discovery rehearsal",
    fingerprint: "server-fingerprint",
    objective: "Book a demo",
    buyer: { facts: ["Uses two systems"], painPoints: ["Duplicate entry"], objections: ["Too busy"], situation: "Buyer is evaluating tools" },
    seller: { facts: ["Private forecast"], evidence: [] },
    evidenceIds: ["buyer-call", "seller-record"],
  };
  const edited = editDraft(draft, "  Clarify who approves the purchase ", " Assume the buyer has ten minutes. ");
  assert.deepEqual(edited, {
    ...draft,
    objective: "Clarify who approves the purchase",
    buyer: { ...draft.buyer, situation: "Assume the buyer has ten minutes." },
  });
  assert.equal(draft.objective, "Book a demo");
  assert.equal(draft.buyer.situation, "Buyer is evaluating tools");
});

test("only explicit buyer visibility and HTTP source links are rendered as such", () => {
  assert.equal(isBuyerVisible("BUYER"), true);
  assert.equal(isBuyerVisible("SELLER"), false);
  assert.equal(isBuyerVisible("unknown"), false);
  assert.equal(isBuyerVisible(), false);
  assert.equal(safeSourceUrl("https://crm.example/deals/42"), "https://crm.example/deals/42");
  assert.equal(safeSourceUrl("javascript:void(0)"), undefined);
  assert.equal(safeSourceUrl("https://user:pass@crm.example/deals/42"), undefined);
});

test("CSV mapping reads quoted and BOM-prefixed headers and rejects ambiguous names", () => {
  assert.deepEqual(readCsvHeaders('\ufeff"Customer, Inc.",Deal ID,"A ""quoted"" field"\r\n1,42,test'), [
    "Customer, Inc.", "Deal ID", 'A "quoted" field',
  ]);
  assert.throws(() => readCsvHeaders("Company,Company\nA,B"), /unique/);
  assert.throws(() => readCsvHeaders('Company,"Deal\nA,B'), /unique/);
  assert.throws(() => readCsvHeaders(""), /non-empty/);
});

test("CSV import sends identity references and fields in the API mapping shape", () => {
  assert.deepEqual(csvMapping("DEAL", "SALESFORCE", {
    id: "Opportunity Key", title: "Name", accountId: "Account ID", stage: "Stage Name", forecast: "Forecast", updatedAt: "Last updated",
  }), {
    kind: "DEAL", id: "Opportunity Key", title: "Name", updatedAt: "Last updated",
    refs: [{ system: "SALESFORCE", kind: "ACCOUNT", column: "Account ID" }, { system: "SALESFORCE", kind: "DEAL", column: "Opportunity Key" }],
    fields: { stage: "Stage Name", forecast: "Forecast" },
  });
});

test("Gong media actions are offered only for calls with explicit media availability", () => {
  const record = { id: "call", title: "Discovery", kind: "EVIDENCE", fields: { evidenceType: "CALL", audioLinkProvided: true, videoLinkProvided: false }, connectionId: "gong" };
  const gong = { id: "gong", name: "Synthetic Gong", provider: "GONG", status: "READY" };
  assert.deepEqual(gongMediaKinds(record, gong), ["audio"]);
  assert.deepEqual(gongMediaKinds({ ...record, fields: { evidenceType: "CALL", media: { audio: true, videoAvailable: true } } }, gong), ["audio", "video"]);
  assert.deepEqual(gongMediaKinds({ ...record, fields: { ...record.fields, evidenceType: "TRANSCRIPT" } }, gong), []);
  assert.deepEqual(gongMediaKinds(record, { ...gong, provider: "CSV" }), []);
});
