import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PUBLIC_MARKETING_PATHS, SITE_NAME, SITE_URL, llmsTxt, organizationJsonLd } from "../seo";
import robotsRoute from "../../app/robots";
import sitemapRoute from "../../app/sitemap";

const proxy = readFileSync(new URL("../../proxy.ts", import.meta.url), "utf8");
const layout = readFileSync(new URL("../../app/layout.tsx", import.meta.url), "utf8");
const robots = readFileSync(new URL("../../app/robots.ts", import.meta.url), "utf8");
const sitemap = readFileSync(new URL("../../app/sitemap.ts", import.meta.url), "utf8");

describe("public SEO", () => {
  it("qualifies the product name and publishes crawl files", () => {
    assert.equal(SITE_NAME, "Erota Sales Intelligence");
    assert.equal(SITE_URL, "https://www.erota.io");
    assert.match(layout, /SITE_TITLE/);
    assert.match(layout, /SITE_NAME/);
    assert.match(layout, /metadataBase/);
    assert.match(robots, /sitemap.xml/);
    assert.match(sitemap, /PUBLIC_MARKETING_PATHS/);
    assert.deepEqual([...PUBLIC_MARKETING_PATHS], [
      "/",
      "/pricing",
      "/faq",
      "/about",
      "/security",
      "/privacy",
      "/terms",
      "/ai-sales-roleplay",
      "/meddic-roleplay",
      "/call-review",
      "/for-sales-teams",
      "/for-reps",
      "/compare/hyperbound",
      "/compare/second-nature",
      "/compare/yoodli",
    ]);
  });

  it("keeps crawl files and marketing pages public", () => {
    for (const path of [
      "/pricing",
      "/faq",
      "/about",
      "/security",
      "/ai-sales-roleplay",
      "/meddic-roleplay",
      "/call-review",
      "/for-sales-teams",
      "/for-reps",
      "/compare/hyperbound",
      "/compare/second-nature",
      "/compare/yoodli",
      "/robots.txt",
      "/sitemap.xml",
      "/llms.txt",
    ]) {
      assert.match(proxy, new RegExp(`"${path.replace(".", "\\.")}"`));
    }
  });

  it("allows every sitemap URL without opening the private /me routes", () => {
    const { rules } = robotsRoute();
    const disallow = (Array.isArray(rules) ? rules : [rules]).find((rule) => rule.userAgent === "*")?.disallow;
    assert.ok(Array.isArray(disallow));
    // A plain robots path matches prefixes, not just complete path segments.
    const blocked = (path: string) => disallow.some((rule) =>
      rule.endsWith("$") ? path === rule.slice(0, -1) : path.startsWith(rule),
    );
    for (const { url } of sitemapRoute()) {
      assert.equal(blocked(new URL(url).pathname), false, url);
    }
    for (const path of ["/me", "/me/", "/me/preferences", "/me?tab=profile"]) {
      assert.ok(blocked(path), path);
    }
  });

  it("describes the sales product for search engines and AI retrievers", () => {
    const json = organizationJsonLd();
    const text = llmsTxt();
    assert.equal(json["@graph"][0].name, SITE_NAME);
    assert.match(text, /Erota Sales Intelligence/);
    assert.match(text, /www\.erota\.io/);
    assert.match(text, /adult storytelling product/);
    assert.match(text, /\$55\/seat\/month/);
    assert.match(text, /\/ai-sales-roleplay/);
    assert.match(text, /\/compare\/hyperbound/);
  });
});
