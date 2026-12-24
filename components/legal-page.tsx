import Link from "next/link";
import { SUPPORT_EMAIL } from "@/lib/site";
import { ArrowLeft } from "lucide-react";
import { OpenbooklyBrand } from "@/components/brand";
import { JsonLd } from "@/components/seo/json-ld";
import { SITE_URL, PUBLIC_PAGES } from "@/lib/seo";

export function LegalPage({ title, path, children }: { title: string; path: "/privacy" | "/terms"; children: React.ReactNode }) {
  const page = PUBLIC_PAGES.find(page => page.path === path)!;
  return <main className="legal-page"><JsonLd data={{ "@context": "https://schema.org", "@type": "WebPage", name: page.title, description: page.description, url: `${SITE_URL}${path}`, inLanguage: "en", isPartOf: { "@id": `${SITE_URL}/#website` } }} /><header><OpenbooklyBrand className="legal-brand" /><Link href="/"><ArrowLeft size={16} /> Back to the map</Link></header><article><p className="legal-eyebrow">OPENBOOKLY · LAST UPDATED {path === "/privacy" ? "SEPTEMBER 14, 2026" : "SEPTEMBER 13, 2026"}</p><h1>{title}</h1>{children}<p>Questions? Contact <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p></article><footer><Link href="/how-it-works">How it works</Link><Link href="/for-businesses">For businesses</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><span>© {new Date().getFullYear()} Openbookly</span></footer></main>;
}
