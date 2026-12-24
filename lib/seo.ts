import type { Metadata } from "next";
import { SITE_URL, SUPPORT_EMAIL } from "./site";

export { SITE_URL };
export const SITE_DESCRIPTION = "Find local businesses on a map and ask questions with AI. Explore without signing in, or add your business knowledge to help customers get answers.";

// Editorial dates change only when the page's public content changes.
export const PUBLIC_PAGES = [
  { path: "/", title: "Find local businesses and ask questions", description: SITE_DESCRIPTION, updated: "2026-09-15" },
  { path: "/how-it-works", title: "How Openbookly works", description: "Learn how to find local businesses, ask an AI assistant questions, and request a follow-up. Explore Openbookly without signing in.", updated: "2026-09-15" },
  { path: "/for-businesses", title: "AI assistant for local businesses", description: "Help customers get answers from your business knowledge. Claim your business, add text, and review conversations. Start free; Premium is $20 USD/month.", updated: "2026-09-15" },
  { path: "/faq", title: "Frequently asked questions", description: "Answers about Openbookly business search, AI answers, claiming a business, Free and Premium plans, privacy, and customer follow-up.", updated: "2026-09-15" },
  { path: "/privacy", title: "Privacy policy", description: "How Openbookly handles accounts, business knowledge, AI conversations, optional follow-up details, payments, and website analytics.", updated: "2026-09-14" },
  { path: "/terms", title: "Terms of service", description: "Read the terms for Openbookly business discovery, AI answers, business claims, knowledge, customer follow-up, and Free and Premium service.", updated: "2026-09-13" },
] as const;

export function publicMetadata({ title, description, path }: { title: string; description: string; path: string }): Metadata {
  const url = new URL(path, SITE_URL).href;
  const fullTitle = `${title} · Openbookly`;
  const images = [{ url: `${SITE_URL}/opengraph-image`, width: 1200, height: 630, alt: "Openbookly — Find local businesses. Ask away." }];
  return {
    title, description,
    alternates: { canonical: url },
    robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 } },
    openGraph: { type: "website", locale: "en_US", siteName: "Openbookly", title: fullTitle, description, url, images },
    twitter: { card: "summary_large_image", title: fullTitle, description, images },
  };
}

export const PRIVATE_METADATA: Metadata = { robots: { index: false, follow: false } };

/** Escape HTML delimiters even if future public content contains user input. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function websiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: "Openbookly", url: SITE_URL, logo: `${SITE_URL}/icon.png`, email: SUPPORT_EMAIL },
      { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: "Openbookly", url: SITE_URL, description: SITE_DESCRIPTION, inLanguage: "en", publisher: { "@id": `${SITE_URL}/#organization` } },
      { "@type": "WebPage", "@id": `${SITE_URL}/#webpage`, url: SITE_URL, name: "Find local businesses and ask questions", description: SITE_DESCRIPTION, isPartOf: { "@id": `${SITE_URL}/#website` }, about: { "@id": `${SITE_URL}/#organization` }, inLanguage: "en" },
    ],
  };
}
