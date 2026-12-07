import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const tag = readFileSync(new URL("../google-tag.ts", import.meta.url), "utf8");
const layout = readFileSync(new URL("../../app/layout.tsx", import.meta.url), "utf8");

describe("Google tag", () => {
  it("installs the single tag Google Ads provided, in the root layout", () => {
    assert.match(tag, /export const GOOGLE_TAG_ID = "GTM-PXZHJSWD"/);
    assert.match(tag, /https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=\$\{GOOGLE_TAG_ID\}/);
    assert.match(tag, /gtag\('js', new Date\(\)\);/);
    assert.equal(tag.split("function gtag").length, 2);

    assert.equal(layout.split("GOOGLE_TAG_SRC").length, 3);
    assert.equal(layout.split("GOOGLE_TAG_INLINE").length, 3);
    assert.equal(layout.includes("<Script"), true);
    assert.equal(layout.includes("GTM-"), false);
  });
});
