import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  dueTrialEmail,
  trialEmailMessage,
  trialUnsubscribeToken,
  trialUnsubscribeValid,
} from "../trial-email";

const created = new Date("2026-12-01T00:00:00Z");

function atDay(day: number) {
  return new Date(created.getTime() + day * 24 * 60 * 60 * 1000);
}

describe("trial email sequence", () => {
  const previousSecret = process.env.OPS_SECRET;
  const previousUrl = process.env.NEXT_PUBLIC_APP_URL;

  afterEach(() => {
    if (previousSecret === undefined) delete process.env.OPS_SECRET;
    else process.env.OPS_SECRET = previousSecret;
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = previousUrl;
  });

  it("waits for the welcome, then nudges on day 3 and closes on day 11", () => {
    assert.equal(
      dueTrialEmail({ createdAt: created, now: atDay(4), planStatus: "trialing", sent: [], optedOut: false }),
      null,
    );
    assert.equal(
      dueTrialEmail({
        createdAt: created,
        now: atDay(2),
        planStatus: "trialing",
        sent: ["welcome"],
        optedOut: false,
      }),
      null,
    );
    assert.equal(
      dueTrialEmail({
        createdAt: created,
        now: atDay(3),
        planStatus: "trialing",
        sent: ["welcome"],
        optedOut: false,
      }),
      "nudge",
    );
    assert.equal(
      dueTrialEmail({
        createdAt: created,
        now: atDay(11),
        planStatus: "trialing",
        sent: ["welcome"],
        optedOut: false,
      }),
      "close",
    );
    assert.equal(
      dueTrialEmail({
        createdAt: created,
        now: atDay(11),
        planStatus: "active",
        sent: ["welcome"],
        optedOut: false,
      }),
      null,
    );
    assert.equal(
      dueTrialEmail({
        createdAt: created,
        now: atDay(4),
        planStatus: "trialing",
        sent: ["welcome"],
        optedOut: true,
      }),
      null,
    );
  });

  it("asks a new trial to keep the workspace and includes a matching unsubscribe link", () => {
    process.env.OPS_SECRET = "test-secret";
    process.env.NEXT_PUBLIC_APP_URL = "https://www.erota.io";
    const message = trialEmailMessage({
      kind: "welcome",
      name: "Ada Lovelace",
      email: "Ada@Analytical.example",
      createdAt: created,
      trialEndsAt: atDay(14),
    });
    assert.equal(message.subject, "Your Erota trial is ready");
    assert.match(message.text, /^Hi Ada,/);
    assert.match(message.text, /up to 5 seats, 30 shared role-play minutes, and 2 shared call-review hours/);
    assert.match(message.text, /Start with a quick practice call here:\nhttps:\/\/www\.erota\.io/);
    assert.match(message.text, /Johnny Davis\nErota\n\nStop these notes:/);
    const token = trialUnsubscribeToken("ada@analytical.example");
    assert.match(message.text, new RegExp(`token=${token}`));
    assert.equal(trialUnsubscribeValid("ada@analytical.example", token), true);
    assert.equal(trialUnsubscribeValid("ada@analytical.example", "nope"), false);
  });

  it("names the trial end date in the close note", () => {
    process.env.OPS_SECRET = "test-secret";
    process.env.NEXT_PUBLIC_APP_URL = "https://www.erota.io";
    const message = trialEmailMessage({
      kind: "close",
      name: "Ada",
      email: "ada@analytical.example",
      createdAt: created,
      trialEndsAt: new Date("2026-12-15T00:00:00Z"),
    });
    assert.match(message.subject, /ends soon/);
    assert.match(message.text, /wraps up soon \(on December 15\)/);
    assert.match(message.text, /https:\/\/www\.erota\.io\/billing/);
  });
});
