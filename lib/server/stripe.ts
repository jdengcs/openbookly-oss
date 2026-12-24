import "server-only";
import { SUPPORT_EMAIL } from "@/lib/site";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { BusinessRow, ownedBusiness } from "./businesses";
import { getDb } from "./db";
import { ApiError } from "./security";

export function getStripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) throw new ApiError(503, "Payments are waiting for setup. Please try again soon.", "setup_required");
  return new Stripe(process.env.STRIPE_SECRET_KEY, { maxNetworkRetries: 1, timeout: 15_000 });
}

export function assertStripeMode(livemode: boolean): void {
  const key = process.env.STRIPE_SECRET_KEY || "";
  if (!/^(?:sk|rk)_(?:live|test)_/.test(key)) throw new ApiError(503, "Payments are waiting for setup. Please try again soon.", "setup_required");
  if (livemode !== /^(?:sk|rk)_live_/.test(key)) {
    throw new ApiError(409, "This billing record belongs to a different payment environment.", "billing_mode_mismatch");
  }
}

export function premiumPriceId(): string {
  const priceId = process.env.STRIPE_PREMIUM_PRICE_ID;
  if (!priceId) throw new ApiError(503, "Premium pricing is being connected. Please try again soon.", "setup_required");
  return priceId;
}

export async function validatePremiumPrice(stripe: Stripe): Promise<string> {
  const id = premiumPriceId();
  const price = await stripe.prices.retrieve(id);
  assertStripeMode(price.livemode);
  if (!price.active || price.currency !== "usd" || price.unit_amount !== 2000 || price.type !== "recurring" || price.billing_scheme !== "per_unit" || price.transform_quantity || price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 || price.recurring.usage_type !== "licensed") {
    throw new ApiError(503, "The $20 monthly plan needs to be configured. Please try again soon.", "setup_required");
  }
  return id;
}

const terminalStatuses = new Set(["canceled", "incomplete_expired"]);
export const subscriptionIsOpen = (subscription: Pick<Stripe.Subscription, "status">) => !terminalStatuses.has(subscription.status);

function customerId(customer: string | { id: string } | null): string | null {
  return typeof customer === "string" ? customer : customer?.id || null;
}

function assertSubscriptionOwner(subscription: Stripe.Subscription, business: BusinessRow): void {
  assertStripeMode(subscription.livemode);
  if (subscription.metadata.platform !== "openbookly" || subscription.metadata.business_id !== business.id || subscription.metadata.owner_id !== business.owner_id || customerId(subscription.customer) !== business.stripe_customer_id) {
    throw new ApiError(409, "This subscription could not be matched to your business.", "subscription_mismatch");
  }
}

function subscriptionState(subscription: Stripe.Subscription) {
  const matchingItems = subscription.items.data.filter(item => item.price.id === premiumPriceId() && item.quantity === 1);
  const validPlan = matchingItems.length === 1 && subscription.items.data.length === 1 && !subscription.items.has_more;
  const periodEnd = matchingItems[0]?.current_period_end;
  return {
    p_subscription_id: subscription.id,
    // A canceled historical price is still terminal; it must not prevent a new
    // correctly priced subscription from replacing the old mapping.
    p_status: validPlan || terminalStatuses.has(subscription.status) ? subscription.status : "invalid_plan",
    p_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    p_cancel_at_period_end: subscription.cancel_at_period_end || (!!periodEnd && subscription.cancel_at === periodEnd),
  };
}

async function withBillingLease<T>(businessId: string, operation: (token: string) => Promise<T>): Promise<T> {
  const db = getDb();
  const key = `stripe:${businessId}`;
  const token = randomUUID();
  const { data: acquired, error } = await db.rpc("acquire_operation_lock", { p_key: key, p_token: token, p_seconds: 90 });
  if (error) throw error;
  if (acquired !== true) throw new ApiError(409, "Another billing update is being processed. Please retry.", "billing_update_busy");
  try { return await operation(token); }
  finally {
    const { error: releaseError } = await db.rpc("release_operation_lock", { p_key: key, p_token: token });
    if (releaseError) console.error("Billing lease release deferred until expiry");
  }
}

export type BillingConfirmationStatus = "active" | "pending" | "incomplete" | "expired" | "updated";

/** Recover verified provider state independently of webhook delivery. Internal
 * reconciliation records never masquerade as Stripe events or move their watermark. */
export async function reconcileBusinessSubscription(stripe: Stripe, original: BusinessRow, options: { sessionId?: string; discover?: boolean } = {}): Promise<BillingConfirmationStatus> {
  return withBillingLease(original.id, async token => {
    let business = await ownedBusiness(original.id, original.owner_id);
    let receiptSubscriptionId: string | null = null;
    let receiptStatus: BillingConfirmationStatus | null = null;
    let receiptPaid = false;
    if (options.sessionId) {
      let session: Stripe.Checkout.Session;
      try { session = await stripe.checkout.sessions.retrieve(options.sessionId); }
      catch (error) {
        if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "resource_missing") {
          throw new ApiError(404, "This checkout could not be found for your business.", "checkout_not_found");
        }
        throw error;
      }
      assertStripeMode(session.livemode);
      if (!business.stripe_customer_id || session.mode !== "subscription" || session.metadata?.platform !== "openbookly" || session.metadata.business_id !== business.id || session.metadata.owner_id !== business.owner_id || session.client_reference_id !== business.id || customerId(session.customer) !== business.stripe_customer_id) {
        throw new ApiError(404, "This checkout could not be found for your business.", "checkout_not_found");
      }
      receiptSubscriptionId = customerId(session.subscription);
      receiptPaid = session.status === "complete" && ["paid", "no_payment_required"].includes(session.payment_status);
      receiptStatus = session.status === "expired" ? "expired" : session.status === "open" ? "incomplete" : "pending";
    }
    if (!business.stripe_customer_id) return "updated";

    const apply = async (subscription: Stripe.Subscription) => {
      assertSubscriptionOwner(subscription, business);
      const state = subscriptionState(subscription);
      const { error } = await getDb().rpc("reconcile_stripe_subscription_fenced", {
        p_reconciliation_id: `internal:billing:${randomUUID()}`,
        p_business_id: business.id, p_owner_id: business.owner_id, p_customer_id: business.stripe_customer_id,
        p_expected_subscription_id: business.stripe_subscription_id,
        ...state, p_lock_token: token,
      });
      if (error) throw error;
      business = { ...business, stripe_subscription_id: subscription.id, subscription_status: state.p_status, subscription_period_end: state.p_period_end, cancel_at_period_end: state.p_cancel_at_period_end };
      return state;
    };

    let mapped: Stripe.Subscription | null = null;
    if (business.stripe_subscription_id) {
      mapped = await stripe.subscriptions.retrieve(business.stripe_subscription_id);
      await apply(mapped);
    }
    // A receipt can be old, unfinished or expired. Current mapped billing wins;
    // otherwise search this owned customer for a newer subscription whose webhook
    // was missed before considering the receipt's subscription as a fallback.
    let targetId: string | null = null;
    if (options.discover !== false && (!mapped || !subscriptionIsOpen(mapped))) {
      const subscriptions = await stripe.subscriptions.list({ customer: business.stripe_customer_id!, status: "all", limit: 100 });
      if (subscriptions.has_more) throw new ApiError(409, `Your billing history needs a review. Contact ${SUPPORT_EMAIL} before starting another subscription.`, "billing_history_review");
      const owned = subscriptions.data.filter(subscription => subscription.metadata.platform === "openbookly" && subscription.metadata.business_id === business.id && subscription.metadata.owner_id === business.owner_id && subscriptionIsOpen(subscription));
      if (owned.length > 1) throw new ApiError(409, `More than one subscription needs review. Open billing or contact ${SUPPORT_EMAIL}.`, "multiple_subscriptions");
      targetId = owned[0]?.id || null;
    }
    if ((!mapped || !subscriptionIsOpen(mapped)) && !targetId && receiptPaid) targetId = receiptSubscriptionId;
    if (targetId && targetId !== mapped?.id) {
      // An unpaid receipt cannot establish its own new subscription mapping.
      // Existing mappings were refreshed from provider state above; a different
      // current subscription can also be recovered from its verified state.
      if (!options.sessionId || receiptPaid || targetId !== receiptSubscriptionId) {
        const candidate = await stripe.subscriptions.retrieve(targetId);
        assertSubscriptionOwner(candidate, business);
        // Never replace a newer terminal mapping with an ancient canceled receipt.
        if (!mapped || subscriptionIsOpen(candidate)) await apply(candidate);
      }
    }
    const active = ["active", "trialing"].includes(business.subscription_status) && !!business.subscription_period_end && new Date(business.subscription_period_end).getTime() > Date.now();
    if (active) return "active";
    if (receiptStatus && (!receiptPaid || !receiptSubscriptionId || ["incomplete", "past_due", "unpaid"].includes(business.subscription_status))) return receiptStatus;
    return "updated";
  });
}

export async function ensureCustomer(stripe: Stripe, business: BusinessRow): Promise<string> {
  if (business.stripe_customer_id) return business.stripe_customer_id;
  const customer = await stripe.customers.create({
    email: business.owner_email, name: business.name,
    metadata: { business_id: business.id, owner_id: business.owner_id, platform: "openbookly" },
  }, { idempotencyKey: `openbookly-customer-${business.id}` });
  const { error } = await getDb().from("businesses").update({ stripe_customer_id: customer.id })
    .eq("id", business.id).eq("owner_id", business.owner_id).is("stripe_customer_id", null);
  if (error) throw error;
  const { data, error: readError } = await getDb().from("businesses").select("stripe_customer_id").eq("id", business.id).eq("owner_id", business.owner_id).single();
  if (readError) throw readError;
  if (!data.stripe_customer_id) throw new ApiError(503, "We could not connect billing. Please try again.");
  return data.stripe_customer_id;
}

export async function synchronizeSubscription(stripe: Stripe, event: Stripe.Event, subscriptionId: string): Promise<void> {
  const initial = await stripe.subscriptions.retrieve(subscriptionId);
  assertStripeMode(initial.livemode);
  if (initial.metadata.platform !== "openbookly") return;
  const businessId = initial.metadata.business_id;
  const ownerId = initial.metadata.owner_id;
  if (!businessId || !ownerId) throw new Error("SubscriptionMetadataMissing");
  await withBillingLease(businessId, async token => {
    // The current-state read is inside the lease. Timestamp ordering alone is
    // insufficient for events created in the same second on separate workers.
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    assertStripeMode(subscription.livemode);
    if (subscription.metadata.business_id !== businessId || subscription.metadata.owner_id !== ownerId || subscription.metadata.platform !== "openbookly") throw new Error("SubscriptionMetadataChanged");
    // Stripe's customer portal can schedule the same end-of-period cancellation
    // with cancel_at while leaving the legacy boolean false. Keep entitlement
    // tied to subscription status and the paid period, not this display flag.
    const { error } = await getDb().rpc("apply_stripe_subscription_fenced", {
      p_event_id: event.id, p_event_type: event.type, p_event_created: event.created,
      p_business_id: businessId, p_owner_id: ownerId, p_customer_id: customerId(subscription.customer),
      ...subscriptionState(subscription),
      p_lock_token: token,
    });
    if (error) throw error;
  });
}
