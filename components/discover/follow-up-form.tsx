"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, LoaderCircle, Mail } from "lucide-react";
import type { AuthSession, AuthUser } from "@/lib/auth-types";
import type { FollowUp } from "@/lib/types";
import { FOLLOW_UP_DETAILS_MAX_LENGTH } from "@/lib/follow-up";
import { confirmedProfile, contactError, initialFollowUpContact, type FollowUpContact } from "./follow-up-contact";

export function FollowUpForm({ claimed, initialFollowUp, onBack, onSubmit, onSaved }: {
  claimed: boolean;
  initialFollowUp?: FollowUp | null;
  onBack: () => void;
  onSubmit: (contact: FollowUpContact, signal: AbortSignal) => Promise<void>;
  onSaved: () => void;
}) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [source, setSource] = useState<"manual" | "profile">("manual");
  const [initialContact] = useState(() => initialFollowUpContact(initialFollowUp));
  const [name, setName] = useState(initialContact.name);
  const [email, setEmail] = useState(initialContact.email);
  const [phone, setPhone] = useState(initialContact.phone);
  const [details, setDetails] = useState(initialContact.details);
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const profile = confirmedProfile(user);

  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    const request = new AbortController();
    const timeout = window.setTimeout(() => request.abort(), 10_000);
    // Optional account lookup never blocks the manual contact form.
    void fetch("/api/auth/session", { signal: request.signal, cache: "no-store", credentials: "same-origin" })
      .then(async response => response.ok ? response.json() as Promise<AuthSession> : null)
      .then(session => { if (!request.signal.aborted) setUser(confirmedProfile(session?.user)); })
      .catch(() => { /* Manual contact stays available when sign-in is unavailable. */ })
      .finally(() => window.clearTimeout(timeout));
    return () => { request.abort(); window.clearTimeout(timeout); controller.current?.abort(); controller.current = null; };
  }, []);

  function chooseSource(next: "manual" | "profile") {
    setSource(next);
    setConsent(false);
    setError("");
    if (next === "profile" && profile) {
      setName(profile.displayName || "");
      setEmail(profile.email);
    } else {
      setName("");
      setEmail("");
    }
  }

  async function submit() {
    if (saving) return;
    const contact = { source, name: name.trim(), email: email.trim(), phone: phone.trim(), details, consent };
    const invalid = contactError(contact);
    if (invalid) { setError(invalid); return; }
    const request = new AbortController();
    controller.current = request;
    setSaving(true); setError("");
    const timeout = window.setTimeout(() => request.abort(), 20_000);
    try {
      await onSubmit(contact, request.signal);
      if (!request.signal.aborted && controller.current === request) onSaved();
    } catch (cause) {
      if (controller.current === request) setError(cause instanceof Error && cause.name !== "AbortError" ? cause.message : "We couldn’t confirm your request was saved. Please try again.");
    } finally {
      window.clearTimeout(timeout);
      if (controller.current === request) { controller.current = null; setSaving(false); }
    }
  }

  return <form className="ob-follow-up-form" onSubmit={event => { event.preventDefault(); void submit(); }} aria-labelledby="ob-follow-up-title">
    <button type="button" className="ob-text-button" onClick={onBack}><ArrowLeft size={14} />Back to conversation</button>
    <span className="ob-follow-up-icon"><Mail size={20} /></span>
    <h3 id="ob-follow-up-title" ref={title} tabIndex={-1}>Let’s keep in touch.</h3>
    <p>{claimed ? "Leave a way for this business to follow up when they’re available. A reply isn’t guaranteed." : "This business hasn’t registered with Openbookly yet. Your request will be held for them if they join within 90 days. A reply isn’t guaranteed."}</p>
    <label className="ob-follow-up-field">Follow-up details <span>(optional)</span><textarea value={details} onChange={event => { setDetails(event.target.value); setConsent(false); }} maxLength={FOLLOW_UP_DETAILS_MAX_LENGTH} rows={4} placeholder="What would you like help with? Include any useful timing or preferences." aria-describedby="ob-follow-up-details-hint" disabled={saving} /><small id="ob-follow-up-details-hint" className="ob-follow-up-field-hint">{details.length.toLocaleString()} / 2,000 characters</small></label>
    {profile && <fieldset className="ob-follow-up-source"><legend>Which contact details would you like to share?</legend>
      <label><input type="radio" name="contact-source" value="profile" checked={source === "profile"} onChange={() => chooseSource("profile")} disabled={saving} /><span>Use my account email<strong>{profile.email}</strong></span></label>
      <label><input type="radio" name="contact-source" value="manual" checked={source === "manual"} onChange={() => chooseSource("manual")} disabled={saving} /><span>Enter contact details myself</span></label>
    </fieldset>}
    <label className="ob-follow-up-field">Name <span>(optional)</span><input autoComplete="name" value={name} onChange={event => { setName(event.target.value); setConsent(false); }} maxLength={120} disabled={saving} /></label>
    <label className="ob-follow-up-field">Email <span>{source === "profile" ? "(from your account)" : "(email or phone required)"}</span><input type="email" autoComplete="email" value={email} onChange={event => { setEmail(event.target.value); setConsent(false); }} maxLength={254} readOnly={source === "profile"} disabled={saving} /></label>
    <label className="ob-follow-up-field">Phone <span>(optional if you add email)</span><input type="tel" autoComplete="tel" value={phone} onChange={event => { setPhone(event.target.value); setConsent(false); }} maxLength={50} disabled={saving} /></label>
    <label className="ob-follow-up-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} disabled={saving} /><span>I agree to share my contact information and follow-up details with this business so they can respond to my request.</span></label>
    <p className="ob-follow-up-privacy">Optional. Your contact information and follow-up details stay separate from the AI. The request and conversation are kept for up to 90 days.</p>
    {error && <p className="ob-follow-up-error" role="alert">{error}</p>}
    <button type="submit" className="ob-follow-up-submit" disabled={saving}>{saving ? <><LoaderCircle size={16} className="ob-spin" />Saving your request…</> : <>Request follow-up<ArrowUpRight size={16} /></>}</button>
  </form>;
}
