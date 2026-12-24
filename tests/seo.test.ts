import { describe, expect, it } from "vitest";
import robots from "../app/robots";
import sitemap from "../app/sitemap";
import { PUBLIC_PAGES, SITE_URL, publicMetadata, serializeJsonLd, websiteJsonLd } from "../lib/seo";

const publicPaths = ["/", "/how-it-works", "/for-businesses", "/faq", "/privacy", "/terms"];
const privatePaths = ["/api/", "/dashboard", "/handler/", "/platform"];

describe("public search metadata", () => {
  it("gives every public page its own canonical and social URL without request context", () => {
    // The origin comes from NEXT_PUBLIC_APP_URL and is always a bare origin.
    expect(SITE_URL).toBe(new URL(SITE_URL).origin);
    expect(PUBLIC_PAGES.map(page => page.path).sort()).toEqual([...publicPaths].sort());
    for (const page of PUBLIC_PAGES) {
      const metadata = publicMetadata(page);
      const expectedUrl = new URL(page.path, SITE_URL).href;
      expect(new URL(String(metadata.alternates?.canonical), SITE_URL).href).toBe(expectedUrl);
      expect(new URL(String(metadata.openGraph?.url), SITE_URL).href).toBe(expectedUrl);
      expect(metadata.title).toBeTruthy();
      expect(metadata.description).toBe(page.description);
      expect(metadata.openGraph?.description).toBe(page.description);
      expect(metadata.twitter?.description).toBe(page.description);
      expect(metadata.robots).not.toEqual(expect.objectContaining({ index: false }));
      expect(String(metadata.alternates?.canonical)).not.toMatch(/[?#]/);
      expect(JSON.stringify(metadata.openGraph?.images)).toContain("/opengraph-image");
    }
  });

  it("serializes hostile text as data without allowing a script end tag", () => {
    const data = {
      "@context": "https://schema.org",
      name: '</script><script>alert("unsafe")</script>',
      description: "Café & tea <strong>example</strong> \u2028 \u2029",
    };
    const encoded = serializeJsonLd(data);
    expect(encoded).not.toContain("<");
    expect(encoded).not.toMatch(/<\/script/i);
    expect(JSON.parse(encoded)).toEqual(data);
  });

  it("describes the website without inventing ratings or executable search capabilities", () => {
    const data = JSON.parse(serializeJsonLd(websiteJsonLd()));
    const encoded = JSON.stringify(data);
    expect(encoded).toContain("https://schema.org");
    expect(encoded).toContain("WebSite");
    expect(encoded).toContain("Openbookly");
    expect(encoded).toContain(SITE_URL);
    expect(encoded).not.toMatch(/SearchAction|AggregateRating|aggregateRating|ratingValue|owner_email|stripe_customer_id|knowledge_documents/);
  });
});

describe("crawl boundaries", () => {
  it("lists exactly the canonical public pages with real content dates", () => {
    const entries = sitemap();
    const urls = entries.map(entry => new URL(entry.url));
    expect(urls.map(url => url.pathname).sort()).toEqual([...publicPaths].sort());
    expect(new Set(entries.map(entry => entry.url)).size).toBe(entries.length);
    for (const entry of entries) {
      const url = new URL(entry.url);
      expect(url.origin).toBe(SITE_URL);
      expect(url.search).toBe("");
      expect(url.hash).toBe("");
      expect(privatePaths.some(path => url.pathname.startsWith(path))).toBe(false);
      const page = PUBLIC_PAGES.find(page => page.path === url.pathname);
      expect(page).toBeDefined();
      expect(new Date(entry.lastModified!).toISOString().slice(0, 10)).toBe(new Date(page!.updated).toISOString().slice(0, 10));
    }
  });

  it("preserves the private-path exclusions in every explicit crawler group", () => {
    const policy = robots();
    const groups = Array.isArray(policy.rules) ? policy.rules : [policy.rules];
    const agents = groups.flatMap(group => typeof group.userAgent === "string" ? [group.userAgent] : group.userAgent || []);
    expect(agents).toContain("*");
    expect(agents).toContain("OAI-SearchBot");
    for (const group of groups) {
      const allowed = typeof group.allow === "string" ? [group.allow] : group.allow || [];
      const disallowed = typeof group.disallow === "string" ? [group.disallow] : group.disallow || [];
      expect(allowed).toContain("/");
      expect(disallowed).toEqual(expect.arrayContaining(privatePaths));
      expect(disallowed).not.toContain("/");
    }
    expect(policy.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
  });
});
