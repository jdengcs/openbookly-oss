import { PUBLIC_FAQS, PUBLIC_SUMMARY } from "@/lib/public-content";
import { PUBLIC_PAGES, SITE_DESCRIPTION, SITE_URL } from "@/lib/seo";

export const dynamic = "force-static";

export function GET() {
  // Only authored public copy is serialized. Never load business/account data here.
  const text = [
    "# Openbookly — public product reference", "", `> ${SITE_DESCRIPTION}`, "",
    "## How Openbookly works", "", ...PUBLIC_SUMMARY.flatMap(paragraph => [paragraph, ""]),
    "## Frequently asked questions", "",
    ...PUBLIC_FAQS.flatMap(faq => [`### ${faq.question}`, "", faq.answer, ""]),
    "## Canonical public sources", "",
    ...PUBLIC_PAGES.map(page => `- [${page.title}](${new URL(page.path, SITE_URL).href})`), "",
  ].join("\n");
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
