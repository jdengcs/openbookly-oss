import type { Business } from "@/lib/types";

export type BillingConfirmation = {
  business: Business;
  status: "active" | "pending" | "incomplete" | "expired" | "updated";
};

export type BillingConfirmationState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "settled"; result: BillingConfirmation }
  | { phase: "failed"; error: string };

const retryDelays = [1_500, 3_000, 6_000];
// The server reconciliation may run for 60 seconds; allow its response to arrive.
const requestTimeout = 65_000;
const unavailable = "We couldn’t check your subscription. Please try again.";

class BillingUpdateBusy extends Error {}

function abortError() {
  return new DOMException("Subscription check canceled", "AbortError");
}

function waitForRetry(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const abort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, delay);
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function requestConfirmation(businessId: string, sessionId: string | null, signal: AbortSignal): Promise<BillingConfirmation> {
  if (signal.aborted) throw abortError();
  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => request.abort(), requestTimeout);
  try {
    const response = await fetch("/api/billing/confirm", {
      method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: request.signal,
      body: JSON.stringify({ businessId, ...(sessionId ? { sessionId } : {}) }),
    });
    const body = await response.json().catch(() => null);
    if (signal.aborted) throw abortError();
    if (request.signal.aborted) throw new Error("Checking your subscription took too long. Please try again.");
    if (!response.ok) {
      const message = typeof body?.error === "string" ? body.error : unavailable;
      if (response.status === 409 && body?.code === "billing_update_busy") throw new BillingUpdateBusy(message);
      throw new Error(message);
    }
    if (!body?.business || body.business.id !== businessId || !["active", "pending", "incomplete", "expired", "updated"].includes(body.status)) {
      throw new Error(unavailable);
    }
    // A successful redirect or complimentary grant never confirms a subscription.
    if (body.status === "active" && (body.business.premium !== true || body.business.premiumSource !== "stripe")) throw new Error(unavailable);
    return body as BillingConfirmation;
  } catch (cause) {
    if (signal.aborted) throw abortError();
    if (request.signal.aborted) throw new Error("Checking your subscription took too long. Please try again.");
    throw cause instanceof Error ? cause : new Error(unavailable);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

/** Reconcile with Stripe, with bounded retries only for an unsettled payment or an in-flight billing update. */
export async function confirmSubscription(businessId: string, sessionId: string | null, signal: AbortSignal): Promise<BillingConfirmation> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = await requestConfirmation(businessId, sessionId, signal);
      if (result.status !== "pending" || attempt === retryDelays.length) return result;
    } catch (cause) {
      if (!(cause instanceof BillingUpdateBusy) || attempt === retryDelays.length) throw cause;
    }
    await waitForRetry(retryDelays[attempt], signal);
  }
}

export function billingNeedsConfirmation(paymentReturn: string | null) {
  return ["success", "portal", "cancel", "canceled", "cancelled"].includes(paymentReturn || "");
}

export function subscriptionCheckUncertain(state: BillingConfirmationState) {
  return state.phase === "checking" || state.phase === "failed" || (state.phase === "settled" && state.result.status === "pending");
}

export function subscriptionPeriodLabel(business: Business) {
  if (business.premiumSource !== "stripe" || !business.premium || !business.subscriptionPeriodEnd) return null;
  const date = new Date(business.subscriptionPeriodEnd);
  if (!Number.isFinite(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
  if (business.cancelAtPeriodEnd) return `Premium access ends ${formatted}. Your subscription won’t renew.`;
  return business.subscriptionStatus === "trialing" ? `Your trial ends ${formatted}.` : `Next renewal: ${formatted}.`;
}
