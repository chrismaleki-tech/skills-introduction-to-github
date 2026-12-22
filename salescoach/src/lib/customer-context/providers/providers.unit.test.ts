import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullInput } from "../contract";
import { fetchGongRecording, pullDynamics, pullGong, pullHubspot, pullSalesforce, verifyGongCalls } from "./index";
import { SourceHttpError } from "./http";

const since = "2026-04-04T00:00:00.000Z";
const until = "2026-04-05T00:00:00.000Z";
const changed = "2026-04-04T10:00:00.000Z";
const salesforceOrigin = "https://erota.my.salesforce.com";
const dynamicsOrigin = "https://erota.api.crm4.dynamics.com";
const gongOrigin = "https://us-12345.api.gong.io";
const sfVersion = "/services/data/v62.0";
const emptySf = { done: true, records: [] };
const emptyHub = { results: [] };
const emptyDynamics = { value: [] };

type RequestFixture = {
  url: URL; method: string; headers: Headers;
  body: Record<string, unknown> | undefined;
};

function fixture(config: PullInput["config"], ...steps: Array<(request: RequestFixture) => unknown>) {
  const requests: RequestFixture[] = [];
  const input: PullInput = {
    config, since, until, credentials: { accessToken: "fixture-token" },
    fetch: async (target, options) => {
      const step = steps[requests.length];
      // Capture fixture assertions outside the HTTP adapter's error wrapping.
      const req = {
        url: new URL(String(target)), method: options?.method ?? "GET",
        headers: new Headers(options?.headers),
        body: options?.body ? JSON.parse(String(options.body)) : undefined,
      };
      requests.push(req);
      assert.equal(options?.redirect, "error");
      assert.equal(options?.cache, "no-store");
      assert.ok(step, `Unexpected request ${req.method} ${req.url}`);
      const result = step(req);
      return result instanceof Response ? result : Response.json(result);
    },
  };
  return { input, requests, done: () => assert.equal(requests.length, steps.length) };
}

test("Salesforce paginates QueryAll and keeps exact identities and native pipeline history", async () => {
  const account = "001x0000003ABCDEAA";
  const contact = "003x0000003ABCDEAA";
  const deal = "006x0000003ABCDEAA";
  const f = fixture({ baseUrl: salesforceOrigin, customFields: { ACCOUNT: ["Region__c"] } },
    () => ({ done: false, nextRecordsUrl: `${sfVersion}/query/01gabc-200`, records: [{ Id: account, Name: "Acme", SystemModstamp: changed, Region__c: "West" }] }),
    () => ({ done: true, records: [{ Id: "001deleted", IsDeleted: true, Name: "Private account", SystemModstamp: changed }] }),
    () => ({ done: true, records: [{ Id: contact, Name: "Pat", AccountId: account, Email: "pat@example.com" }] }),
    () => ({ done: true, records: [{ Id: deal, Name: "Renewal", AccountId: account, ContactId: contact, StageName: "Proposal" }] }),
    () => ({ done: true, records: [{
      Id: "008history", OpportunityId: deal, Opportunity: { AccountId: account }, StageName: "Proposal",
      CreatedDate: changed, SystemModstamp: changed, Amount: 42,
    }] }),
  );
  f.input.credentials = { bearer: "00DXX!opaque-portable-fixture" };
  const a = await pullSalesforce(f.input);
  const archived = await pullSalesforce({ ...f.input, cursor: a.nextCursor });
  const c = await pullSalesforce({ ...f.input, cursor: archived.nextCursor });
  const d = await pullSalesforce({ ...f.input, cursor: c.nextCursor });
  const h = await pullSalesforce({ ...f.input, cursor: d.nextCursor });
  f.done();
  assert.equal(f.requests[0].method, "GET");
  assert.equal(f.requests[0].url.pathname, `${sfVersion}/queryAll`);
  assert.match(f.requests[0].url.searchParams.get("q")!, /FROM Account WHERE SystemModstamp >= 2026-04-04.* AND SystemModstamp < 2026-04-05/);
  assert.match(f.requests[0].url.searchParams.get("q")!, /Region__c/);
  assert.equal(f.requests[0].headers.get("Authorization"), "Bearer 00DXX!opaque-portable-fixture");
  assert.equal(f.requests[1].url.pathname, `${sfVersion}/query/01gabc-200`);
  assert.deepEqual(a.records[0].refs, [{ system: "SALESFORCE", kind: "ACCOUNT", id: account }]);
  assert.deepEqual(a.records[0].fields?.customFields, { Region__c: "West" });
  assert.equal(archived.records[0].deleted, true);
  assert.doesNotMatch(JSON.stringify(archived.records), /Private account/);
  assert.deepEqual(c.records[0].refs?.map(ref => ref.id), [contact, account]);
  assert.deepEqual(d.records[0].refs?.map(ref => ref.id), [deal, account, contact]);
  assert.equal(d.records[0].fields?.stage, "Proposal");
  assert.equal(h.records[0].kind, "PIPELINE_EVENT");
  assert.deepEqual(h.records[0].refs?.map(ref => ref.id), [deal, account]);
  assert.equal(h.records[0].occurredAt, changed);
  assert.equal(h.records[0].matchRequired, false);
  assert.equal(h.nextCursor, undefined);
});

test("CRM adapters only admit configured custom field identifiers, not query fragments", async () => {
  for (const [adapter, config] of [
    [pullSalesforce, { baseUrl: salesforceOrigin }],
    [pullDynamics, { baseUrl: dynamicsOrigin }],
    [pullHubspot, {}],
  ] as const) {
    const f = fixture({ ...config, customFields: { ACCOUNT: ["field, SecretField"] } });
    await assert.rejects(adapter(f.input), /invalid custom fields for ACCOUNT/);
    f.done();
  }
});

test("Salesforce rejects foreign/cross-path continuation URLs and a changed window", async () => {
  for (const nextRecordsUrl of [
    `https://malicious.test${sfVersion}/query/test`,
    `${salesforceOrigin}${sfVersion}/sobjects/Contact`,
    `https://attacker@erota.my.salesforce.com${sfVersion}/query/test`,
  ]) {
    const f = fixture({ baseUrl: salesforceOrigin }, () => ({ done: false, records: [], nextRecordsUrl }));
    await assert.rejects(pullSalesforce(f.input), /invalid continuation URL/);
    f.done();
  }
  const f = fixture({ baseUrl: salesforceOrigin }, () => emptySf);
  const a = await pullSalesforce(f.input);
  await assert.rejects(pullSalesforce({ ...f.input, cursor: a.nextCursor, until: changed }), /cursor does not match/);
  await assert.rejects(pullSalesforce({ ...f.input, cursor: a.nextCursor, config: { baseUrl: "https://other.my.salesforce.com" } }), /cursor does not match/);
  f.done();
});

test("Salesforce pipeline retention does not filter CRM snapshot tables", async () => {
  const f = fixture({ baseUrl: salesforceOrigin }, () => emptySf, () => emptySf, () => emptySf, () => emptySf);
  const account = await pullSalesforce(f.input);
  const input = { ...f.input, config: { ...f.input.config, pipelineSince: changed } };
  const contact = await pullSalesforce({ ...input, cursor: account.nextCursor });
  const deal = await pullSalesforce({ ...input, cursor: contact.nextCursor });
  await pullSalesforce({ ...input, cursor: deal.nextCursor });
  f.done();
  for (const request of f.requests.slice(0, 3)) {
    assert.match(request.url.searchParams.get("q")!, /SystemModstamp >= 2026-04-04T00:00:00.000Z/);
    assert.doesNotMatch(request.url.searchParams.get("q")!, /CreatedDate >=/);
  }
  assert.match(f.requests[3].url.searchParams.get("q")!, /SystemModstamp >= 2026-04-04T10:00:00.000Z.*CreatedDate >= 2026-04-04T10:00:00.000Z/);
});

test("Dynamics follows same-table nextLink unchanged and maps typed polymorphic lookups", async () => {
  const next = `${dynamicsOrigin}/api/data/v9.2/accounts?%24skiptoken=%253Craw%253E`;
  const f = fixture({ baseUrl: dynamicsOrigin, customFields: { ACCOUNT: ["erota_region"] } },
    () => ({ value: [{ accountid: "acc-1", name: "Acme", erota_region: "EU" }], "@odata.nextLink": next }),
    () => emptyDynamics,
    () => ({ value: [{
      contactid: "con-1", fullname: "Pat", _parentcustomerid_value: "acc-1",
      "_parentcustomerid_value@Microsoft.Dynamics.CRM.lookuplogicalname": "account",
    }] }),
    () => ({ value: [{
      opportunityid: "deal-1", name: "Renewal", _parentaccountid_value: "acc-1", _parentcontactid_value: "con-1",
      _customerid_value: "not-an-account-without-annotation", statecode: 1,
      "salesstage@OData.Community.Display.V1.FormattedValue": "Close",
    }] }),
  );
  const a = await pullDynamics(f.input);
  const b = await pullDynamics({ ...f.input, cursor: a.nextCursor });
  const c = await pullDynamics({ ...f.input, cursor: b.nextCursor });
  const d = await pullDynamics({ ...f.input, cursor: c.nextCursor });
  f.done();
  assert.equal(f.requests[1].url.href, next);
  assert.match(f.requests[0].url.searchParams.get("$filter")!, /modifiedon ge .* and modifiedon lt /);
  assert.equal(f.requests[0].url.searchParams.get("$orderby"), "modifiedon asc,accountid asc");
  assert.match(f.requests[1].headers.get("Prefer")!, /odata.maxpagesize=200/);
  assert.match(f.requests[0].url.searchParams.get("$select")!, /erota_region/);
  assert.deepEqual(a.records[0].fields?.customFields, { erota_region: "EU" });
  assert.deepEqual(c.records[0].refs?.map(ref => ref.id), ["con-1", "acc-1"]);
  assert.deepEqual(d.records[0].refs?.map(ref => ref.id), ["deal-1", "acc-1", "con-1"]);
  assert.equal(d.records[0].fields?.stage, "Close");
  assert.equal(d.records[0].fields?.isWon, true);
  assert.equal(d.nextCursor, undefined);
});

test("Dynamics rejects a cross-entity or cross-origin next link", async () => {
  for (const url of [
    `${dynamicsOrigin}/api/data/v9.2/contacts`,
    "https://attacker.test/api/data/v9.2/accounts",
  ]) {
    const f = fixture({ baseUrl: dynamicsOrigin }, () => ({ value: [], "@odata.nextLink": url }));
    await assert.rejects(pullDynamics(f.input), /invalid continuation URL/);
    f.done();
  }
});

test("HubSpot uses keyset pagination at high cardinality and preserves an exact int64 association ID", async () => {
  const f = fixture({ portalId: "123", includeArchived: false, customFields: { DEAL: ["target_segment"] } },
    () => ({ results: [{ id: "9007199254740997", properties: { name: "Acme", hs_lastmodifieddate: changed } }], paging: { next: { after: "50", link: "https://blocked.test" } }, total: 25_000 }),
    () => emptyHub,
    () => ({ results: [{ id: "12", properties: { firstname: "Pat", lastname: "Lee", lastmodifieddate: changed } }] }),
    () => new Response(`{"status":"COMPLETE","results":[{"from":{"id":"12"},"to":[{"toObjectId":9007199254740997}],"paging":{"next":{"after":"next","link":"https://blocked.test"}}}]}`),
    () => ({ status: "COMPLETE", results: [{ from: { id: "12" }, to: [{ toObjectId: 321 }] }] }),
    () => ({ results: [{ id: "64", properties: { dealname: "Renewal", dealstage: "contractsent", target_segment: "Mid-Market" } }] }),
    () => ({ status: "COMPLETE", results: [{ from: { id: "64" }, to: [{ toObjectId: "9007199254740997" }] }] }),
    () => ({ status: "COMPLETE", results: [{ from: { id: "64" }, to: [{ toObjectId: 12 }] }] }),
    () => ({ status: "COMPLETE", results: [{ id: "64", propertiesWithHistory: { dealstage: [
      { timestamp: changed, value: "contractsent" }, { timestamp: until, value: "closedwon" },
    ] } }] }),
  );
  const a = await pullHubspot(f.input);
  const b = await pullHubspot({ ...f.input, cursor: a.nextCursor });
  const c = await pullHubspot({ ...f.input, cursor: b.nextCursor });
  const d = await pullHubspot({ ...f.input, cursor: c.nextCursor });
  f.done();
  assert.equal(a.records[0].id, "9007199254740997");
  assert.match(JSON.stringify(f.requests[1].body), /"propertyName":"hs_object_id","operator":"GT","value":"9007199254740997"/);
  assert.match(JSON.stringify(f.requests[2].body), /"propertyName":"lastmodifieddate"/);
  assert.deepEqual(f.requests[4].body, { inputs: [{ id: "12", after: "next" }] });
  assert.deepEqual(c.records[0].refs?.map(ref => ref.id), ["12", "9007199254740997", "321"]);
  assert.equal(c.records[0].title, "Pat Lee");
  assert.deepEqual(d.records.map(record => record.kind), ["DEAL", "PIPELINE_EVENT"]);
  assert.deepEqual(d.records[0].refs?.map(ref => ref.id), ["64", "9007199254740997", "12"]);
  assert.match(JSON.stringify(f.requests[5].body), /target_segment/);
  assert.deepEqual(d.records[0].fields?.customFields, { target_segment: "Mid-Market" });
  assert.equal(d.records[1].occurredAt, changed);
  assert.equal(d.nextCursor, undefined);
  assert.ok(f.requests.every(req => req.url.origin === "https://api.hubapi.com"));
});

test("HubSpot returns archive tombstones for the window without exposing archived properties", async () => {
  const f = fixture({ portalId: "999" }, () => emptyHub, () => emptyHub, () => emptyHub,
    () => ({ results: [
      { id: "46", archived: true, archivedAt: changed, properties: { name: "Archived content" } },
      { id: "47", archived: true, archivedAt: until },
      { id: "48", archived: true, archivedAt: "2026-04-03T23:59:59Z" },
    ] }),
  );
  let page = await pullHubspot(f.input);
  for (let i = 0; i < 3; i++) page = await pullHubspot({ ...f.input, cursor: page.nextCursor });
  f.done();
  assert.equal(f.requests[3].method, "GET");
  assert.equal(f.requests[3].url.searchParams.get("archived"), "true");
  assert.deepEqual(page.records.map(r => [r.id, r.deleted]), [["46", true]]);
  assert.doesNotMatch(JSON.stringify(page.records), /Archived content/);
});

test("Gong requests only non-private transcripts and separates buyer speech from seller and ambiguity", async () => {
  const callId = "7782342274025937895";
  const privateId = "7782342274025937896";
  const unknownPrivacy = "7782342274025937897";
  const f = fixture({ baseUrl: gongOrigin, includeMedia: true, workspaceId: "77", customFields: { DEAL: ["DealRisk__c"] } }, () => ({
    records: { cursor: "gong-page-2" },
    calls: [{
      metaData: {
        id: callId, isPrivate: false, workspaceId: "77", started: changed, title: "Discovery", media: "Video",
        url: `https://us-12345.app.gong.io/call?id=${callId}&token=private`,
      },
      context: [{ system: "Salesforce", objects: [
        { objectType: "Opportunity", objectId: "006aAb", timing: "Now", fields: [
          { name: "StageName", value: "Proposal" }, { name: "Amount", value: 42 },
          { name: "Probability", value: 0.8 }, { name: "Expected_Close_Date", value: "2026-06-01" },
          { name: "DealRisk__c", value: "High" }, { name: "secret_field", value: "Should not persist" },
        ] },
        { objectType: "Account", objectId: "001aAb", fields: [{ name: "Industry", value: "Technology" }] },
      ] }, { system: "MicrosoftDynamic", objects: [{ objectType: "Account", objectId: "2F2Ba" }] }],
      parties: [
        { speakerId: "1", affiliation: "Internal", name: "Rep" },
        { speakerId: "2", affiliation: "External", name: "Customer", context: [{ system: "HubSpot", objects: [{ objectType: "Contact", objectId: "12" }] }] },
        { speakerId: "3", affiliation: "Internal" }, { speakerId: "3", affiliation: "External" },
        { speakerId: "4", affiliation: "Unknown" },
      ],
      content: { trackers: [{ id: "t-1", name: "Pricing", count: 2, occurrences: [{ startTime: 1.45, speakerId: "2" }] }], topics: [{ name: "Pricing" }] },
      media: { audioUrl: "https://signed.test/audio?signature=do-not-store", videoUrl: "https://signed.test/video?signature=do-not-store" },
    }, {
      metaData: { id: privateId, isPrivate: true, workspaceId: "77", title: "Confidential" },
    }, {
      metaData: { id: unknownPrivacy, workspaceId: "77", title: "Unknown visibility" },
    }],
  }), () => ({
    callTranscripts: [{ callId, transcript: [
      { speakerId: "1", sentences: [{ start: 0, end: 1000, text: "Seller statement" }] },
      { speakerId: "2", sentences: [{ start: 1450, end: 2456, text: "Buyer statement" }, { start: 3000, text: "Untimed" }] },
      { speakerId: "3", sentences: [{ start: 3000, end: 4000, text: "Conflicting side" }] },
      { speakerId: "4", sentences: [{ start: 4000, end: 5000, text: "Unattributed" }] },
      { sentences: [{ start: 5000, end: 6000, text: "No speaker" }] },
    ] }],
  }), () => ({ calls: [] }));
  f.input.credentials = { accessKey: "fixture-key", accessKeySecret: "fixture-secret" };
  const result = await pullGong(f.input);
  const page2 = await pullGong({ ...f.input, cursor: result.nextCursor });
  f.done();
  assert.equal(page2.nextCursor, undefined);
  assert.equal(f.requests[0].headers.get("Authorization"), `Basic ${Buffer.from("fixture-key:fixture-secret").toString("base64")}`);
  assert.equal(f.requests[0].method, "POST");
  assert.equal((f.requests[0].body?.contentSelector as { context?: string }).context, "Extended");
  assert.deepEqual(f.requests[0].body?.filter, { fromDateTime: since, toDateTime: until, workspaceId: "77" });
  assert.deepEqual(f.requests[1].body?.filter, { fromDateTime: since, toDateTime: until, callIds: [callId] });
  assert.equal(f.requests[2].body?.cursor, "gong-page-2");
  const [call, buy, sell] = result.records;
  assert.equal(call.visibility, "SELLER");
  assert.equal(call.url, `https://us-12345.app.gong.io/call?id=${callId}`);
  assert.deepEqual(call.refs?.map(ref => [ref.system, ref.id]), [["SALESFORCE", "006aAb"], ["SALESFORCE", "001aAb"], ["DYNAMICS", "2F2Ba"]]);
  assert.equal(call.fields?.audioLinkProvided, true);
  assert.deepEqual((call.fields?.crmContext as unknown[])[0], {
    system: "SALESFORCE", kind: "DEAL", id: "006aAb", timing: "Now", stage: "Proposal",
    amount: 42, probability: 0.8, closeDate: "2026-06-01", customFields: { DealRisk__c: "High" },
  });
  assert.match(JSON.stringify(call.fields), /Pricing/);
  assert.match(JSON.stringify(call.fields), /1\.45/);
  assert.equal(buy.id, `${callId}:buyer`);
  assert.equal(buy.visibility, "BUYER");
  assert.equal(buy.text, "[00:01.450–00:02.456] Buyer statement");
  assert.deepEqual(buy.refs?.filter(ref => ref.kind === "CONTACT"), [{ system: "HUBSPOT", kind: "CONTACT", id: "12" }]);
  assert.ok(!sell.refs?.some(ref => ref.kind === "CONTACT"));
  assert.equal(buy.fields?.crmContext, undefined);
  assert.equal(sell.visibility, "SELLER");
  for (const text of ["Seller statement", "Untimed", "Conflicting side", "Unattributed", "No speaker"]) {
    assert.ok(sell.text?.includes(text));
  }
  assert.ok(result.records.slice(3).every(record => record.deleted && !record.text && !record.fields && !record.refs));
  assert.equal(result.records.slice(3).length, 6);
  assert.doesNotMatch(JSON.stringify(result), /signed\.test|do-not-store|Confidential|Unknown visibility|token=private|Should not persist/);
});

test("Gong never aggregates two external speakers into buyer evidence or inherits an unrelated contact", async () => {
  const context = (key: string) => [{ system: "Salesforce", objects: [{ objectType: "Contact", objectId: key }] }];
  const sentence = (speakerId: string, text: string) => ({ speakerId, sentences: [{ start: 0, end: 1000, text }] });
  const f = fixture({ baseUrl: "https://us-attribution.api.gong.io" }, () => ({ calls: [{
    metaData: { id: "1", isPrivate: false },
    context: [{ system: "Salesforce", objects: [{ objectType: "Opportunity", objectId: "006Deal" }] }],
    parties: [
      { speakerId: "5", affiliation: "External", context: context("003First") },
      { speakerId: "8", affiliation: "External", context: context("003Second") },
    ],
  }, {
    metaData: { id: "2", isPrivate: false },
    parties: [
      { speakerId: "5", affiliation: "External", context: [{ system: "Salesforce", objects: [
        { objectType: "Lead", objectId: "00QLead" },
        { objectType: "Contact", crmId: "003Unverified" },
      ] }] },
      { speakerId: "8", affiliation: "Internal", context: context("003Seller") },
    ],
  }, {
    metaData: { id: "3", isPrivate: false },
    parties: [{ speakerId: "5", affiliation: "External", context: [...context("003First"), ...context("003Other")] }],
  }] }), () => ({ callTranscripts: [
    { callId: "1", transcript: [sentence("5", "Buyer A"), sentence("8", "Buyer B")] },
    { callId: "2", transcript: [sentence("5", "Unlinked buyer")] },
    { callId: "3", transcript: [sentence("5", "Ambiguous contact")] },
  ] }));
  const { records } = await pullGong(f.input);
  f.done();
  const byId = new Map(records.map(record => [record.id, record]));
  assert.equal(byId.get("1:buyer")?.deleted, true);
  assert.equal(byId.get("1:seller")?.visibility, "SELLER");
  assert.match(byId.get("1:seller")?.text ?? "", /Buyer A\n.*Buyer B/);
  assert.equal(byId.get("2:buyer")?.visibility, "BUYER");
  assert.deepEqual(byId.get("2:buyer")?.refs, []);
  assert.equal(byId.get("2:buyer")?.matchRequired, true);
  assert.deepEqual(byId.get("3:buyer")?.refs, []);
});

test("Gong allow-list intersects the workspace and sync date before importing", async () => {
  const config = { baseUrl: "https://us-allow.api.gong.io", workspaceId: "9", callIds: ["1", "2", "3"] };
  const f = fixture(config, () => ({ calls: [
    { metaData: { id: "1", isPrivate: false, workspaceId: "9", started: changed } },
    { metaData: { id: "2", isPrivate: false, workspaceId: "99", started: changed } },
    { metaData: { id: "3", isPrivate: false, workspaceId: "9", started: until } },
  ] }), () => ({ callTranscripts: [] }));
  const result = await pullGong(f.input);
  assert.deepEqual(f.requests[0].body?.filter, { callIds: ["1", "2", "3"] });
  assert.deepEqual(f.requests[1].body?.filter, { fromDateTime: since, toDateTime: until, callIds: ["1"] });
  assert.deepEqual(result.records.map(record => record.id), ["1"]);
  f.done();
  const empty = fixture({ ...config, callIds: [] });
  assert.deepEqual(await pullGong(empty.input), { records: [] });
  empty.done();
});

test("Gong verification reads only metadata and returns exact accessible and approved IDs", async () => {
  const allowed = "7782342274025937895";
  const f = fixture({ baseUrl: "https://us-verify.api.gong.io", workspaceId: "9", callIds: [allowed, "2", "3", "4", "5"] },
    () => ({ records: { cursor: "more" }, calls: [
      { metaData: { id: allowed, workspaceId: "9", isPrivate: false } },
      { metaData: { id: "2", workspaceId: "9", isPrivate: true } },
      { metaData: { id: "3", workspaceId: "99", isPrivate: false } },
    ] }),
    () => ({ calls: [{ metaData: { id: "4", workspaceId: "9" } }] }),
  );
  assert.deepEqual(await verifyGongCalls(f.input, ["2", allowed, "3", "4", "5", "6", allowed]), [allowed]);
  assert.deepEqual(f.requests[0].body, { filter: { callIds: ["2", allowed, "3", "4", "5"] } });
  assert.equal(f.requests[1].body?.contentSelector, undefined);
  assert.equal(f.requests[1].body?.cursor, "more");
  f.done();
});

test("Gong verification separates singleton 404s from failures that must not grant access", async () => {
  const f = fixture({ baseUrl: "https://us-lookup.api.gong.io" },
    () => new Response(null, { status: 404 }),
    () => new Response(null, { status: 404 }),
    () => ({ calls: [{ metaData: { id: "2", isPrivate: false } }] }),
    () => new Response(null, { status: 503 }),
  );
  assert.deepEqual(await verifyGongCalls(f.input, ["1", "2"]), ["2"]);
  await assert.rejects(verifyGongCalls(f.input, ["2"]), /HTTP 503/);
  f.done();
});

test("Gong recording downloads fresh signed media without forwarding source credentials", async () => {
  const signedUrl = "https://gong-recordings.s3.us-east-1.amazonaws.com/audio.mp3?X-Amz-Signature=temporary";
  const f = fixture({ baseUrl: "https://us-media.api.gong.io", includeMedia: true, workspaceId: "9", callIds: ["1"] },
    () => ({ calls: [{ metaData: { id: "1", workspaceId: "9", isPrivate: false }, media: { audioUrl: signedUrl } }] }),
    () => new Response(new Uint8Array([0x49, 0x44, 0x33]), { headers: { "content-type": "audio/mpeg" } }),
  );
  const recording = await fetchGongRecording(f.input, "1", "audio");
  f.done();
  assert.deepEqual(f.requests[0].body, { filter: { callIds: ["1"] }, contentSelector: { exposedFields: { media: true } } });
  assert.equal(f.requests[1].url.href, signedUrl);
  assert.equal(f.requests[1].headers.get("Authorization"), null);
  assert.deepEqual(recording, { bytes: Buffer.from([0x49, 0x44, 0x33]), mime: "audio/mpeg" });
});

test("Gong recording access fails closed on disabled access, private calls, unsafe destinations, and oversized files", async () => {
  const off = fixture({});
  await assert.rejects(fetchGongRecording(off.input, "1", "audio"), /not enabled/);
  off.done();
  const f = fixture({ baseUrl: "https://us-media-errors.api.gong.io", includeMedia: true },
    () => ({ calls: [{ metaData: { id: "1", isPrivate: true }, media: { audioUrl: "https://some.gong.io/private" } }] }),
    () => ({ calls: [{ metaData: { id: "1", isPrivate: false }, media: { audioUrl: "https://127.0.0.1/secret" } }] }),
    () => ({ calls: [{ metaData: { id: "1", isPrivate: false }, media: { audioUrl: "https://audio.gong.io/file" } }] }),
    () => new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg", "content-length": "50000000" } }),
  );
  await assert.rejects(fetchGongRecording(f.input, "1", "audio"), /recording is unavailable/);
  await assert.rejects(fetchGongRecording(f.input, "1", "audio"), /unsupported recording delivery URL/);
  await assert.rejects(fetchGongRecording(f.input, "1", "audio"), /oversized/);
  f.done();
});

test("Gong tombstones stale buyer evidence after a successfully retrieved seller-only transcript", async () => {
  const key = "1234567";
  const f = fixture({ baseUrl: "https://eu-1.api.gong.io" },
    () => ({ calls: [{ metaData: { id: key, isPrivate: false, scope: "Internal" }, parties: [{ speakerId: "3", affiliation: "External" }] }] }),
    () => ({ callTranscripts: [{ callId: key, transcript: [{ speakerId: "3", sentences: [{ start: 0, end: 2000, text: "Internal speech" }] }] }] }),
  );
  const result = await pullGong(f.input);
  f.done();
  assert.equal(result.records[0].matchRequired, true);
  assert.deepEqual(result.records.slice(1).map(row => [row.id, row.visibility, row.deleted]), [
    [`${key}:buyer`, undefined, true], [`${key}:seller`, "SELLER", undefined],
  ]);
});

test("Gong recovers processed calls from a transcript batch 404 without deleting unavailable transcripts", async () => {
  const f = fixture({ baseUrl: "https://eu-2.api.gong.io" },
    () => ({ calls: [{ metaData: { id: "1", isPrivate: false } }, { metaData: { id: "2", isPrivate: false } }] }),
    () => new Response("Recording is still processing", { status: 404 }),
    () => ({ callTranscripts: [{ callId: "1", transcript: [{ sentences: [{ start: 0, end: 1, text: "Available" }] }] }] }),
    () => new Response("Recording is still processing", { status: 404 }),
  );
  const result = await pullGong(f.input);
  f.done();
  assert.equal(result.records.find(row => row.id === "1:seller")?.text, "[00:00.000–00:00.001] Available");
  assert.equal(result.records.find(row => row.id === "2")?.fields?.transcriptAvailable, false);
  assert.ok(!result.records.some(row => row.id.startsWith("2:")));
});

test("HTTP rejects unsupported tenant URLs, sanitizes errors, and exposes Retry-After without advancing", async () => {
  const unsafe = fixture({ baseUrl: "https://169.254.169.254" });
  await assert.rejects(pullGong(unsafe.input), /supported HTTPS API origin/);
  unsafe.done();
  const f = fixture({ baseUrl: "https://eu-3.api.gong.io" },
    () => new Response("accessToken=upstream-sensitive", { status: 429, headers: { "Retry-After": "15" } }),
  );
  await assert.rejects(pullGong(f.input), error => {
    assert.ok(error instanceof SourceHttpError);
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterMs, 15_000);
    assert.equal(error.retryable, true);
    assert.doesNotMatch(error.message, /fixture-token|upstream-sensitive/);
    return true;
  });
  f.done();
});
