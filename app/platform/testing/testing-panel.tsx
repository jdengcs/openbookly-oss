"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import type { DeveloperSettings } from "@/lib/platform-types";
import { apiRequest, readableError } from "@/components/business/shared";

export function TestingPanel({ initialSettings }: { initialSettings: DeveloperSettings }) {
  const [settings, setSettings] = useState(initialSettings);
  const [email, setEmail] = useState("");
  const [businessId, setBusinessId] = useState(initialSettings.businesses[0]?.id || "");
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState("Production feature verification");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const selected = settings.businesses.find(business => business.id === businessId);

  async function update(path: string, body: unknown, message: string) {
    setPending(true); setError(""); setSuccess("");
    try {
      await apiRequest(path, { method: "POST", body: JSON.stringify(body) });
      const fresh = await apiRequest<DeveloperSettings>("/api/platform/developers");
      setSettings(fresh); setSuccess(message);
      if (!businessId) setBusinessId(fresh.businesses[0]?.id || "");
    } catch (cause) { setError(readableError(cause)); }
    finally { setPending(false); }
  }
  function addAccount(event: FormEvent) {
    event.preventDefault();
    void update("/api/platform/developers", { email: email.trim(), active: true }, "Developer account access is enabled.");
  }
  function grant(event: FormEvent) {
    event.preventDefault();
    void update("/api/platform/premium", { businessId, enabled: true, days, reason }, "Complimentary Premium is active for the selected business.");
  }

  return <div className="op-testing"><div className="op-title-row"><div><p className="op-eyebrow">PRIVATE TESTING</p><h1>Try the full experience.</h1><p>Complimentary access for developer-owned businesses. Payment records stay unchanged.</p></div></div>
    {error && <p className="op-testing-error" role="alert">{error}</p>}{success && <p className="op-testing-success" role="status">{success}</p>}
    <section className="op-panel"><h2>Developer accounts</h2><p>Accounts must already have a confirmed email. Enabling developer access grants 30 days of complimentary Premium to their existing businesses and each new business they claim. Longer grants stay intact. This does not grant administrator access.</p><form onSubmit={addAccount} className="op-testing-form"><label htmlFor="developer-email">Account email<input id="developer-email" type="email" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} autoComplete="off" /></label><button className="op-button" disabled={pending}>{pending ? "Saving…" : "Enable developer account"}</button></form><div className="op-table-wrap"><table className="op-table"><thead><tr><th>Email</th><th>Access</th><th>Change</th></tr></thead><tbody>{settings.accounts.map(account => <tr key={account.userId}><th>{account.email}</th><td>{account.active ? "Enabled" : "Disabled"}</td><td><button className="op-testing-text-button" disabled={pending} onClick={() => void update("/api/platform/developers", { email: account.email, active: !account.active }, account.active ? "Developer access is disabled. Its complimentary benefits are no longer active." : "Developer access is enabled.")}>{account.active ? "Disable" : "Enable"}</button></td></tr>)}</tbody></table></div></section>
    <section className="op-panel"><h2>Complimentary Premium</h2><p>Extend or end access for a business its owner has already claimed. Grants expire automatically, remain subject to AI allowances, and are recorded in the private audit history.</p>{!settings.businesses.length ? <p>No developer-owned business has been claimed yet. The owner should claim their business from the map first.</p> : <form onSubmit={grant} className="op-testing-form"><label htmlFor="developer-business">Claimed business<select id="developer-business" value={businessId} onChange={event => setBusinessId(event.target.value)} required>{settings.businesses.map(business => <option key={business.id} value={business.id}>{business.name} — {business.address} ({business.ownerEmail})</option>)}</select></label>{selected && <p>Current access: {selected.premiumSource === "complimentary" ? "Complimentary through " + new Date(selected.complimentaryUntil!).toLocaleDateString() : selected.premiumSource === "stripe" ? "Paid subscription" : "Free"}. Stripe status: {selected.subscriptionStatus.replaceAll("_", " ")}.</p>}<label htmlFor="developer-days">Days of access<input id="developer-days" type="number" min={1} max={365} value={days} onChange={event => setDays(Number(event.target.value))} required /></label><label htmlFor="developer-reason">Reason<input id="developer-reason" value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} /></label><div className="op-testing-actions"><button className="op-button" disabled={pending}>{pending ? "Saving…" : "Grant complimentary Premium"}</button><button type="button" className="op-testing-text-button" disabled={pending || !selected?.complimentaryUntil} onClick={() => void update("/api/platform/premium", { businessId, enabled: false, days: 30, reason: reason.trim() || "Administrator ended complimentary testing access" }, "Complimentary access has ended. Any paid subscription remains unchanged.")}>End complimentary access</button></div></form>}</section>
  </div>;
}
