import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  // Specific user-agent groups do not inherit the wildcard group's exclusions.
  const disallow = ["/api/", "/dashboard", "/handler/", "/platform"];
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow },
      { userAgent: ["OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User"], allow: "/", disallow },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
