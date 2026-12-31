import { parse, type DefaultTreeAdapterTypes } from "parse5";
import robotsParser from "robots-parser";
import { SaxesParser } from "saxes";
import { absoluteUrl, PUBLIC_MARKETING_PATHS, SITE_NAME, SITE_URL } from "../seo";

function sitemapUrls(xml: string) {
  const urls: string[] = [];
  const parser = new SaxesParser({ xmlns: true });
  let value = "";
  parser.on("opentag", () => { value = ""; });
  parser.on("text", (text) => { value += text; });
  parser.on("closetag", (tag) => {
    if (tag.local === "loc") urls.push(value.trim());
  });
  parser.write(xml).close();
  return urls;
}

function inspectHtml(html: string, url: string, issues: string[]) {
  const links = new Set<string>();
  const canonical: string[] = [];
  const meta = new Map<string, string>();
  let title = "";
  function visit(node: DefaultTreeAdapterTypes.ParentNode) {
    for (const child of node.childNodes) {
      if (!("tagName" in child)) continue;
      const attr = Object.fromEntries(child.attrs.map(({ name, value }) => [name, value]));
      if (child.tagName === "title") {
        title = child.childNodes.map((n) => "value" in n ? n.value : "").join("").trim();
      }
      if (child.tagName === "meta") {
        const key = (attr.property || attr.name || "").toLowerCase();
        const content = attr.content || "";
        if (["robots", "googlebot"].includes(key) && /\b(noindex|none)\b/i.test(content)) {
          issues.push("noindex meta tag");
        }
        meta.set(key, content);
      }
      if (child.tagName === "link" && attr.rel === "canonical") canonical.push(attr.href);
      if (child.tagName === "a" && attr.href) {
        const link = URL.parse(attr.href, url);
        if (link?.origin === SITE_URL) links.add(link.pathname);
      }
      visit(child);
    }
  }
  visit(parse(html));
  if (canonical.length !== 1 || canonical[0] !== url) issues.push("Missing or conflicting canonical");
  if (!title.includes(SITE_NAME) || !meta.get("description")?.trim()) issues.push("Missing brand or description");
  if (meta.get("og:url") !== url) issues.push("Wrong social URL");
  for (const prefix of ["og", "twitter"]) {
    if (meta.get(`${prefix}:title`) !== title || !meta.get(`${prefix}:image`)) {
      issues.push(`Check ${prefix} title and image`);
    }
  }
  return { title, links };
}

/** Fetch only known public routes, never arbitrary URLs from links, redirects or XML. */
export async function inspectSite(fetcher = fetch) {
  const issues: string[] = [];
  const load = async (url: string) => {
    const response = await fetcher(url, {
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(10_000),
    });
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    return response;
  };
  const sitemap = absoluteUrl("/sitemap.xml");
  const robots = absoluteUrl("/robots.txt");
  const [rules, urls] = await Promise.all([
    load(robots).then(async (r) => robotsParser(robots, await r.text())).catch(() => {
      issues.push("Could not read robots.txt");
    }),
    load(sitemap).then(async (r) => sitemapUrls(await r.text())).catch(() => {
      issues.push("Could not parse sitemap.xml");
    }),
    load(absoluteUrl("/llms.txt")).then(async (r) => {
      if (!(await r.text()).includes(SITE_NAME)) issues.push("Missing product name in llms.txt");
    }).catch(() => { issues.push("Could not read llms.txt"); }),
  ]);
  if (rules) {
    if (!rules.getSitemaps().includes(sitemap)) issues.push("Sitemap not advertised by robots.txt");
    for (const path of ["/me", "/me/profile", "/me?tab=profile", "/home"]) {
      if (rules.isAllowed(absoluteUrl(path), "Googlebot")) issues.push(`Missing robots exclusion: ${path}`);
    }
  }
  if (urls && (urls.length !== PUBLIC_MARKETING_PATHS.length || new Set(urls).size !== urls.length)) {
    issues.push("Unexpected sitemap size or duplicate URLs");
  }

  const graph = new Map<string, Set<string>>();
  const pages = await Promise.all(PUBLIC_MARKETING_PATHS.map(async (path) => {
    const url = absoluteUrl(path);
    const problems: string[] = [];
    if (urls && !urls.includes(url)) problems.push("Missing from sitemap");
    for (const bot of ["Googlebot", "Google-InspectionTool"]) {
      if (rules && !rules.isAllowed(url, bot)) problems.push(`Blocked by robots.txt for ${bot}`);
    }
    let title = "";
    try {
      const response = await load(url);
      if (/\b(noindex|none)\b/i.test(response.headers.get("x-robots-tag") || "")) {
        problems.push("noindex HTTP header");
      }
      const parsed = inspectHtml(await response.text(), url, problems);
      title = parsed.title;
      graph.set(path, parsed.links);
    } catch (error) {
      problems.push(error instanceof Error && /^HTTP \d{3}$/.test(error.message) ? error.message : "Fetch or parse failed");
    }
    return { path, title, issues: problems };
  }));
  const reachable = new Set(["/"]);
  // Set iteration includes newly discovered paths.
  for (const path of reachable) {
    for (const link of graph.get(path) ?? []) reachable.add(link);
  }
  for (const page of pages) {
    if (!reachable.has(page.path)) page.issues.push("No link path from homepage");
  }
  return {
    status: issues.length || pages.some((p) => p.issues.length) ? "error" as const : "ok" as const,
    issues, pages, sitemapCount: urls?.length ?? null,
  };
}
