import type { MetadataRoute } from "next";
import { PUBLIC_PAGES, SITE_URL } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.map(page => ({ url: new URL(page.path, SITE_URL).href, lastModified: page.updated }));
}
