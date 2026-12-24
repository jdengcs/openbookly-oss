"use client";

import Link from "next/link";
import { SUPPORT_EMAIL } from "@/lib/site";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { AuthUser } from "@/lib/auth-types";
import { ShareBusiness } from "@/components/share-business";
import { businessMapUrl } from "@/lib/business-sharing";
import { useAuth } from "@/components/auth/session-provider";
import { authPageHref, businessAuthReturnTo, canonicalClaimId } from "@/components/auth/navigation";
import { ArrowDown, ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, CreditCard, ExternalLink, FileText, LayoutDashboard, LifeBuoy, LoaderCircle, LogOut, MapPin, MessageCircle, Plus, RefreshCw, Sparkles, Star, Store } from "lucide-react";
import type { Business } from "@/lib/types";
import { PREMIUM_REQUESTS_PER_WINDOW } from "@/lib/plan-limits";
import { apiRequest, BusinessBrand, Notice, readableError } from "./shared";
import { ClaimBusiness } from "./claim-business";
import { KnowledgePanel } from "./knowledge-panel";
import { ProfilePanel } from "./profile-panel";
import { BillingPanel } from "./billing-panel";
import { InboxPanel } from "./inbox-panel";
import "./inbox.css";

type Section = "overview" | "conversations" | "profile" | "knowledge" | "billing";
const sections = [
  { id: "overview", name: "Overview", icon: LayoutDashboard },
  { id: "conversations", name: "Conversations", icon: MessageCircle },
  { id: "profile", name: "Business profile", icon: Store },
  { id: "knowledge", name: "Knowledge base", icon: BookOpen },
  { id: "billing", name: "Plan & billing", icon: CreditCard },
] as const;

export function BusinessWelcome({ claimId = null }: { claimId?: string | null }) {
  const returnTo = businessAuthReturnTo(claimId);
  const signInHref = authPageHref("sign-in", returnTo);
  const signUpHref = authPageHref("sign-up", returnTo);
  return <div className="ob-business-welcome">
    <header className="ob-welcome-header"><BusinessBrand /><nav aria-label="Business navigation"><Link className="ob-text-link" href="/"><ArrowLeft size={16} /> Explore the map</Link><Link href={signInHref} className="ob-button ob-button-outline">Sign in</Link></nav></header>
    <main>
      <section className="ob-welcome-hero">
        <div className="ob-welcome-copy">
          <span className="ob-eyebrow"><span className="ob-live-dot" /> FOR THE PLACES THAT MAKE A NEIGHBORHOOD</span>
          <h1>Your place.<br />Your knowledge.<br /><span>Always open.</span></h1>
          <p>You know your business best. Give it an AI assistant that helps customers get answers, even when you’re closed.</p>
          <div className="ob-welcome-actions"><Link className="ob-button ob-button-primary ob-button-large" href={signUpHref}>Claim your business <ArrowRight size={18} /></Link><a href="#how-it-works" className="ob-text-link">How it works <ArrowDown size={15} /></a></div>
          <div className="ob-welcome-reassurance"><span><Check size={15} /> Free to get started</span><span><Check size={15} /> No credit card needed</span></div>
        </div>
        <div className="ob-welcome-illustration" aria-label="An example of how a business assistant answers a customer question">
          <div className="ob-map-pattern"><span className="ob-map-park ob-map-park-one" /><span className="ob-map-park ob-map-park-two" /><span className="ob-map-road ob-map-road-one" /><span className="ob-map-road ob-map-road-two" /><span className="ob-map-road ob-map-road-three" /></div>
          <div className="ob-illustration-pin"><Store size={27} /><span /></div>
          <div className="ob-example-card">
            <div className="ob-example-heading"><div className="ob-example-avatar"><Store size={23} /></div><div><strong>Your neighborhood café</strong><span>Business assistant · example</span></div><span className="ob-example-sparkle"><Sparkles size={20} /></span></div>
            <div className="ob-example-question">Can I bring my dog?</div>
            <div className="ob-example-answer"><span className="ob-assistant-icon"><Sparkles size={15} /></span><p>Absolutely! Our patio is dog friendly. We keep water bowls by the door. 🐾</p></div>
            <div className="ob-example-source"><BookOpen size={13} /> From the café’s shared knowledge</div>
          </div>
          <div className="ob-illustration-note"><span className="ob-note-icon"><MessageCircle size={19} /></span><div>A warm welcome.<br /><strong>Even after closing time.</strong></div></div>
          <span className="ob-illustration-label">LOCAL KNOWLEDGE, A LITTLE MORE ACCESSIBLE.</span>
        </div>
      </section>
      <section id="how-it-works" className="ob-how-it-works"><div className="ob-section-intro"><span className="ob-eyebrow">YOUR NEXT CUSTOMER HAS A QUESTION</span><h2>Be there with an answer.</h2><p>A few minutes of your knowledge. A better first impression.</p></div><div className="ob-steps">
        <article><span className="ob-step-icon"><MapPin size={24} /><small>01</small></span><h3>Find your place</h3><p>Search for your business, confirm your email, and tell us you’re authorized to manage it.</p></article>
        <article><span className="ob-step-icon"><FileText size={24} /><small>02</small></span><h3>Share what matters</h3><p>Add your services, FAQs, policies, or menu as text. Your knowledge stays easy to update.</p></article>
        <article><span className="ob-step-icon"><MessageCircle size={24} /><small>03</small></span><h3>Keep answering after hours</h3><p>Let your assistant answer customers while you’re busy or asleep. They can ask right on the map, without an account.</p></article>
      </div></section>
      <section className="ob-welcome-plans"><div><span className="ob-eyebrow">A SMALL UPGRADE. A LITTLE MORE SHINE.</span><h2>Start free.<br />Stand out when you’re ready.</h2><p>Your business profile and AI assistant are free. Premium adds a gold star on the map and enhanced AI answers for your business.</p><p><strong>Openbookly Free AI model:</strong> GPT-5.6 Luna</p></div><div className="ob-welcome-plan-card"><span className="ob-premium-label"><Star size={16} fill="currentColor" /> OPENBOOKLY PREMIUM</span><div className="ob-price">$20<span> / month per business</span></div><ul><li><Check size={17} /> Everything in your free profile</li><li><Check size={17} /> A distinctive gold star on the map</li><li><Check size={17} /> AI model: GPT-6 Astra</li><li><Check size={17} /> Up to {PREMIUM_REQUESTS_PER_WINDOW} AI requests per business every 24 hours</li></ul><p className="ob-welcome-plan-limit">Shared across all customers. Each question or follow-up uses a request; unsuccessful attempts can count. The 24-hour window starts with the first request. Monthly fair-use limits may pause answers before this request ceiling.</p><Link href={signUpHref} className="ob-button ob-button-dark">Start with your free profile <ArrowRight size={17} /></Link></div></section>
      <section className="ob-welcome-bottom"><span className="ob-eyebrow">GOOD PLACES DESERVE TO BE FOUND</span><h2>Let people in on what makes you, you.</h2><Link href={signUpHref} className="ob-button ob-button-primary ob-button-large">Put your knowledge on the map <ArrowRight size={18} /></Link></section>
    </main>
    <footer className="ob-business-footer"><BusinessBrand /><span>Built around local knowledge.</span><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href={`mailto:${SUPPORT_EMAIL}`}>Get in touch</a></div></footer>
  </div>;
}

export function BusinessDashboard({ user, initialClaim, initialBusinessId = null, paymentReturn, checkoutSessionId = null }: { user: AuthUser; initialClaim: string | null; initialBusinessId?: string | null; paymentReturn: string | null; checkoutSessionId?: string | null }) {
  const router = useRouter();
  const { signOut, resendVerification } = useAuth();
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [selectedId, setSelectedId] = useState(initialBusinessId || "");
  const [returnBusinessId, setReturnBusinessId] = useState(initialBusinessId || "");
  const [section, setSection] = useState<Section>("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [claiming, setClaiming] = useState(!!initialClaim);
  const [claimId, setClaimId] = useState(initialClaim);
  const [verifying, setVerifying] = useState(false);
  const selected = businesses.find(business => business.id === selectedId) || businesses[0];

  const loadBusinesses = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<{ businesses: Business[] }>("/api/businesses");
      setBusinesses(result.businesses);
      setReturnBusinessId(current => current || result.businesses[0]?.id || "");
    } catch (cause) { setError(readableError(cause)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void loadBusinesses(); }, [loadBusinesses]);
  useEffect(() => {
    const pending = canonicalClaimId(initialClaim || sessionStorage.getItem("openbookly-pending-claim"));
    if (pending) { setClaimId(pending); setClaiming(true); }
    if (initialBusinessId) { setSelectedId(initialBusinessId); setReturnBusinessId(initialBusinessId); }
    if (paymentReturn) setSection("billing");
  }, [initialClaim, initialBusinessId, paymentReturn]);

  const updateBusiness = useCallback((business: Business) => {
    setBusinesses(current => current.map(item => item.id === business.id ? business : item));
  }, []);

  function rememberClaim(placeId: string | null, businessId?: string) {
    setClaimId(placeId);
    if (placeId) sessionStorage.setItem("openbookly-pending-claim", placeId);
    else sessionStorage.removeItem("openbookly-pending-claim");
    const url = new URL(window.location.href);
    if (placeId) url.searchParams.set("claim", placeId);
    else url.searchParams.delete("claim");
    url.searchParams.delete("billing");
    url.searchParams.delete("checkout");
    url.searchParams.delete("session_id");
    if (businessId) url.searchParams.set("business", businessId);
    router.replace(`${url.pathname}${url.search}`, { scroll: false });
  }

  async function verifyEmail() {
    setVerifying(true); setError(""); setNotice("");
    try {
      await resendVerification(`${window.location.pathname}${window.location.search}`);
      setNotice("Verification email sent. Open the link in your inbox, then refresh this page.");
    } catch (cause) { setError(readableError(cause)); }
    finally { setVerifying(false); }
  }

  async function leaveAccount() {
    try { await signOut(); router.replace("/dashboard"); router.refresh(); }
    catch (cause) { setError(readableError(cause)); }
  }

  return <div className="ob-dashboard-shell">
    <aside className="ob-dashboard-sidebar"><BusinessBrand /><span className="ob-sidebar-caption">YOUR BUSINESS SPACE</span>
      <div className="ob-business-selector"><span className="ob-business-avatar"><Store size={20} /></span>{businesses.length > 0 ? <><label className="ob-sr-only" htmlFor="business-selector">Select business</label><select id="business-selector" value={selected?.id || ""} onChange={event => { setSelectedId(event.target.value); if (claiming) rememberClaim(null); setClaiming(false); setNotice(""); }}><option disabled value="">Select a business</option>{businesses.map(business => <option key={business.id} value={business.id}>{business.name}</option>)}</select><ChevronDown size={15} /></> : <span>Your first business<small>A new beginning</small></span>}</div>
      <nav className="ob-dashboard-nav" aria-label="Dashboard">{sections.map(item => <button key={item.id} type="button" className={section === item.id && !claiming ? "is-active" : ""} disabled={!selected && item.id !== "overview"} onClick={() => { setSection(item.id); if (claiming) rememberClaim(null); setClaiming(false); setNotice(""); }}><item.icon size={19} />{item.name}{item.id === "knowledge" && selected && <span className="ob-nav-count">{selected.knowledgeCount ?? 0}</span>}</button>)}</nav>
      <button type="button" className="ob-add-business" onClick={() => { rememberClaim(null); setClaiming(true); }}><Plus size={17} /> Add a business</button>
      <div className="ob-sidebar-bottom"><Link className="ob-sidebar-map-link" href="/"><MapPin size={17} /> Explore the map <ExternalLink size={13} /></Link><a href={`mailto:${SUPPORT_EMAIL}`}><LifeBuoy size={17} /> A little help?</a><div className="ob-user-row"><span className="ob-user-avatar">{(user.displayName || user.email || "B").slice(0, 1).toUpperCase()}</span><span><strong>{user.displayName || "Your account"}</strong><small>{user.email}</small></span><button title="Sign out" aria-label="Sign out" onClick={leaveAccount}><LogOut size={17} /></button></div></div>
    </aside>
    <main className="ob-dashboard-main"><header className="ob-dashboard-topbar"><div className="ob-breadcrumb">Business space <span>/</span> <strong>{claiming ? "Claim a business" : sections.find(item => item.id === section)?.name}</strong></div><div className="ob-topbar-actions"><Link href="/" className="ob-text-link">Back to map <ArrowUpRightIcon /></Link><button className="ob-mobile-signout" aria-label="Sign out" onClick={leaveAccount}><LogOut size={15} /></button></div></header>
      <div className="ob-dashboard-content">
        {!user.emailVerified && <div className="ob-verification-banner"><div><strong>One small step: verify your email.</strong><p>We need a confirmed email address before you can claim a business.</p></div><button className="ob-button ob-button-outline" disabled={verifying} onClick={verifyEmail}>{verifying ? <LoaderCircle size={15} className="ob-spin" /> : null} Send verification email</button></div>}
        <Notice message={error} /><Notice message={notice} kind="success" />
        {loading ? <div className="ob-panel-loading" role="status"><LoaderCircle size={23} className="ob-spin" /><p>Loading your businesses…</p></div> : error && businesses.length === 0 ? <div className="ob-empty-card"><Store size={35} /><h2>Your business space is taking a moment.</h2><p>Your account is ready. Try loading your business details again.</p><button className="ob-button ob-button-primary" onClick={loadBusinesses}><RefreshCw size={16} /> Try again</button></div> : claiming || !selected ? <ClaimBusiness initialPlaceId={claimId} emailVerified={user.emailVerified} defaultContactName={user.displayName || ""} hasBusinesses={businesses.length > 0} onPlaceChange={rememberClaim} onCancel={() => { setClaiming(false); rememberClaim(null); }} onClaimed={business => { setBusinesses(current => [...current.filter(item => item.id !== business.id), business]); setSelectedId(business.id); setClaiming(false); setSection("knowledge"); setNotice("Your business is claimed. Add your first knowledge note to give your assistant a great start."); rememberClaim(null, business.id); }} /> : <>
          {section === "overview" && <Overview business={selected} onSection={setSection} />}
          {section === "conversations" && <InboxPanel key={selected.id} business={selected} />}
          {section === "profile" && <ProfilePanel key={selected.id} business={selected} onSaved={updateBusiness} />}
          {section === "knowledge" && <KnowledgePanel key={selected.id} business={selected} onCountChange={count => updateBusiness({ ...selected, knowledgeCount: count })} />}
          {section === "billing" && <BillingPanel key={selected.id} business={selected} paymentReturn={returnBusinessId === selected.id ? paymentReturn : null} checkoutSessionId={returnBusinessId === selected.id ? checkoutSessionId : null} onBusinessUpdated={updateBusiness} />}
        </>}
        <footer className="ob-dashboard-footer"><span>A little local knowledge goes a long way.</span><a href={`mailto:${SUPPORT_EMAIL}`}>Talk to us <ArrowRight size={13} /></a></footer>
      </div>
    </main>
  </div>;
}

function ArrowUpRightIcon() { return <ExternalLink size={14} />; }

function Overview({ business, onSection }: { business: Business; onSection: (section: Section) => void }) {
  const hasKnowledge = (business.knowledgeCount ?? 0) > 0;
  const mapUrl = businessMapUrl(business.placeId);
  return <>
    <div className="ob-page-heading"><div><span className="ob-eyebrow">GOOD TO SEE YOU HERE</span><h1>A little closer to your customers.</h1><p>Here’s what’s happening with {business.name}.</p></div><div className="ob-dashboard-share-actions">{mapUrl && <Link href={`/?place=${encodeURIComponent(business.placeId)}`} className="ob-button ob-button-outline">View on map <ExternalLink size={15} /></Link>}<ShareBusiness placeId={business.placeId} businessName={business.name} /></div></div>
    <section className="ob-dashboard-stats" aria-label="Business overview"><article><span><MessageCircle size={18} /> Assistant responses</span><strong>{business.chatCount ?? 0}</strong><small>All-time answers for your business</small></article><article><span><BookOpen size={18} /> Knowledge notes</span><strong>{business.knowledgeCount ?? 0}</strong><small>{hasKnowledge ? "Ready for your assistant to use" : "Add what your customers should know"}</small></article><article><span><Star size={18} /> Your plan</span><strong className={business.premium ? "ob-gold-text" : ""}>{business.premium ? "Premium" : "Free"}</strong><small>{business.premium ? "Your gold star is on the map" : "Your assistant is included"}</small></article></section>
    <div className="ob-overview-grid"><section className="ob-card ob-getting-started"><div className="ob-card-heading"><div><span className="ob-eyebrow">MAKE YOURSELF AT HOME</span><h2>Your business, ready to answer.</h2></div><span className="ob-completion-pill">{hasKnowledge ? "2" : "1"} of 2 complete</span></div><div className="ob-progress-track"><span style={{ width: hasKnowledge ? "100%" : "50%" }} /></div><div className="ob-checklist-item"><span className="ob-checklist-icon is-complete"><Check size={18} /></span><div><strong>Claim your business</strong><p>Your email is confirmed and your ownership is self-attested.</p></div><span className="ob-done-label">Done</span></div><div className="ob-checklist-item"><span className={`ob-checklist-icon ${hasKnowledge ? "is-complete" : ""}`}>{hasKnowledge ? <Check size={18} /> : <BookOpen size={18} />}</span><div><strong>Give your assistant some local knowledge</strong><p>Add your FAQs, services, or anything that makes you special.</p></div><button onClick={() => onSection("knowledge")} className="ob-icon-button" aria-label="Open knowledge base"><ArrowRight size={20} /></button></div></section>
      <section className="ob-overview-profile"><span className="ob-overview-store"><Store size={29} /></span><span className="ob-small-label">YOUR PLACE ON THE MAP</span><h2>{business.name}</h2><p><MapPin size={15} />{business.address}</p><div className="ob-profile-badges"><span className="ob-status-pill">Owner claimed</span>{business.premium && <span className="ob-premium-label"><Star size={13} fill="currentColor" /> Premium</span>}</div><button onClick={() => onSection("profile")} className="ob-text-link">Edit business details <ArrowRight size={15} /></button></section></div>
    <section className="ob-tip-card ob-inbox-overview"><MessageCircle size={24} /><div><h3>Pick up where your assistant leaves off.</h3><p>Read saved conversations and see customers who asked you to get in touch. New chats and follow-up requests are kept for 90 days.</p></div><button className="ob-button ob-button-outline" onClick={() => onSection("conversations")}>Open conversations <ArrowRight size={16} /></button></section>
    {!hasKnowledge && <section className="ob-tip-card"><Sparkles size={24} /><div><h3>Good answers start with what you know.</h3><p>Without your knowledge, your assistant provides general AI answers and makes that clear to customers. A short FAQ can make all the difference.</p></div><button className="ob-button ob-button-outline" onClick={() => onSection("knowledge")}>Add your first note <Plus size={16} /></button></section>}
    {!business.premium && <section className="ob-premium-strip"><span className="ob-premium-star"><Star size={25} fill="currentColor" /></span><div><h3>A little more shine for your business.</h3><p>Get a gold star on the map and enhanced AI answers for $20 a month.</p></div><button className="ob-button ob-button-dark" onClick={() => onSection("billing")}>Explore Premium <ArrowRight size={16} /></button></section>}
  </>;
}
