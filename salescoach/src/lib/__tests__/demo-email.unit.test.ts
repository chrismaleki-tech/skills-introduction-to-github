import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { demoBookingUrl, demoRequestMessage, sendDemoRequestEmail } from "../demo-email";

function restore(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

describe("demo booking email", () => {
  const previousKey = process.env.RESEND_API_KEY;
  const previousUrl = process.env.DEMO_BOOKING_URL;
  const previousFrom = process.env.DEMO_FROM_EMAIL;
  const previousReply = process.env.DEMO_REPLY_TO;

  afterEach(() => {
    restore("RESEND_API_KEY", previousKey);
    restore("DEMO_BOOKING_URL", previousUrl);
    restore("DEMO_FROM_EMAIL", previousFrom);
    restore("DEMO_REPLY_TO", previousReply);
  });

  it("accepts only an https booking page", () => {
    assert.equal(demoBookingUrl("http://calendar.google.com/book"), null);
    assert.equal(demoBookingUrl("not a url"), null);
    assert.equal(
      demoBookingUrl("https://calendar.app.google/abc"),
      "https://calendar.app.google/abc",
    );
    assert.equal(
      demoBookingUrl(' "https://calendar.app.google/abc" '),
      "https://calendar.app.google/abc",
    );
  });

  it("asks the person to pick a time and includes the booking link", () => {
    const message = demoRequestMessage("Ada Lovelace", "https://calendar.app.google/abc");
    assert.equal(message.subject, "Pick a time for your Erota demo");
    assert.match(message.text, /^Hi Ada,/);
    assert.match(message.text, /https:\/\/calendar\.app\.google\/abc/);
  });

  it("skips the send when the key or the booking page is missing", async () => {
    delete process.env.RESEND_API_KEY;
    process.env.DEMO_BOOKING_URL = "https://calendar.app.google/abc";
    const skipped = await sendDemoRequestEmail({ name: "Ada", email: "ada@analytical.example" }, async () => {
      throw new Error("should not send");
    });
    assert.deepEqual(skipped, { status: "skipped" });

    process.env.RESEND_API_KEY = "re_test";
    process.env.DEMO_BOOKING_URL = "javascript:alert(1)";
    const blocked = await sendDemoRequestEmail({ name: "Ada", email: "ada@analytical.example" }, async () => {
      throw new Error("should not send");
    });
    assert.deepEqual(blocked, { status: "skipped" });
  });

  it("sends the booking link through Resend and does not put the key in the body", async () => {
    process.env.RESEND_API_KEY = "re_test";
    process.env.DEMO_BOOKING_URL = "https://calendar.app.google/abc";
    process.env.DEMO_FROM_EMAIL = "Erota <hello@notifications.erota.io>";
    process.env.DEMO_REPLY_TO = "johnny.davis@erota.io";

    let sent: { url: string; init: RequestInit } | null = null;
    const result = await sendDemoRequestEmail({ name: "Ada Lovelace", email: "ada@analytical.example" }, async (url, init) => {
      sent = { url: String(url), init: init ?? {} };
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    });

    assert.deepEqual(result, { status: "sent", bookingUrl: "https://calendar.app.google/abc" });
    assert.ok(sent);
    const request = sent as { url: string; init: RequestInit };
    assert.equal(request.url, "https://api.resend.com/emails");
    assert.equal((request.init.headers as Record<string, string>).authorization, "Bearer re_test");
    const body = JSON.parse(String(request.init.body));
    assert.equal(body.from, "Erota <hello@notifications.erota.io>");
    assert.deepEqual(body.to, ["ada@analytical.example"]);
    assert.equal(body.reply_to, "johnny.davis@erota.io");
    assert.equal(body.subject, "Pick a time for your Erota demo");
    assert.match(body.text, /https:\/\/calendar\.app\.google\/abc/);
    assert.equal(JSON.stringify(body).includes("re_test"), false);
  });
});
