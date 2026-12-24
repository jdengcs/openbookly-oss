"use client";

import { trackAction } from "@/lib/analytics";
import { SUPPORT_EMAIL } from "@/lib/site";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, LoaderCircle, MapPin, Search, ShieldCheck, Store, X } from "lucide-react";
import type { Business, Place } from "@/lib/types";
import { GoogleAttribution } from "@/components/discover/google-attribution";
import { apiRequest, Notice, readableError } from "./shared";

export function ClaimBusiness({ initialPlaceId, emailVerified, defaultContactName, hasBusinesses, onPlaceChange, onClaimed, onCancel }: { initialPlaceId: string | null; emailVerified: boolean; defaultContactName: string; hasBusinesses: boolean; onPlaceChange: (placeId: string | null) => void; onClaimed: (business: Business) => void; onCancel: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [searched, setSearched] = useState(false);
  const [selected, setSelected] = useState<Place | null>(null);
  const [contactName, setContactName] = useState(defaultContactName);
  const [attested, setAttested] = useState(false);
  const [independent, setIndependent] = useState(false);
  const [ownerProfile, setOwnerProfile] = useState({ name: "", address: "", category: "", website: "", phone: "" });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setOwnerProfile({ name: "", address: "", category: "", website: "", phone: "" });
    setIndependent(false); setAttested(false);
    if (!initialPlaceId) { setSelected(null); return; }
    let active = true;
    setLoading(true); setError("");
    apiRequest<{ place: Place }>(`/api/places/${encodeURIComponent(initialPlaceId)}`)
      .then(({ place }) => { if (active) setSelected(place); })
      .catch(cause => { if (active) setError(readableError(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [initialPlaceId]);

  async function search(event: FormEvent) {
    event.preventDefault(); if (query.trim().length < 2) return;
    setLoading(true); setError(""); setSelected(null); onPlaceChange(null);
    try {
      const result = await apiRequest<{ places: Place[] }>(`/api/places?q=${encodeURIComponent(query.trim())}`);
      setResults(result.places); setSearched(true);
    } catch (cause) { setError(readableError(cause)); }
    finally { setLoading(false); }
  }

  async function claim(event: FormEvent) {
    event.preventDefault();
    if (!selected || !attested || !emailVerified || (selected.id.startsWith("google:") && !independent)) return;
    setSaving(true); setError("");
    try {
      const result = await apiRequest<{ business: Business }>("/api/businesses", { method: "POST", body: JSON.stringify({ placeId: selected.id, contactName: contactName.trim(), attested: true,
        ...(selected.id.startsWith("google:") ? { ownerProfile: { ...ownerProfile, independentlyProvided: true } } : {}),
      }) });
      trackAction("claim_complete");
      onClaimed(result.business);
    } catch (cause) { setError(readableError(cause)); }
    finally { setSaving(false); }
  }

  return <>
    <div className="ob-page-heading"><div><span className="ob-eyebrow">LET’S PUT A NAME TO YOUR PLACE</span><h1>{hasBusinesses ? "Your next business starts here." : "Every neighborhood has a story."}</h1><p>Find your business and make sure yours gets told.</p></div>{hasBusinesses && <button className="ob-button ob-button-outline" onClick={onCancel}><X size={16} /> Cancel</button>}</div>
    <div className="ob-claim-grid"><section className="ob-card ob-claim-main"><div className="ob-card-heading"><div><span className="ob-small-label">{selected ? "STEP 2 OF 2" : "STEP 1 OF 2"}</span><h2>{selected ? "Make it your business." : "Find your place on the map."}</h2></div><span className="ob-claim-card-icon"><Store size={25} /></span></div>
      <Notice message={error} />
      {!selected ? <><form onSubmit={search} className="ob-claim-search"><label htmlFor="claim-search">Business name and city</label><div><Search size={19} /><input id="claim-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="e.g. your café, Brooklyn" minLength={2} maxLength={200} required autoComplete="off" /><button className="ob-button ob-button-primary" disabled={loading || query.trim().length < 2}>{loading ? <LoaderCircle size={17} className="ob-spin" /> : <ArrowRight size={18} />}<span className="ob-sr-only">Search for your business</span></button></div><p>Adding the city or street helps us find the right place.</p></form>
        {loading ? <div className="ob-panel-loading" role="status"><LoaderCircle size={21} className="ob-spin" /><p>Looking for your place…</p></div> : searched ? <div className="ob-claim-results" aria-live="polite">{results.length ? <><span className="ob-small-label">{results.length} {results.length === 1 ? "PLACE" : "PLACES"} FOUND</span>{results.map(place => <button key={place.id} onClick={() => { setSelected(place); setAttested(false); setError(""); onPlaceChange(place.id); }}><span className="ob-result-icon"><MapPin size={19} /></span><span><strong>{place.name}</strong><small>{place.address}</small>{place.claimed && <em>Already claimed</em>}</span><ChevronRight size={17} /></button>)}{results.some(place => place.source === "google") && <GoogleAttribution attributions={results.flatMap(place => place.attributions ?? [])} />}</> : <div className="ob-search-empty"><Search size={28} /><h3>No matching places yet.</h3><p>Try the full business name with a city, or search for its street address.</p><a href={`mailto:${SUPPORT_EMAIL}`} className="ob-text-link">Still can’t find it? Get in touch <ArrowRight size={14} /></a></div>}</div> : <div className="ob-claim-search-hint"><span className="ob-claim-search-art"><MapPin size={36} /><span /><span /></span><h3>Something local. Something yours.</h3><p>Your customers are already asking questions.<br />Let’s give them answers from you.</p></div>}</> : <><button className="ob-text-link ob-back-search" onClick={() => { setSelected(null); setAttested(false); onPlaceChange(null); }}><ArrowLeft size={14} /> Choose a different place</button><div className="ob-selected-place"><span className="ob-result-icon"><Store size={23} /></span><div><h3>{selected.name}</h3><p><MapPin size={14} /> {selected.address}</p><span className="ob-status-pill">{selected.category.replaceAll("_", " ")}</span>{selected.source === "google" && <GoogleAttribution attributions={selected.attributions} />}</div></div>
        {selected.claimed ? <div className="ob-already-claimed"><Notice kind="info" message="This place already has an owner on Openbookly." /><p>If it’s yours, choose it from your business selector. If someone else has claimed it, contact us and we’ll help sort it out.</p><a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Business claim help: ${selected.name}`)}`} className="ob-button ob-button-outline">Get help with this claim <ArrowRight size={16} /></a></div> : <form onSubmit={claim} className="ob-form">{selected.id.startsWith("google:") && <><p className="ob-form-note">Tell customers about your business in your own words. Use details from your business records or website; these fields are not copied from the map.</p><label htmlFor="claim-business-name">Business name<input id="claim-business-name" value={ownerProfile.name} onChange={event => setOwnerProfile({ ...ownerProfile, name: event.target.value })} required maxLength={300} autoComplete="organization" /></label><label htmlFor="claim-business-address">Business address<input id="claim-business-address" value={ownerProfile.address} onChange={event => setOwnerProfile({ ...ownerProfile, address: event.target.value })} required maxLength={1500} autoComplete="street-address" /></label><label htmlFor="claim-business-category">Business category<input id="claim-business-category" value={ownerProfile.category} onChange={event => setOwnerProfile({ ...ownerProfile, category: event.target.value })} required maxLength={120} placeholder="e.g. Café, florist, or dentist" /></label><div className="ob-form-two-columns"><label htmlFor="claim-business-phone">Phone <span className="ob-optional">optional</span><input id="claim-business-phone" type="tel" value={ownerProfile.phone} onChange={event => setOwnerProfile({ ...ownerProfile, phone: event.target.value })} maxLength={80} autoComplete="tel" /></label><label htmlFor="claim-business-website">Website <span className="ob-optional">optional</span><input id="claim-business-website" type="url" value={ownerProfile.website} onChange={event => setOwnerProfile({ ...ownerProfile, website: event.target.value })} maxLength={2048} autoComplete="url" placeholder="https://yourbusiness.com" /></label></div><label className="ob-attestation" htmlFor="claim-independent"><input id="claim-independent" type="checkbox" checked={independent} onChange={event => setIndependent(event.target.checked)} required /><span>These details come from information I own or am authorized to provide, independently of Google Maps. Openbookly may use them in my profile and AI answers.</span></label></>}<label htmlFor="claim-contact">Your full name<input id="claim-contact" autoComplete="name" value={contactName} onChange={event => setContactName(event.target.value)} required minLength={2} maxLength={120} placeholder="Your name" /></label><label className="ob-attestation" htmlFor="claim-attestation"><input id="claim-attestation" type="checkbox" checked={attested} onChange={event => setAttested(event.target.checked)} required /><span>I own this business or am authorized to manage its profile, and the information I provide will be accurate.</span></label><p className="ob-form-note">Claiming uses your verified email and this ownership declaration. Openbookly does not independently verify business ownership. Claims can be reviewed or disputed.</p>{!emailVerified && <Notice kind="info" message="Verify your email using the banner above, then refresh this page to complete your claim." />}<button className="ob-button ob-button-primary" disabled={saving || !attested || !emailVerified || contactName.trim().length < 2 || (selected.id.startsWith("google:") && !independent)}>{saving ? <LoaderCircle className="ob-spin" size={17} /> : <Check size={17} />}{saving ? "Claiming your business…" : "Claim my business — free"}</button></form>}</>}
    </section><aside className="ob-claim-aside"><span className="ob-claim-aside-icon"><SparkleIllustration /></span><h2>A home for your local knowledge.</h2><p>A helpful assistant. A place on the map. A better way for customers to get to know you.</p><ul><li><Check size={17} /> A free business profile</li><li><Check size={17} /> An AI assistant for customer questions</li><li><Check size={17} /> Your own text knowledge base</li><li><Check size={17} /> Optional Premium, whenever you’re ready</li></ul><div className="ob-claim-aside-bottom"><ShieldCheck size={19} /><span>No card. No commitment.<br />Just your business, a little more connected.</span></div></aside></div>
  </>;
}

function SparkleIllustration() { return <svg width="60" height="60" viewBox="0 0 60 60" fill="none" aria-hidden="true"><path d="M30 8c1 14 8 21 22 22-14 1-21 8-22 22-1-14-8-21-22-22 14-1 21-8 22-22Z" fill="currentColor" /><path d="M48 5c.3 5 2 7 7 7-5 .3-7 2-7 7-.3-5-2-7-7-7 5-.3 7-2 7-7Z" fill="currentColor" opacity=".5" /></svg>; }
