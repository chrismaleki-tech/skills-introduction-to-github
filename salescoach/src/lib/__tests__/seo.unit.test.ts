import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  COMPANY_LINKEDIN, PUBLIC_MARKETING_PATHS, SITE_NAME, SITE_URL,
  llmsTxt, marketingMetadata, organizationJsonLd,
} from "../seo";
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
    assert.deepEqual(json["@graph"][0].sameAs, [COMPANY_LINKEDIN]);
    assert.match(text, /Erota Sales Intelligence/);
    assert.match(text, /www\.erota\.io/);
    assert.ok(text.includes(COMPANY_LINKEDIN));
    assert.match(text, /\$55\/seat\/month/);
    assert.match(text, /\/ai-sales-roleplay/);
    assert.match(text, /\/compare\/hyperbound/);
  });

  it("keeps social previews on the canonical page with exactly one brand name", () => {
    for (const [title, canonical] of [["Pricing", "/pricing"], [`${SITE_NAME} vs Hyperbound`, "/compare/hyperbound"]]) {
      const page = marketingMetadata({ title, description: "Page summary", alternates: { canonical } });
      assert.equal(page.openGraph?.url, page.alternates?.canonical);
      assert.equal(page.openGraph?.url, canonical);
      assert.equal(page.openGraph?.title, page.twitter?.title);
      assert.equal(String(page.openGraph?.title).split(SITE_NAME).length, 2);
      assert.equal(page.twitter?.description, page.description);
      assert.deepEqual(page.openGraph?.images, [`${SITE_URL}/opengraph-image.png`]);
      assert.deepEqual(page.twitter?.images, [`${SITE_URL}/twitter-image.png`]);
    }
  });

  it("links every comparison from the AI sales role-play guide", () => {
    const guide = readFileSync(new URL("../../app/(marketing)/ai-sales-roleplay/page.tsx", import.meta.url), "utf8");
    for (const path of PUBLIC_MARKETING_PATHS.filter((path) => path.startsWith("/compare/"))) {
      assert.ok(guide.includes(`href="${path}"`), path);
    }
  });
});
