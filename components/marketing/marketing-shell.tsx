import type { ReactNode } from "react";
import { SITE_URL, SUPPORT_EMAIL } from "@/lib/site";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { OpenbooklyBrand } from "@/components/brand";
import { JsonLd } from "@/components/seo/json-ld";

const navigation = [
  { href: "/", label: "Map" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/for-businesses", label: "For businesses" },
  { href: "/faq", label: "FAQ" },
] as const;

export function MarketingShell({ children }: { children: ReactNode }) {
  return (
    <div className="mkt-site">
      <a className="mkt-skip-link" href="#main-content">Skip to content</a>
      <header className="mkt-header mkt-container">
        <OpenbooklyBrand className="mkt-brand" />
        <nav aria-label="Main navigation" className="mkt-nav">
          {navigation.map(item => <Link href={item.href} key={item.href}>{item.label}</Link>)}
        </nav>
        <Link href="/dashboard" className="mkt-button mkt-button-small">Get started <ArrowRight size={15} aria-hidden="true" /></Link>
      </header>
      <main id="main-content" className="mkt-main">{children}</main>
      <footer className="mkt-footer mkt-container">
        <div className="mkt-footer-top">
          <div><OpenbooklyBrand className="mkt-brand" /><p>Find a place. Ask away.</p></div>
          <nav aria-label="Footer navigation">{navigation.map(item => <Link href={item.href} key={item.href}>{item.label}</Link>)}</nav>
        </div>
        <div className="mkt-footer-bottom">
          <span>© {new Date().getFullYear()} Openbookly</span>
          <div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href={`mailto:${SUPPORT_EMAIL}`}>Contact</a></div>
        </div>
      </footer>
    </div>
  );
}

export function MarketingBreadcrumb({ current, path }: { current: string; path: string }) {
  return <><JsonLd data={{ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` }, { "@type": "ListItem", position: 2, name: current, item: `${SITE_URL}${path}` }] }} /><nav aria-label="Breadcrumb" className="mkt-breadcrumb"><Link href="/">Home</Link><span aria-hidden="true">/</span><span aria-current="page">{current}</span></nav></>;
}

export function MarketingCta({ business = false }: { business?: boolean }) {
  return (
    <section className="mkt-cta mkt-container" aria-labelledby="next-step-heading">
      <div><p className="mkt-eyebrow">{business ? "MAKE YOUR KNOWLEDGE USEFUL" : "START WITH A PLACE"}</p><h2 id="next-step-heading">{business ? "Be ready for the next question." : "A little curiosity goes a long way."}</h2><p>{business ? "Claim your business, add what customers should know, and share your link." : "Find a business on the map and ask what you want to know."}</p></div>
      <Link href={business ? "/dashboard" : "/"} className="mkt-button">{business ? "Get started for free" : "Explore the map"}<ArrowRight size={17} aria-hidden="true" /></Link>
    </section>
  );
}
