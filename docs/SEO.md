# Search and AI discovery

## Public surface

Openbookly exposes six canonical HTML pages: the map, How it works, For businesses, FAQ, Privacy and Terms. Informational pages are rendered at build time and work without authentication, Maps or AI-provider calls. The homepage remains request-rendered to preserve visitor-specific approximate city hints.

- Each page has a distinct title, description, canonical URL, Open Graph and Twitter metadata. Query variants of the map retain the home canonical.
- Structured data describes the real website/organization, page context, breadcrumbs and visible FAQs. No fabricated reviews, business directory entries, SearchAction, bookings or provider facts are published. FAQ markup describes visible content; it does not establish eligibility for a Google FAQ rich result.
- The sitemap includes actual content-change dates, not request/build timestamps. Update the dates in lib/seo.ts when the corresponding public content changes.
- The generated 1200×630 share image reuses the current brand mark.
- Retired /demo and /preorder use permanent redirects.
- Dashboard, authentication, platform and API responses carry noindex headers; account layouts also emit noindex metadata. These signals supplement existing authentication and owner checks.
- Search crawler groups share the same private-route exclusions as the wildcard group. Training-bot policy remains the existing wildcard policy. No security rules are bypassed merely because a client claims a crawler identity.
- /llms.txt is a public source index; /llms-full.txt is generated from public summary and FAQ copy. These optional references are not search-engine requirements or promises of AI citation. They do not expose owner documents, document titles, conversations, follow-up details or billing data.
- Public informational-page analytics strip query strings and fragments with the existing allowlist.

## Verification

Run the repository release checks, then run `npm run check:seo -- http://127.0.0.1:3100` against the production-mode local server. Canonical URLs are compared with `NEXT_PUBLIC_APP_URL`, so run the checker with the same value the server was built with. The HTTP checker reads initial HTML without executing JavaScript and sends `DNT: 1` and `OAI-SearchBot` on every request. It performs no customer mutations. Repeat against production after release, and use a real browser for desktop and mobile rendering.

Before production browser QA, send `DNT: 1` and verify that an excluded `/api/community` POST returns 204 without `Set-Cookie`. Do not create or delete community identities.

## Indexing and measurement

Verify your domain in Google Search Console and keep its DNS verification record. Submit `<your origin>/sitemap.xml` after release, and treat acceptance of the sitemap separately from whether pages have been crawled or indexed. Review Google performance/indexing and Bing Webmaster Tools when available. Code, metadata and a submitted sitemap cannot guarantee rankings, indexing or AI citations.

Future business landing pages need independently publishable owner-approved facts and an explicit public publishing model. Do not generate SEO pages from Google results or turn private customer-answer knowledge into an indexable corpus.

## Official guidance checked in September 2026

- [Google Search AI features](https://developers.google.com/search/docs/appearance/ai-features): standard SEO, crawl access, internal links, visible text and matching structured data; no required AI text file or special schema.
- [OpenAI crawlers](https://developers.openai.com/api/docs/bots): OAI-SearchBot controls search crawling; ChatGPT-User serves user requests; GPTBot training controls are independent.
- [Anthropic crawlers](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler): Claude-SearchBot and Claude-User are separate from ClaudeBot.
- [Perplexity crawlers](https://docs.perplexity.ai/guides/bots): PerplexityBot supports search and Perplexity-User user-requested retrieval.
- The documentation bundled with the installed Next.js version (`node_modules/next/dist/docs/`) was used for metadata, sitemap, robots, permanent redirects and ImageResponse behavior.
