"use client";

import { useState } from "react";
import { SUPPORT_EMAIL } from "@/lib/site";
import type { FormEvent } from "react";
import Link from "next/link";
import { ExternalLink, LoaderCircle, MapPin, Save, Store } from "lucide-react";
import type { Business } from "@/lib/types";
import { apiRequest, Notice, readableError } from "./shared";

export function ProfilePanel({ business, onSaved }: { business: Business; onSaved: (business: Business) => void }) {
  const [name, setName] = useState(business.name);
  const [address, setAddress] = useState(business.address);
  const [category, setCategory] = useState(business.category);
  const [phone, setPhone] = useState(business.phone || "");
  const [website, setWebsite] = useState(business.website || "");
  const [contactName, setContactName] = useState(business.contactName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setSuccess("");
    try {
      const result = await apiRequest<{ business: Business }>(`/api/businesses/${business.id}`, { method: "PATCH", body: JSON.stringify({ name: name.trim(), address: address.trim(), category: category.trim(), phone: phone.trim(), website: website.trim(), contactName: contactName.trim() }) });
      onSaved(result.business); setSuccess("Your business details have been saved.");
    } catch (cause) { setError(readableError(cause)); }
    finally { setSaving(false); }
  }

  return <><div className="ob-page-heading"><div><span className="ob-eyebrow">THE DETAILS MAKE THE DIFFERENCE</span><h1>Your place, in your words.</h1><p>Keep your business information helpful and up to date.</p></div><Link className="ob-button ob-button-outline" href={`/?place=${encodeURIComponent(business.placeId)}`}>View on map <ExternalLink size={15} /></Link></div><div className="ob-profile-grid"><section className="ob-card"><div className="ob-card-heading"><div><h2>Business details</h2><p>The essentials customers need to find you.</p></div><Store size={23} /></div><Notice message={error} /><Notice message={success} kind="success" /><form className="ob-form" onSubmit={save}><label htmlFor="business-name">Business name<input id="business-name" value={name} onChange={event => setName(event.target.value)} required maxLength={300} autoComplete="organization" /></label><label htmlFor="business-address">Address<input id="business-address" value={address} onChange={event => setAddress(event.target.value)} required maxLength={1500} autoComplete="street-address" /><small>Provide details from your own business information. Your profile and assistant use what you share here; edits do not change the map provider’s listing.</small></label><label htmlFor="business-category">Business category<input id="business-category" value={category} onChange={event => setCategory(event.target.value)} required maxLength={120} /></label><div className="ob-form-two-columns"><label htmlFor="business-phone">Phone <span className="ob-optional">optional</span><input id="business-phone" type="tel" value={phone} onChange={event => setPhone(event.target.value)} maxLength={50} autoComplete="tel" placeholder="+1 555 123 4567" /></label><label htmlFor="business-website">Website <span className="ob-optional">optional</span><input id="business-website" type="url" value={website} onChange={event => setWebsite(event.target.value)} maxLength={1000} autoComplete="url" placeholder="https://yourbusiness.com" /></label></div><div className="ob-form-divider" /><label htmlFor="business-contact">Account contact name<input id="business-contact" value={contactName} onChange={event => setContactName(event.target.value)} required minLength={2} maxLength={120} autoComplete="name" /><small>Used to manage your claim. This name is not shown on your public profile.</small></label><div className="ob-form-actions"><span>Accurate details help people find their way.</span><button className="ob-button ob-button-primary" disabled={saving}>{saving ? <LoaderCircle size={17} className="ob-spin" /> : <Save size={17} />}{saving ? "Saving…" : "Save changes"}</button></div></form></section><aside className="ob-profile-sidebar"><div className="ob-card ob-claim-status"><span className="ob-status-icon"><MapPin size={24} /></span><h3>Your claim</h3><span className="ob-status-pill">Owner claimed</span><p>You confirmed your email and declared that you’re authorized to manage this business.</p><small>Ownership is self-attested, not independently verified.</small><a href={`mailto:${SUPPORT_EMAIL}`} className="ob-text-link">Need to change ownership? <ExternalLink size={13} /></a></div><div className="ob-quiet-note"><h3>Have more to share?</h3><p>Your services, opening hours, policies, and FAQs belong in your knowledge base. That’s what your assistant uses to help customers.</p></div></aside></div></>;
}
