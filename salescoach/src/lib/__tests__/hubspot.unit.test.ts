import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { isHubspotOwner, memoryHubspotLinkStore } from "../hubspot-link";
import {
  chooseOpenStage,
  choosePipeline,
  contactProperties,
  dealProperties,
  HubspotRequestError,
  placementFromPipelines,
  splitPersonName,
  signupContactProperties,
  subscriptionContactProperties,
  syncLeadToHubSpot,
  syncSignupToHubSpot,
  syncSubscriptionToHubSpot,
} from "../hubspot";

const lead = {
  id: "lead_1",
  name: "Ada Lovelace",
  email: "ada@analytical.example",
  company: "Analytical Engines",
  source: "website-team-demo|sales-leader|6-20",
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function restore(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

describe("hubspot lead sync", () => {
  const previousToken = process.env.HUBSPOT_ACCESS_TOKEN;
  const previousPipeline = process.env.HUBSPOT_PIPELINE_ID;
  const previousStage = process.env.HUBSPOT_DEAL_STAGE_ID;

  afterEach(() => {
    restore("HUBSPOT_ACCESS_TOKEN", previousToken);
    restore("HUBSPOT_PIPELINE_ID", previousPipeline);
    restore("HUBSPOT_DEAL_STAGE_ID", previousStage);
  });

  it("builds a contact and a deal from a homepage demo request", () => {
    assert.deepEqual(splitPersonName("Ada Lovelace"), { firstname: "Ada", lastname: "Lovelace" });
    assert.deepEqual(splitPersonName("Ada"), { firstname: "Ada", lastname: "" });
    const contact = contactProperties(lead, true);
    assert.equal(contact.jobtitle, "Sales leader");
    assert.equal(contact.lifecyclestage, "lead");
    assert.equal(contact.company, "Analytical Engines");
    assert.equal(contactProperties(lead, false).lifecyclestage, undefined);
    const deal = dealProperties(lead, "default", "appointmentscheduled");
    assert.equal(deal.dealname, "Analytical Engines — Ada Lovelace");
    assert.match(deal.description, /Role: Sales leader/);
    assert.match(deal.description, /Team size: 6–20 reps/);
    assert.equal(deal.pipeline, "default");
    assert.equal(deal.dealstage, "appointmentscheduled");
  });

  it("uses the default pipeline's first open stage", () => {
    const pipeline = choosePipeline([
      { id: "custom", stages: [{ id: "late", displayOrder: 2 }] },
      {
        id: "default",
        stages: [
          { id: "closed", displayOrder: 1, metadata: { isClosed: "true" } },
          { id: "new", displayOrder: 0, metadata: { isClosed: "false" } },
        ],
      },
    ]);
    assert.equal(pipeline.id, "default");
    assert.equal(chooseOpenStage(pipeline), "new");
    assert.throws(() => choosePipeline([{ id: "custom" }], "missing"), /not found/);
    assert.deepEqual(
      placementFromPipelines(
        [
          { id: "default", stages: [{ id: "appointmentscheduled", displayOrder: 0 }] },
          { id: "custom", stages: [{ id: "new-demo", displayOrder: 0 }] },
        ],
        undefined,
        "new-demo",
      ),
      { pipelineId: "custom", stageId: "new-demo" },
    );
    assert.throws(
      () => placementFromPipelines([{ id: "default", stages: [{ id: "appointmentscheduled" }] }], "default", "new-demo"),
      /not in pipeline/,
    );
  });

  it("creates a HubSpot contact for a new account and no deal", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-test";
    const calls: { method: string; path: string; body: { properties?: Record<string, string> } | null }[] = [];
    const result = await syncSignupToHubSpot({ email: "Ada@Analytical.example", name: "Ada Lovelace" }, async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as { properties?: Record<string, string> }) : null;
      calls.push({ method, path: url.pathname, body });
      if (method === "POST" && url.pathname === "/crm/v3/objects/contacts") return jsonResponse(201, { id: "contact_signup" });
      return jsonResponse(500, { message: `unexpected ${method} ${url.pathname}` });
    });
    assert.deepEqual(result, { status: "synced", contactId: "contact_signup", created: true });
    assert.deepEqual(calls[0]?.body?.properties, signupContactProperties(
      { email: "ada@analytical.example", name: "Ada Lovelace" },
      true,
    ));
    assert.equal(calls.some((call) => call.path.includes("/deals")), false);
  });

  it("updates an existing signup contact without moving its lifecycle", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-test";
    const result = await syncSignupToHubSpot({ email: "ada@analytical.example", name: "Ada Lovelace" }, async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      if (method === "POST") return jsonResponse(409, { message: "Contact already exists. Existing ID: 42" });
      if (method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as { properties: Record<string, string> };
        assert.equal(body.properties.lifecyclestage, undefined);
        assert.equal(body.properties.company, undefined);
        assert.equal(url.searchParams.get("idProperty"), "email");
        return jsonResponse(200, { id: "contact_42" });
      }
      return jsonResponse(500, { message: `unexpected ${method} ${url.pathname}` });
    });
    assert.deepEqual(result, { status: "synced", contactId: "contact_42", created: false });
  });

  it("marks a paid subscriber as a customer and does not open a deal", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-test";
    const calls: { method: string; path: string; body: { properties?: Record<string, string> } | null }[] = [];
    const result = await syncSubscriptionToHubSpot(
      { email: "Ada@Analytical.example", name: "Ada Lovelace" },
      async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as { properties?: Record<string, string> }) : null;
        calls.push({ method, path: url.pathname, body });
        if (method === "POST" && url.pathname === "/crm/v3/objects/contacts") {
          return jsonResponse(409, { message: "Contact already exists. Existing ID: 42" });
        }
        if (method === "PATCH") return jsonResponse(200, { id: "contact_42" });
        return jsonResponse(500, { message: `unexpected ${method} ${url.pathname}` });
      },
    );
    assert.deepEqual(result, { status: "synced", contactId: "contact_42", created: false });
    const patch = calls.find((call) => call.method === "PATCH");
    assert.deepEqual(
      patch?.body?.properties,
      subscriptionContactProperties({ email: "ada@analytical.example", name: "Ada Lovelace" }),
    );
    assert.equal(patch?.body?.properties?.lifecyclestage, "customer");
    assert.equal(calls.some((call) => call.path.includes("/deals")), false);
  });

  it("skips HubSpot when the token is unset", async () => {
    delete process.env.HUBSPOT_ACCESS_TOKEN;
    let called = false;
    const result = await syncLeadToHubSpot(lead, async () => {
      called = true;
      return jsonResponse(500, {});
    }, memoryHubspotLinkStore());
    assert.equal(result.status, "skipped");
    assert.equal(called, false);
  });

  it("creates a contact, company, and deal in the first open stage", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-test";
    delete process.env.HUBSPOT_PIPELINE_ID;
    delete process.env.HUBSPOT_DEAL_STAGE_ID;
    const calls: { method: string; path: string; body: { properties?: Record<string, string> } | null }[] = [];
    const result = await syncLeadToHubSpot(lead, async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = init?.body
        ? (JSON.parse(String(init.body)) as { properties?: Record<string, string> })
        : null;
      calls.push({ method, path: url.pathname, body });
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer pat-test");
      if (method === "GET" && url.pathname === "/crm/v3/pipelines/deals") {
        return jsonResponse(200, {
          results: [
            {
              id: "default",
              stages: [{ id: "new-lead", displayOrder: 0, metadata: { isClosed: "false" } }],
            },
          ],
        });
      }
      if (method === "POST" && url.pathname === "/crm/v3/objects/contacts") return jsonResponse(201, { id: "contact_1" });
      if (method === "POST" && url.pathname === "/crm/v3/objects/companies/search") {
        return jsonResponse(200, { results: [] });
      }
      if (method === "POST" && url.pathname === "/crm/v3/objects/companies") return jsonResponse(201, { id: "company_1" });
      if (method === "POST" && url.pathname === "/crm/v3/objects/deals/search") return jsonResponse(200, { results: [] });
      if (method === "POST" && url.pathname === "/crm/v3/objects/deals") return jsonResponse(201, { id: "deal_1" });
      if (method === "PUT") return jsonResponse(200, {});
      return jsonResponse(500, { message: `unexpected ${method} ${url.pathname}` });
    }, memoryHubspotLinkStore());

    assert.deepEqual(result, {
      status: "synced",
      contactId: "contact_1",
      companyId: "company_1",
      dealId: "deal_1",
      createdDeal: true,
    });
    const deal = calls.find((call) => call.method === "POST" && call.path === "/crm/v3/objects/deals");
    assert.equal(deal?.body?.properties?.dealstage, "new-lead");
    assert.equal(deal?.body?.properties?.pipeline, "default");
    assert.deepEqual(
      calls
        .filter((call) => call.method === "PUT")
        .map((call) => call.path)
        .sort(),
      [
        "/crm/v4/objects/contacts/contact_1/associations/default/companies/company_1",
        "/crm/v4/objects/deals/deal_1/associations/default/companies/company_1",
        "/crm/v4/objects/deals/deal_1/associations/default/contacts/contact_1",
      ],
    );
  });

  it("updates an existing contact and keeps the open deal", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-test";
    process.env.HUBSPOT_PIPELINE_ID = "pipe_1";
    process.env.HUBSPOT_DEAL_STAGE_ID = "stage_1";
    const calls: string[] = [];
    const result = await syncLeadToHubSpot(lead, async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url.pathname}`);
      if (method === "GET" && url.pathname === "/crm/v3/pipelines/deals") {
        return jsonResponse(200, { results: [{ id: "pipe_1", stages: [{ id: "stage_1", displayOrder: 0 }] }] });
      }
      if (method === "POST" && url.pathname === "/crm/v3/objects/contacts") {
        return jsonResponse(409, { message: "Contact already exists. Existing ID: 99" });
      }
      if (method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as { properties: Record<string, string> };
        assert.equal(body.properties.lifecyclestage, undefined);
        assert.equal(url.searchParams.get("idProperty"), "email");
        return jsonResponse(200, { id: "contact_9" });
      }
      if (url.pathname === "/crm/v3/objects/companies/search") return jsonResponse(200, { results: [{ id: "company_9" }] });
      if (url.pathname === "/crm/v3/objects/deals/search") return jsonResponse(200, { results: [{ id: "deal_9" }] });
      if (method === "PUT") return jsonResponse(200, {});
      return jsonResponse(500, { message: `unexpected ${method} ${url.pathname}` });
    }, memoryHubspotLinkStore());
    assert.deepEqual(result, {
      status: "synced",
      contactId: "contact_9",
      companyId: "company_9",
      dealId: "deal_9",
      createdDeal: false,
    });
    assert.equal(calls.includes("POST /crm/v3/objects/deals"), false);
    assert.equal(calls.includes("GET /crm/v3/pipelines/deals"), true);
  });

  it("opens one deal when two submissions overlap", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-test";
    process.env.HUBSPOT_PIPELINE_ID = "pipe_1";
    process.env.HUBSPOT_DEAL_STAGE_ID = "stage_1";
    const links = memoryHubspotLinkStore();
    let deals = 0;
    let companies = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      if (method === "GET" && url.pathname === "/crm/v3/pipelines/deals") {
        return jsonResponse(200, { results: [{ id: "pipe_1", stages: [{ id: "stage_1", displayOrder: 0 }] }] });
      }
      if (method === "GET" && url.pathname.startsWith("/crm/v3/objects/deals/")) {
        return jsonResponse(200, { properties: { hs_is_closed: "false" } });
      }
      if (method === "POST" && url.pathname === "/crm/v3/objects/contacts") return jsonResponse(201, { id: "contact_1" });
      if (method === "POST" && url.pathname === "/crm/v3/objects/companies/search") return jsonResponse(200, { results: [] });
      if (method === "POST" && url.pathname === "/crm/v3/objects/companies") {
        companies += 1;
        return jsonResponse(201, { id: "company_1" });
      }
      if (method === "POST" && url.pathname === "/crm/v3/objects/deals/search") return jsonResponse(200, { results: [] });
      if (method === "POST" && url.pathname === "/crm/v3/objects/deals") {
        deals += 1;
        return jsonResponse(201, { id: "deal_1" });
      }
      if (method === "PUT") return jsonResponse(200, {});
      return jsonResponse(500, { message: `unexpected ${method} ${url.pathname}` });
    };
    const [first, second] = await Promise.all([
      syncLeadToHubSpot(lead, fetchImpl, links),
      syncLeadToHubSpot(lead, fetchImpl, links),
    ]);
    assert.equal(first.status, "synced");
    assert.equal(second.status, "synced");
    if (first.status === "synced" && second.status === "synced") {
      assert.equal(first.dealId, second.dealId);
      assert.equal(first.companyId, second.companyId);
    }
    assert.equal(deals, 1);
    assert.equal(companies, 1);
  });

  it("opens a new deal when the saved one is closed", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-test";
    process.env.HUBSPOT_PIPELINE_ID = "pipe_1";
    process.env.HUBSPOT_DEAL_STAGE_ID = "stage_1";
    const links = memoryHubspotLinkStore();
    let createdDeals = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      if (method === "GET" && url.pathname === "/crm/v3/pipelines/deals") {
        return jsonResponse(200, { results: [{ id: "pipe_1", stages: [{ id: "stage_1", displayOrder: 0 }] }] });
      }
      if (method === "GET" && url.pathname.startsWith("/crm/v3/objects/deals/")) {
        const closed = url.pathname.endsWith("/deal_1");
        return jsonResponse(closed ? 200 : 404, closed ? { properties: { hs_is_closed: "true" } } : { message: "not found" });
      }
      if (method === "POST" && url.pathname === "/crm/v3/objects/contacts") return jsonResponse(201, { id: "contact_1" });
      if (method === "POST" && url.pathname === "/crm/v3/objects/companies/search") return jsonResponse(200, { results: [{ id: "company_1" }] });
      if (method === "POST" && url.pathname === "/crm/v3/objects/deals/search") return jsonResponse(200, { results: [] });
      if (method === "POST" && url.pathname === "/crm/v3/objects/deals") {
        createdDeals += 1;
        return jsonResponse(201, { id: createdDeals === 1 ? "deal_1" : "deal_2" });
      }
      if (method === "PUT") return jsonResponse(200, {});
      return jsonResponse(500, { message: `unexpected ${method} ${url.pathname}` });
    };
    const first = await syncLeadToHubSpot(lead, fetchImpl, links);
    const second = await syncLeadToHubSpot(lead, fetchImpl, links);
    assert.equal(first.status, "synced");
    assert.equal(second.status, "synced");
    if (first.status === "synced" && second.status === "synced") {
      assert.equal(first.dealId, "deal_1");
      assert.equal(second.dealId, "deal_2");
      assert.equal(second.createdDeal, true);
    }
  });

  it("shares one replacement when two submissions reopen a closed deal", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-test";
    process.env.HUBSPOT_PIPELINE_ID = "pipe_1";
    process.env.HUBSPOT_DEAL_STAGE_ID = "stage_1";
    const links = memoryHubspotLinkStore();
    let createdDeals = 0;
    let sawClosed = 0;
    let releaseClosed = () => {};
    const bothSawClosed = new Promise<void>((resolve) => {
      releaseClosed = resolve;
    });
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      if (method === "GET" && url.pathname === "/crm/v3/pipelines/deals") {
        return jsonResponse(200, { results: [{ id: "pipe_1", stages: [{ id: "stage_1", displayOrder: 0 }] }] });
      }
      if (method === "GET" && url.pathname.startsWith("/crm/v3/objects/deals/")) {
        if (url.pathname.endsWith("/deal_1")) {
          sawClosed += 1;
          if (sawClosed === 2) releaseClosed();
          await bothSawClosed;
          return jsonResponse(200, { properties: { hs_is_closed: "true" } });
        }
        return jsonResponse(200, { properties: { hs_is_closed: "false" } });
      }
      if (method === "POST" && url.pathname === "/crm/v3/objects/contacts") return jsonResponse(201, { id: "contact_1" });
      if (method === "POST" && url.pathname === "/crm/v3/objects/companies/search") return jsonResponse(200, { results: [{ id: "company_1" }] });
      if (method === "POST" && url.pathname === "/crm/v3/objects/deals/search") return jsonResponse(200, { results: [] });
      if (method === "POST" && url.pathname === "/crm/v3/objects/deals") {
        createdDeals += 1;
        return jsonResponse(201, { id: createdDeals === 1 ? "deal_1" : "deal_2" });
      }
      if (method === "PUT") return jsonResponse(200, {});
      return jsonResponse(500, { message: `unexpected ${method} ${url.pathname}` });
    };
    const first = await syncLeadToHubSpot(lead, fetchImpl, links);
    const [second, third] = await Promise.all([
      syncLeadToHubSpot(lead, fetchImpl, links),
      syncLeadToHubSpot(lead, fetchImpl, links),
    ]);
    assert.equal(first.status, "synced");
    assert.equal(second.status, "synced");
    assert.equal(third.status, "synced");
    if (first.status === "synced" && second.status === "synced" && third.status === "synced") {
      assert.equal(first.dealId, "deal_1");
      assert.equal(second.dealId, "deal_2");
      assert.equal(third.dealId, "deal_2");
    }
    assert.equal(createdDeals, 2);
    assert.equal(sawClosed, 2);
  });

  it("does not let an older claim release delete a newer one", async () => {
    const links = memoryHubspotLinkStore();
    const first = await links.claim("deal:pipe:ada");
    assert.equal(isHubspotOwner(first), true);
    if (!isHubspotOwner(first)) return;
    await links.release("deal:pipe:ada", first.claimId);
    const second = await links.claim("deal:pipe:ada");
    assert.equal(isHubspotOwner(second), true);
    if (!isHubspotOwner(second)) return;
    await links.release("deal:pipe:ada", first.claimId);
    await links.complete("deal:pipe:ada", second.claimId, { dealId: "deal_2" });
    const saved = await links.claim("deal:pipe:ada");
    assert.equal(isHubspotOwner(saved), false);
    if (!isHubspotOwner(saved)) assert.equal(saved.dealId, "deal_2");
  });

  it("keeps the access token out of a failed request error", async () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "pat-secret-value";
    process.env.HUBSPOT_PIPELINE_ID = "pipe_1";
    process.env.HUBSPOT_DEAL_STAGE_ID = "stage_1";
    await assert.rejects(
      () =>
        syncLeadToHubSpot(
          lead,
          async () => jsonResponse(401, { message: "Authentication credentials not found" }),
          memoryHubspotLinkStore(),
        ),
      (error: unknown) => {
        assert.ok(error instanceof HubspotRequestError);
        assert.equal(error.status, 401);
        assert.equal(error.message.includes("pat-secret-value"), false);
        return true;
      },
    );
  });
});
