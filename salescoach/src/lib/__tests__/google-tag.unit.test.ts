import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const tag = readFileSync(new URL("../google-tag.ts", import.meta.url), "utf8");
const marketing = readFileSync(new URL("../../app/(marketing)/layout.tsx", import.meta.url), "utf8");
const loader = readFileSync(new URL("../../components/marketing/google-tag.tsx", import.meta.url), "utf8");
const root = readFileSync(new URL("../../app/layout.tsx", import.meta.url), "utf8");
const app = readFileSync(new URL("../../app/(app)/layout.tsx", import.meta.url), "utf8");
const admin = readFileSync(new URL("../../app/admin/(console)/layout.tsx", import.meta.url), "utf8");

describe("Google tag", () => {
  it("installs the single tag Google Ads provided, only on the public website after consent", () => {
    assert.match(tag, /export const GOOGLE_TAG_ID = "GTM-PXZHJSWD"/);
    assert.match(tag, /https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=\$\{GOOGLE_TAG_ID\}/);
    assert.match(tag, /gtag\('js', new Date\(\)\);/);
    assert.match(tag, /export const GOOGLE_ANALYTICS_ID = "G-D3DGFB0V5S"/);
    assert.match(tag, /gtag\('config', '\$\{GOOGLE_ANALYTICS_ID\}'\);/);
    assert.equal(tag.split("function gtag").length, 2);

    assert.match(marketing, /GoogleTag/);
    assert.equal(marketing.includes("GOOGLE_TAG_SRC"), false);
    assert.equal(marketing.includes("GOOGLE_TAG_INLINE"), false);
    assert.equal(marketing.includes("GTM-"), false);
    assert.match(loader, /COOKIE_CONSENT_KEY/);
    assert.match(loader, /=== "accepted"/);
    assert.match(loader, /GOOGLE_TAG_SRC/);
    assert.match(loader, /GOOGLE_TAG_INLINE/);

    for (const source of [root, app, admin]) {
      assert.equal(source.includes("GOOGLE_TAG"), false);
      assert.equal(source.includes("googletagmanager"), false);
    }
  });
});
