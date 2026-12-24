"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SUPPORT_EMAIL } from "@/lib/site";
import { ArrowRight, Check, CreditCard, ExternalLink, LoaderCircle, RefreshCw, ShieldCheck, Sparkles, Star } from "lucide-react";
import type { Business } from "@/lib/types";
import { PREMIUM_REQUESTS_PER_WINDOW } from "@/lib/plan-limits";
import { trackAction } from "@/lib/analytics";
import { apiRequest, Notice, readableError } from "./shared";
import { billingNeedsConfirmation, confirmSubscription, subscriptionCheckUncertain, subscriptionPeriodLabel, type BillingConfirmationState } from "./billing-confirmation";

export function BillingPanel({ business, paymentReturn, checkoutSessionId = null, onBusinessUpdated }: { business: Business; paymentReturn: string | null; checkoutSessionId?: string | null; onBusinessUpdated: (business: Business) => void }) {
  const [pending, setPending] = useState<"checkout" | "portal" | null>(null);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<BillingConfirmationState>({ phase: billingNeedsConfirmation(paymentReturn) ? "checking" : "idle" });
  const confirmationRequest = useRef<AbortController | null>(null);
  const billingRequest = useRef<AbortController | null>(null);
  const premium = business.premium === true;
  const complimentary = premium && business.premiumSource === "complimentary";
  const canStartSubscription = !premium && ["", "free", "none", "canceled", "incomplete_expired"].includes(business.subscriptionStatus);
  const hasBilling = business.subscriptionStatus !== "free" && business.subscriptionStatus !== "none" && !!business.subscriptionStatus;
  const periodLabel = subscriptionPeriodLabel(business);
  const checking = confirmation.phase === "checking";
  const checkoutBlocked = subscriptionCheckUncertain(confirmation);

  const refreshSubscription = useCallback(async () => {
    confirmationRequest.current?.abort();
    const request = new AbortController();
    confirmationRequest.current = request;
    setConfirmation({ phase: "checking" }); setError("");
    try {
      const result = await confirmSubscription(business.id, paymentReturn === "success" ? checkoutSessionId : null, request.signal);
      if (request.signal.aborted) return;
      onBusinessUpdated(result.business);
      setConfirmation({ phase: "settled", result });
    } catch (cause) {
      if (!request.signal.aborted) setConfirmation({ phase: "failed", error: readableError(cause) });
    } finally {
      if (!request.signal.aborted) confirmationRequest.current = null;
    }
  }, [business.id, checkoutSessionId, paymentReturn, onBusinessUpdated]);

  useEffect(() => {
    setPending(null);
    if (billingNeedsConfirmation(paymentReturn)) void refreshSubscription();
    else setConfirmation({ phase: "idle" });
    return () => {
      confirmationRequest.current?.abort(); confirmationRequest.current = null;
      billingRequest.current?.abort(); billingRequest.current = null;
    };
  }, [paymentReturn, refreshSubscription]);

  async function openBilling(action: "checkout" | "portal") {
    if (billingRequest.current || checking || (action === "checkout" && checkoutBlocked)) return;
    const request = new AbortController();
    billingRequest.current = request;
    setPending(action); setError("");
    try {
      const { url } = await apiRequest<{ url: string }>(`/api/billing/${action}`, { method: "POST", body: JSON.stringify({ businessId: business.id }), signal: request.signal });
      if (request.signal.aborted) return;
      const target = new URL(url);
      if (target.protocol !== "https:" || !["checkout.stripe.com", "billing.stripe.com"].includes(target.hostname)) throw new Error("The payment link was unavailable. Please try again.");
      trackAction(action === "checkout" ? "billing_checkout_start" : "billing_portal_open");
      window.location.assign(target.href);
    } catch (cause) { if (!request.signal.aborted) { setError(readableError(cause)); setPending(null); } }
    finally { if (!request.signal.aborted) billingRequest.current = null; }
  }

  return <><div className="ob-page-heading"><div><span className="ob-eyebrow">A PLAN THAT GROWS WITH YOUR PLACE</span><h1>Free to start. Room to shine.</h1><p>Manage your plan for {business.name}.</p></div></div><Notice message={error} />
    <BillingConfirmationNotice state={confirmation} />
    <div className="ob-payment-confirming"><button className="ob-text-link" disabled={checking || !!pending} onClick={() => void refreshSubscription()}>{checking ? <LoaderCircle size={15} className="ob-spin" /> : <RefreshCw size={15} />}{checking ? "Checking subscription…" : "Refresh subscription status"}</button></div>
    <section className="ob-current-plan"><span className={premium ? "ob-current-plan-icon is-premium" : "ob-current-plan-icon"}>{premium ? <Star size={24} fill="currentColor" /> : <CreditCard size={24} />}</span><div><span className="ob-small-label">YOUR CURRENT PLAN</span><h2>Openbookly {premium ? "Premium" : "Free"}</h2><p>{complimentary ? "Complimentary access. No subscription required." : premium ? "$20 / month for this business" : "Your profile and AI assistant, at no cost."}</p>{periodLabel && <p>{periodLabel}</p>}</div><span className={`ob-status-pill ${premium ? "ob-status-gold" : ""}`}>{complimentary ? "Complimentary Premium" : premium ? "Premium active" : "Free plan"}</span></section>
    {hasBilling && !premium && <Notice kind="info" message={`Your subscription status is ${business.subscriptionStatus.replaceAll("_", " ")}. Open billing to review your payment details or subscription.`} />}
    <div className="ob-billing-grid"><section className="ob-card ob-free-plan"><span className="ob-small-label">A WARM WELCOME, INCLUDED</span><h2>Openbookly Free</h2><div className="ob-price">$0<span> / always</span></div><p>The essentials to get your business answering.</p><ul className="ob-plan-features"><li><Check size={17} /> Your claimed business profile</li><li><Check size={17} /> An AI assistant for customer questions</li><li><Sparkles size={17} /> AI model: GPT-5.6 Luna</li><li><Check size={17} /> Your text knowledge base</li><li><Check size={17} /> Public, no-login customer conversations</li></ul><span className="ob-plan-footer-note">{premium ? "Everything here is included in Premium." : "You’re on this plan. Make yourself at home."}</span></section><section className="ob-premium-plan"><span className="ob-premium-plan-top"><Star size={16} fill="currentColor" /> A LITTLE MORE SHINE</span><div className="ob-premium-plan-content"><span className="ob-small-label">STAND OUT IN YOUR NEIGHBORHOOD</span><h2>Openbookly Premium <Star size={23} fill="currentColor" /></h2><div className="ob-price">{complimentary ? "$0" : "$20"}<span>{complimentary ? " / complimentary access" : " / month per business"}</span></div><p>More visibility. More capable answers.</p><ul className="ob-plan-features"><li><Check size={17} /> Everything in Openbookly Free</li><li><Star size={17} /> A gold star on your map marker</li><li><Sparkles size={17} /> AI model: GPT-6 Astra</li><li><Check size={17} /> Up to {PREMIUM_REQUESTS_PER_WINDOW} AI requests per business every 24 hours</li></ul><button className="ob-button ob-button-dark ob-button-full" disabled={!!pending || complimentary || checking || (canStartSubscription && checkoutBlocked)} onClick={() => openBilling(canStartSubscription ? "checkout" : "portal")}>{pending ? <LoaderCircle size={17} className="ob-spin" /> : null}{pending ? "Opening secure billing…" : complimentary ? "Complimentary access is active" : checking ? "Checking your subscription…" : canStartSubscription && checkoutBlocked ? "Refresh your subscription to continue" : premium ? "Manage your subscription" : canStartSubscription ? "Give your business a gold star" : "Review your subscription"}{!pending && <ArrowRight size={17} />}</button><span className="ob-premium-fine-print">{complimentary ? "No payment is collected for complimentary access · Fair-use allowance applies" : "Monthly billing · Monthly fair-use allowance applies"}</span></div></section></div>
    <p className="ob-premium-limits">Premium’s {PREMIUM_REQUESTS_PER_WINDOW} AI requests are shared across all customers of this business. Each question or follow-up uses one request; unsuccessful attempts can count. The allowance resets 24 hours after the first request in the current window. Monthly fair-use limits may pause answers before this request ceiling. When an allowance is reached, AI answers pause and customers are asked to try later; Premium does not switch to the Free model. Your gold star stays active while Premium access is active. You can cancel through your billing portal.</p><section className="ob-card ob-billing-management"><span className="ob-billing-lock"><ShieldCheck size={24} /></span><div><h3>Payments, kept simple.</h3><p>Secure payments are handled by Stripe. Use your billing portal to view invoices, update a payment method, or cancel your subscription.</p></div>{hasBilling && <button className="ob-button ob-button-outline" disabled={!!pending || checking} onClick={() => openBilling("portal")}>{pending === "portal" ? <LoaderCircle size={16} className="ob-spin" /> : <ExternalLink size={16} />} Open billing portal</button>}</section><div className="ob-billing-help"><p>Premium is attached to this business. Each additional business has its own plan.</p><p>Need a hand with billing? <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p></div>
  </>;
}


export function BillingConfirmationNotice({ state }: { state: BillingConfirmationState }) {
  if (state.phase === "idle") return null;
  if (state.phase === "checking") return <Notice kind="info" message="Checking your subscription with Stripe…" />;
  if (state.phase === "failed") return <Notice message={state.error} />;
  const { status, business } = state.result;
  if (status === "active" && business.premium === true && business.premiumSource === "stripe") {
    return <Notice kind="success" message="Your Premium subscription is active. Your business now has its gold star and enhanced AI answers." />;
  }
  if (status === "pending") return <Notice kind="info" message="Your payment is still being confirmed. Please wait a moment, then refresh your subscription status before starting another checkout." />;
  if (status === "incomplete") return <Notice kind="info" message="Checkout hasn’t been completed. Continue checkout when you’re ready, or keep using your current plan." />;
  if (status === "expired") return <Notice kind="info" message="That checkout has expired. Your current plan is shown below. You can start a new checkout when you’re ready." />;
  return <Notice kind="info" message="Your subscription status is up to date. Your current plan is shown below." />;
}
