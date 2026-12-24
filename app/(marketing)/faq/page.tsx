import Link from "next/link";
import { SITE_URL, SUPPORT_EMAIL } from "@/lib/site";
import { ArrowRight, Plus } from "lucide-react";
import { MarketingBreadcrumb, MarketingCta } from "@/components/marketing/marketing-shell";
import { JsonLd } from "@/components/seo/json-ld";
import { faqGroups, publicContent, publicFaqs } from "@/lib/public-content";
import { publicMetadata } from "@/lib/seo";

export const metadata = publicMetadata({ ...publicContent.faq, path: "/faq" });

export default function FaqPage() {
  return <>
    <JsonLd data={{ "@context": "https://schema.org", "@type": "FAQPage", "@id": `${SITE_URL}/faq#faq`, mainEntity: publicFaqs.map(faq => ({ "@type": "Question", name: faq.question, acceptedAnswer: { "@type": "Answer", text: faq.answer } })) }} />
    <section className="mkt-container mkt-hero mkt-faq-hero"><MarketingBreadcrumb current="FAQ" path="/faq" /><p className="mkt-eyebrow">A FEW THINGS WORTH KNOWING</p><h1>Questions?<br /><span>Start here.</span></h1><p className="mkt-lead">Practical answers about finding places, asking AI questions, and managing your business on Openbookly.</p></section>
    <div className="mkt-container mkt-faq-layout"><aside className="mkt-faq-index"><p className="mkt-eyebrow">IN THIS GUIDE</p><nav aria-label="FAQ topics">{faqGroups.map(group => <a key={group.id} href={`#${group.id}`}>{group.title}<ArrowRight size={15} aria-hidden="true" /></a>)}</nav><p>Prefer a walkthrough?</p><Link href="/how-it-works" className="mkt-text-link">See how it works <ArrowRight size={15} aria-hidden="true" /></Link></aside><div className="mkt-faq-groups">{faqGroups.map(group => <section id={group.id} key={group.id} aria-labelledby={`${group.id}-heading`} className="mkt-faq-group"><h2 id={`${group.id}-heading`}>{group.title}</h2>{publicFaqs.filter(faq => faq.group === group.id).map((faq, index) => <details id={faq.id} className="mkt-faq-item" key={faq.id} open={index === 0}><summary><h3>{faq.question}</h3><Plus size={19} aria-hidden="true" /></summary><div className="mkt-faq-answer"><p>{faq.answer}</p>{faq.id === "conversation-privacy" && <Link href="/privacy" className="mkt-text-link">Privacy Policy <ArrowRight size={15} aria-hidden="true" /></Link>}{faq.id === "claim-business" && <Link href="/dashboard" className="mkt-text-link">Open the business dashboard <ArrowRight size={15} aria-hidden="true" /></Link>}{faq.id === "plans-and-price" && <Link href="/for-businesses#pricing" className="mkt-text-link">Compare plans <ArrowRight size={15} aria-hidden="true" /></Link>}</div></details>)}</section>)}<section className="mkt-faq-help"><h2>Still need a hand?</h2><p>For account, claim, or billing questions, contact <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. For a question about a business, open its card on the map.</p></section></div></div>
    <MarketingCta />
  </>;
}
