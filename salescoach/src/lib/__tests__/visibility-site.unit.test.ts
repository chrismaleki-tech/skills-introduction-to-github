import assert from "node:assert/strict";
import { it } from "node:test";
import { absoluteUrl, PUBLIC_MARKETING_PATHS, SITE_NAME, SITE_URL } from "../seo";
import { inspectSite } from "../visibility/site";

const rules = `User-agent: *
Allow: /
Disallow: /me$
Disallow: /me/
Disallow: /me?
Disallow: /home
Sitemap: ${SITE_URL}/sitemap.xml`;

function site(overrides: Record<string, string | Response> = {}) {
  const paths = PUBLIC_MARKETING_PATHS;
  const sitemap = paths.map((path) => `<url><loc>${absoluteUrl(path)}</loc></url>`).join("");
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url.href);
    assert.equal(init?.redirect, "manual");
    const body = overrides[url.pathname];
    if (body !== undefined) return typeof body === "string" ? new Response(body) : body;
    if (url.pathname === "/robots.txt") return new Response(rules);
    if (url.pathname === "/sitemap.xml") return new Response(`<urlset>${sitemap}</urlset>`);
    if (url.pathname === "/llms.txt") return new Response(SITE_NAME);
    const links = paths.filter((p) => url.pathname === "/" ? !p.startsWith("/compare/") :
      url.pathname === "/ai-sales-roleplay" && p.startsWith("/compare/"));
    const canonical = absoluteUrl(url.pathname);
    return new Response(`<title>${SITE_NAME}</title><meta name="description" content="Product">
      <link href="${canonical}" rel="canonical"><meta property="og:url" content="${canonical}">
      <meta property="og:title" content="${SITE_NAME}"><meta name="twitter:title" content="${SITE_NAME}">
      <meta property="og:image" content="/og.png"><meta name="twitter:image" content="/twitter.png">
      ${links.map((p) => `<a href="${p}#learn">learn</a>`).join("")}`);
  };
  return { fetcher, calls };
}

it("follows the home → role-play → comparisons path and distinguishes /me from /meddic", async () => {
  const result = await inspectSite(site().fetcher);
  assert.equal(result.status, "ok");
  assert.equal(result.sitemapCount, PUBLIC_MARKETING_PATHS.length);
});

it("reports individual crawl, HTTP and indexing failures without losing healthy pages", async () => {
  const { fetcher, calls } = site({
    "/robots.txt": rules.replace("/me$", "/me"),
    "/ai-sales-roleplay": new Response(null, { status: 302, headers: { location: "https://other.invalid/" } }),
    "/pricing": new Response("<meta content='noindex' name='robots'>", { headers: { "X-Robots-Tag": "none" } }),
    "/sitemap.xml": "<urlset><url><loc>https://other.invalid/</loc></url></urlset>",
  });
  const result = await inspectSite(fetcher);
  const problems = (path: string) => result.pages.find((p) => p.path === path)!.issues.join(", ");
  assert.equal(result.status, "error");
  assert.match(problems("/meddic-roleplay"), /Blocked by robots.txt for Googlebot/);
  assert.match(problems("/ai-sales-roleplay"), /HTTP 302/);
  assert.match(problems("/compare/yoodli"), /No link path/);
  assert.match(problems("/pricing"), /noindex HTTP header, noindex meta tag, Missing or conflicting canonical/);
  assert.equal(problems("/faq"), "Missing from sitemap");
  assert.ok(calls.every((url) => url.startsWith(`${SITE_URL}/`)));
});

it("does not turn inaccessible robots or malformed XML into an all-clear", async () => {
  const result = await inspectSite(site({
    "/robots.txt": new Response(null, { status: 503 }),
    "/sitemap.xml": "<urlset>",
  }).fetcher);
  assert.equal(result.status, "error");
  assert.equal(result.sitemapCount, null);
  assert.equal(result.issues.length, 2);
});
