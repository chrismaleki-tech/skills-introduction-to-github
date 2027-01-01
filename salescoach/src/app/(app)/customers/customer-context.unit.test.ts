import assert from "node:assert/strict";
import test from "node:test";
import { parseMappedCsv } from "@/lib/customer-context/imports/csv";
import { csvMapping, editDraft, gongMediaKinds, guessCsvRecordType, isBuyerVisible, readCsvHeaders, safeSourceUrl, scopeFromParams, suggestCsvColumns, withScope, type CustomerDraft } from "./customer-context";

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

test("pilot CSV suggestions pass server validation and link both opportunities to the imported account", () => {
  const accountsCsv = "ID,Name\npilot-acme,Pilot Acme";
  const opportunitiesCsv = "ID,Name,Account ID,Stage\npilot-renewal,Pilot renewal,pilot-acme,Negotiation\npilot-expansion,Pilot expansion,pilot-acme,Discovery";
  const parseWithSuggestions = (csv: string, selectedKind?: string) => {
    const headers = readCsvHeaders(csv);
    const kind = selectedKind ?? guessCsvRecordType(headers);
    assert.ok(kind);
    return parseMappedCsv(csv, csvMapping(kind, "CSV", suggestCsvColumns(headers, kind)));
  };
  const [account] = parseWithSuggestions(accountsCsv, "ACCOUNT");
  const deals = parseWithSuggestions(opportunitiesCsv);

  assert.equal(account.title, "Pilot Acme");
  assert.deepEqual(deals.map(({ kind, title, refs, fields }) => ({ kind, title, account: refs?.find((ref) => ref.kind === "ACCOUNT"), stage: fields?.stage })), [
    { kind: "DEAL", title: "Pilot renewal", account: account.refs?.[0], stage: "Negotiation" },
    { kind: "DEAL", title: "Pilot expansion", account: account.refs?.[0], stage: "Discovery" },
  ]);
  assert.deepEqual(account.refs, [{ system: "CSV", kind: "ACCOUNT", id: "pilot-acme" }]);
  assert.equal(guessCsvRecordType(readCsvHeaders("Stage,Account ID,Name,ID")), "DEAL");
});

test("typed CRM headers preserve source spelling without confusing primary and related IDs", () => {
  const headers = ["Opportunity_ID", "Opportunity Name", "AccountId", "Contact ID", "StageName"];
  assert.equal(guessCsvRecordType(headers), "DEAL");
  assert.deepEqual(suggestCsvColumns(headers, "DEAL"), {
    id: "Opportunity_ID", title: "Opportunity Name", accountId: "AccountId", stage: "StageName",
  });
  assert.deepEqual(suggestCsvColumns(headers, "ACCOUNT"), { id: "AccountId", stage: "StageName" });
  assert.deepEqual(suggestCsvColumns(["Contact ID", "Title", "Account ID", "Full Name"], "CONTACT"), {
    id: "Contact ID", title: "Full Name", accountId: "Account ID", contactTitle: "Title",
  });
});

test("ambiguous headers and unknown aliases stay unmapped", () => {
  assert.equal(guessCsvRecordType(["ID", "Name"]), undefined);
  assert.equal(guessCsvRecordType(["Account ID", "Account Name", "Deal ID", "Deal Name"]), undefined);
  assert.equal(guessCsvRecordType(["ID", "Name", "Account ID", "Stage", "Activity date"]), undefined);
  assert.deepEqual(suggestCsvColumns(["ID", "Deal ID", "Account ID", "account_id", "Name", "StageName", "custom"], "DEAL"), {
    title: "Name", stage: "StageName",
  });
  const manual = { ...suggestCsvColumns(["My key", "My headline"], "EVIDENCE"), id: "My key", title: "My headline" };
  const [record] = parseMappedCsv("My key,My headline\nabc,An approved note", csvMapping("EVIDENCE", "CSV", manual));
  assert.equal(record.title, "An approved note");
});

test("generic names with deal or contact IDs do not trigger account imports", () => {
  for (const [kind, primary] of [["DEAL", "Deal ID"], ["CONTACT", "Contact ID"]]) {
    const headers = [primary, "Name", "Account ID"];
    assert.equal(guessCsvRecordType(headers), undefined);
    assert.deepEqual(suggestCsvColumns(headers, kind), { id: primary, title: "Name", accountId: "Account ID" });
  }
});

test("optional dates and URLs with invalid values do not break a suggested import", () => {
  const csv = "Deal ID,Deal Name,Account ID,Activity Date,Last Modified Date,Source Link\nd1,Renewal,a1,12/20/2026,1/1/2027,not a URL";
  const headers = readCsvHeaders(csv);
  assert.equal(guessCsvRecordType(headers), "DEAL");
  const columns = suggestCsvColumns(headers, "DEAL");
  assert.deepEqual(columns, { id: "Deal ID", title: "Deal Name", accountId: "Account ID" });
  assert.equal(parseMappedCsv(csv, csvMapping("DEAL", "CSV", columns))[0].id, "d1");
  assert.throws(() => parseMappedCsv(csv, csvMapping("DEAL", "CSV", { ...columns, occurredAt: "Activity Date" })), /ISO date/);
});

test("Gong media actions are offered only for calls with explicit media availability", () => {
  const record = { id: "call", title: "Discovery", kind: "EVIDENCE", fields: { evidenceType: "CALL", audioLinkProvided: true, videoLinkProvided: false }, connectionId: "gong" };
  const gong = { id: "gong", name: "Synthetic Gong", provider: "GONG", status: "READY" };
  assert.deepEqual(gongMediaKinds(record, gong), ["audio"]);
  assert.deepEqual(gongMediaKinds({ ...record, fields: { evidenceType: "CALL", media: { audio: true, videoAvailable: true } } }, gong), ["audio", "video"]);
  assert.deepEqual(gongMediaKinds({ ...record, fields: { ...record.fields, evidenceType: "TRANSCRIPT" } }, gong), []);
  assert.deepEqual(gongMediaKinds(record, { ...gong, provider: "CSV" }), []);
});
