import { inspectSite } from "../src/lib/visibility/site";

// Public checks only: no provider usage, storage writes or alerts.
async function main() {
  const result = await inspectSite();
  console.log(new Date().toISOString(), "Public SEO checks (not Google index status)");
  console.log("Sitemap URLs:", result.sitemapCount ?? "unknown");
  for (const issue of result.issues) console.log("FAIL", issue);
  for (const page of result.pages) {
    console.log(page.issues.length ? "FAIL" : "PASS", page.path, page.issues.join("; ") || page.title);
  }
  if (result.status !== "ok") process.exitCode = 1;
}

void main();
