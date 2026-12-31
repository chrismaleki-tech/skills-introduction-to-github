import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/admin",
        "/dashboard",
        "/home",
        "/calls",
        "/customers",
        "/getting-started",
        "/me",
        "/roleplay",
        "/rubrics",
        "/scenarios",
        "/settings",
        "/team",
        "/assignments",
        "/company",
        "/join",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
