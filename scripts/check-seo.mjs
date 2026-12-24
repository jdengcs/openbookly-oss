#!/usr/bin/env node
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

// Must equal the NEXT_PUBLIC_APP_URL the checked server was built with. The
// fallback mirrors lib/site.ts so an unconfigured local build still verifies.
function siteUrl(value) {
  try {
    const url = new URL(value?.trim() || "http://localhost:3000");
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.origin;
  } catch { /* use the local default */ }
  return "http://localhost:3000";
}
const SITE_URL = siteUrl(process.env.NEXT_PUBLIC_APP_URL);
const SITE_LINKS = new RegExp(`${SITE_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\s<>"'\\])}]*`, "g");
const PUBLIC_PATHS = ["/", "/how-it-works", "/for-businesses", "/faq", "/privacy", "/terms"];
const PRIVATE_PATHS = ["/api/", "/dashboard", "/handler/", "/platform"];
const HEADERS = { DNT: "1", "User-Agent": "OAI-SearchBot", Accept: "text/html,application/xml,text/plain;q=0.9,*/*;q=0.8" };

function attributes(tag) {
  const values = {};
  for (const match of tag.matchAll(/([^\s=<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    values[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4];
  }
  return values;
}

function tags(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map(match => attributes(match[0]));
}

function decodeText(text) {
  return text.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function canonicalUrl(path) {
  return new URL(path, SITE_URL).href;
}

/** Read-only HTTP acceptance, including initial HTML without executing JavaScript.
 * DNT and a crawler identity exclude community enrollment. No browser, signed-in
 * session, provider search, AI generation, or customer mutation is performed.
 */
export async function checkSeo(origin = "http://127.0.0.1:3100", fetchImpl = globalThis.fetch) {
  const base = new URL(origin);
  assert(["http:", "https:"].includes(base.protocol) && !base.username && !base.password && base.pathname === "/" && !base.search && !base.hash, "Provide an HTTP(S) origin without credentials, a path, or a query.");
  const checks = [];
  const linkedPaths = new Set();
  const titles = new Set();
  const descriptions = new Set();
  const get = async path => {
    const response = await fetchImpl(new URL(path, base), {
      method: "GET", headers: HEADERS, redirect: "manual", signal: AbortSignal.timeout(30_000),
    });
    return response;
  };
  const run = async (label, work) => {
    try { await work(); checks.push({ label, status: "passed" }); }
    catch (error) { checks.push({ label, status: "failed", message: error instanceof Error ? error.message : "Check failed." }); }
  };

  for (const path of PUBLIC_PATHS) {
    await run(`Initial public HTML: ${path}`, async () => {
      const response = await get(path);
      assert.equal(response.status, 200, `${path}: expected HTTP 200.`);
      assert.match(response.headers.get("content-type") || "", /text\/html/i, `${path}: expected HTML.`);
      assert.doesNotMatch(response.headers.get("x-robots-tag") || "", /noindex/i, `${path}: public page is marked noindex.`);
      const html = await response.text();
      const title = decodeText(html.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1] || "").trim();
      assert(title.includes("Openbookly"), `${path}: missing branded title in initial HTML.`);
      assert(!titles.has(title), `${path}: title duplicates another public page.`);
      titles.add(title);
      const metadata = tags(html, "meta");
      const findMeta = name => metadata.find(tag => (tag.name || tag.property || "").toLowerCase() === name)?.content;
      const description = decodeText(findMeta("description") || "").trim();
      assert(description.length > 30, `${path}: missing useful description in initial HTML.`);
      assert(!descriptions.has(description), `${path}: description duplicates another public page.`);
      descriptions.add(description);
      const canonicals = tags(html, "link").filter(tag => (tag.rel || "").toLowerCase() === "canonical");
      assert.equal(canonicals.length, 1, `${path}: expected exactly one canonical.`);
      assert.equal(new URL(canonicals[0].href).href, canonicalUrl(path), `${path}: canonical must identify this public page.`);
      assert.equal(new URL(findMeta("og:url")).href, canonicalUrl(path), `${path}: incorrect social URL.`);
      assert(findMeta("og:title") && findMeta("og:description"), `${path}: missing Open Graph text.`);
      assert.equal(findMeta("twitter:card"), "summary_large_image", `${path}: missing large social card.`);
      assert.equal(new URL(findMeta("og:image"), SITE_URL).pathname, "/opengraph-image", `${path}: missing branded share image.`);
      assert.doesNotMatch(findMeta("robots") || "", /noindex/i, `${path}: initial metadata blocks indexing.`);
      const heading = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
      assert(heading && decodeText(heading.replace(/<[^>]*>/g, "")).trim(), `${path}: missing visible heading in initial HTML.`);
      for (const link of tags(html, "a")) {
        if (!link.href) continue;
        const url = new URL(decodeText(link.href), base);
        if ([base.origin, SITE_URL].includes(url.origin) && !url.search) linkedPaths.add(url.pathname);
      }
      const data = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
        .filter(match => attributes(match[1]).type === "application/ld+json")
        .map(match => JSON.parse(match[2]));
      assert(data.length, `${path}: missing parseable JSON-LD in initial HTML.`);
      assert(data.some(value => JSON.stringify(value).includes("https://schema.org")), `${path}: missing schema.org context.`);
    });
  }

  await run("Public pages are linked from the site", async () => {
    for (const path of PUBLIC_PATHS) assert(linkedPaths.has(path), `${path}: no crawlable internal link found.`);
  });

  await run("Map query canonical", async () => {
    const response = await get("/?utm_source=seo-verification");
    assert.equal(response.status, 200);
    const canonical = tags(await response.text(), "link").find(tag => tag.rel === "canonical");
    assert.equal(new URL(canonical?.href).href, canonicalUrl("/"), "Query state must canonicalize to the map homepage.");
  });

  await run("Canonical sitemap", async () => {
    const response = await get("/sitemap.xml");
    assert.equal(response.status, 200);
    const xml = await response.text();
    const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => decodeText(match[1]));
    assert.deepEqual(urls.sort(), PUBLIC_PATHS.map(canonicalUrl).sort(), "Sitemap must list exactly the six canonical public pages.");
    assert.equal([...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].length, PUBLIC_PATHS.length, "Each public page needs its content update date.");
  });

  await run("Crawler policy", async () => {
    const response = await get("/robots.txt");
    assert.equal(response.status, 200);
    const text = await response.text();
    const groups = [];
    let group;
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*(User-agent|Allow|Disallow)\s*:\s*(.*?)\s*$/i);
      if (!match) continue;
      const [, directive, value] = match;
      if (directive.toLowerCase() === "user-agent") {
        if (!group || group.rules.length) { group = { agents: [], rules: [] }; groups.push(group); }
        group.agents.push(value);
      } else if (group) group.rules.push({ directive: directive.toLowerCase(), value });
    }
    assert(groups.some(value => value.agents.includes("*")), "Missing default crawler policy.");
    assert(groups.some(value => value.agents.includes("OAI-SearchBot")), "Missing explicit AI search crawler policy.");
    for (const value of groups) {
      for (const path of PRIVATE_PATHS) assert(value.rules.some(rule => rule.directive === "disallow" && rule.value === path), `Crawler group omits private boundary ${path}.`);
      assert(value.rules.some(rule => rule.directive === "allow" && rule.value === "/"), "A crawler group does not allow public pages.");
    }
    assert(text.includes(`Sitemap: ${SITE_URL}/sitemap.xml`), "Crawler policy is missing the canonical sitemap.");
  });

  for (const path of ["/llms.txt", "/llms-full.txt"]) {
    await run(`Public agent reference: ${path}`, async () => {
      const response = await get(path);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") || "", /text\/(plain|markdown)/i);
      const text = await response.text();
      assert(text.includes("Openbookly") && text.length > 200, `${path}: missing useful public reference.`);
      const links = [...text.matchAll(SITE_LINKS)].map(match => new URL(match[0].replace(/[.,;:]$/, "")));
      assert(links.length, `${path}: missing canonical public links.`);
      for (const url of links) {
        assert(PUBLIC_PATHS.includes(url.pathname) && !url.search && !url.hash, `${path}: references a noncanonical or private URL.`);
      }
      assert.doesNotMatch(text, /(?:owner_email|stripe_customer_id|knowledge_documents|service_role|SUPABASE_SERVICE_ROLE_KEY)/i, `${path}: contains internal data identifiers.`);
    });
  }

  await run("Branded social image", async () => {
    const response = await get("/opengraph-image");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /image\/png/i);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "Social image is not a valid PNG response.");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    assert.equal(view.getUint32(16), 1200, "Expected 1200px social image width.");
    assert.equal(view.getUint32(20), 630, "Expected 630px social image height.");
  });

  for (const [from, to] of [["/demo", "/"], ["/preorder", "/for-businesses"]]) {
    await run(`Permanent legacy redirect: ${from}`, async () => {
      const response = await get(from);
      assert([301, 308].includes(response.status), `${from}: expected a permanent redirect.`);
      assert.equal(new URL(response.headers.get("location"), base).pathname, to);
    });
  }

  for (const path of ["/dashboard", "/handler/sign-in", "/platform", "/api/businesses"]) {
    await run(`Private response indexing: ${path}`, async () => {
      const response = await get(path);
      assert.match(response.headers.get("x-robots-tag") || "", /\bnoindex\b/i, `${path}: missing response-level noindex.`);
      // Consume the response without displaying private/account-dependent bodies.
      await response.arrayBuffer();
    });
  }

  return checks;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log("Usage: [NEXT_PUBLIC_APP_URL=https://your-domain.example] node scripts/check-seo.mjs [http://127.0.0.1:3100]");
    console.log("Canonical URLs are compared with NEXT_PUBLIC_APP_URL; use the value the checked server was built with.");
    console.log("Read-only initial-HTML and crawler checks. Every request sends DNT: 1 and OAI-SearchBot; JavaScript and customer actions are never executed.");
    return;
  }
  if (args.length > 1) throw new Error("Provide one origin only. Use --help for usage.");
  const checks = await checkSeo(args[0]);
  for (const check of checks) console.log(`${check.status.toUpperCase()} ${check.label}${check.message ? `: ${check.message}` : ""}`);
  const failures = checks.filter(check => check.status === "failed").length;
  console.log(`${checks.length - failures}/${checks.length} checks passed.`);
  process.exitCode = failures ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : "SEO verification failed."); process.exitCode = 1; });
}
