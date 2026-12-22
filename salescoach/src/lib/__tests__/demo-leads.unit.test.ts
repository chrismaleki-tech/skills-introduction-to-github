import assert from "node:assert/strict";
import { createElement } from "react";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DemoRequestsTable } from "../../components/admin/demo-requests-table";
import { demoRequestSummary, describeDemoRequest } from "../demo-leads";
import { GET as leads } from "../../app/api/admin/leads/route";
import { isClerkEnabled } from "../auth-mode";

describe("homepage demo requests", () => {
  it("reads role and team size from the form source string", () => {
    assert.deepEqual(describeDemoRequest("website-team-demo|sales-leader|6-20"), {
      role: "Sales leader",
      teamSize: "6–20 reps",
      channel: "Homepage form",
    });
    assert.deepEqual(describeDemoRequest("website-team-demo|enablement|51+"), {
      role: "Sales enablement",
      teamSize: "51+ reps",
      channel: "Homepage form",
    });
    assert.deepEqual(describeDemoRequest("website-team-demo|frontline-manager|1-5"), {
      role: "Frontline manager",
      teamSize: "1–5 reps",
      channel: "Homepage form",
    });
  });

  it("says when the visible list is shorter than the full homepage count", () => {
    assert.equal(
      demoRequestSummary(200, 200),
      "200 from the homepage form, newest first. Stored in the same database as the rest of this dashboard.",
    );
    assert.equal(
      demoRequestSummary(200, 240),
      "Showing 200 of 240 homepage form submissions, newest first. Older requests remain in the database.",
    );
  });

  it("keeps an unrecognized source from being shown as a role", () => {
    assert.deepEqual(describeDemoRequest("website"), {
      role: "—",
      teamSize: "—",
      channel: "website",
    });
    assert.deepEqual(describeDemoRequest("website-team-demo|custom|99"), {
      role: "custom",
      teamSize: "99",
      channel: "Homepage form",
    });
  });

  it("renders the form fields in the dashboard table", () => {
    const html = renderToStaticMarkup(
      createElement(DemoRequestsTable, {
        rows: [
          {
            id: "lead_1",
            createdAt: new Date("2026-12-06T23:40:00Z"),
            name: "Ada Lovelace",
            email: "ada@example.com",
            company: "Analytical Engines",
            role: "Sales leader",
            teamSize: "6–20 reps",
            channel: "Homepage form",
          },
        ],
      }),
    );
    assert.match(html, /Ada Lovelace/);
    assert.match(html, /mailto:ada@example.com/);
    assert.match(html, /Analytical Engines/);
    assert.match(html, /Sales leader/);
    assert.match(html, /6–20 reps/);
    assert.match(html, /Homepage form/);
    assert.match(html, /Dec 6, 2026/);
  });

  it("does not list requests when Clerk is off", async () => {
    if (isClerkEnabled()) return;
    const response = await leads();
    assert.equal(response.status, 503);
    const payload = (await response.json()) as { error?: string };
    assert.match(payload.error ?? "", /Clerk/);
  });
});
