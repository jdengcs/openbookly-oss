import { z } from "zod";
import { SUPPORT_EMAIL } from "@/lib/site";
import { ownedBusiness, requireUser } from "@/lib/server/businesses";
import { consumeLimit } from "@/lib/server/db";
import { assertStripeMode, ensureCustomer, getStripe, reconcileBusinessSubscription, subscriptionIsOpen, validatePremiumPrice } from "@/lib/server/stripe";
import { ApiError, apiError, appOrigin, assertSameOrigin, idSchema, readBody } from "@/lib/server/security";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(true);
    const { businessId } = await readBody(request, z.object({ businessId: idSchema }).strict());
    const business = await ownedBusiness(businessId, user.id);
    if (business.complimentary_until && new Date(business.complimentary_until).getTime() > Date.now()) {
      throw new ApiError(409, "This business already has complimentary Premium access. No subscription is needed while that access is active.", "complimentary_active");
    }
    if (/^(?:sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY || "") && process.env.BILLING_LAUNCH_ENABLED !== "true") {
      throw new ApiError(503, "Paid subscriptions are coming soon. Your free business profile and AI answers are available now.", "billing_launch_pending");
    }
    if (!process.env.OPENAI_API_KEY || process.env.OPENAI_PREMIUM_ENABLED !== "true" || process.env.OPENAI_PREMIUM_MODEL !== "gpt-6-astra") {
      throw new ApiError(503, "Premium is being connected. Please try again soon.", "setup_required");
    }
    await consumeLimit(`checkout:${user.id}`, 10, 3600);
    const stripe = getStripe();
    const priceId = await validatePremiumPrice(stripe);
    const customer = await ensureCustomer(stripe, business);
    // Snapshot checkout sessions first. A checkout which completes before the
    // subsequent subscription check must not permit another purchase.
    const sessions = await stripe.checkout.sessions.list({ customer, limit: 100 });
    const subscriptions = await stripe.subscriptions.list({ customer, status: "all", limit: 100 });
    if (sessions.has_more || subscriptions.has_more) throw new ApiError(409, `Your billing history needs a review. Contact ${SUPPORT_EMAIL} before starting another subscription.`, "billing_history_review");
    if (subscriptions.data.some(subscriptionIsOpen)) {
      throw new ApiError(409, "This business already has a subscription. Open billing to manage it.", "subscription_exists");
    }
    // A missed cancellation webhook must be recovered before a new subscription
    // can replace the old mapping. The current provider read is fenced in the DB.
    if (business.stripe_subscription_id) {
      await reconcileBusinessSubscription(stripe, business, { discover: false });
      const current = await ownedBusiness(business.id, user.id);
      if (!["canceled", "incomplete_expired"].includes(current.subscription_status)) throw new ApiError(409, "This business already has a subscription. Open billing to manage it.", "subscription_exists");
    }
    const existing = sessions.data.find(session => session.status === "open" && session.metadata?.business_id === business.id && session.metadata.owner_id === user.id && session.metadata.platform === "openbookly" && session.mode === "subscription" && session.client_reference_id === business.id);
    if (existing?.url) {
      assertStripeMode(existing.livemode);
      const items = await stripe.checkout.sessions.listLineItems(existing.id, { limit: 2 });
      if (items.has_more || items.data.length !== 1 || items.data[0].price?.id !== priceId || items.data[0].quantity !== 1) throw new ApiError(409, `Your open checkout needs a review. Contact ${SUPPORT_EMAIL}.`, "checkout_plan_mismatch");
      return Response.json({ url: existing.url }, { headers: { "Cache-Control": "no-store" } });
    }
    const metadata = { business_id: business.id, owner_id: user.id, platform: "openbookly" };
    const origin = appOrigin();
    const session = await stripe.checkout.sessions.create({
      mode: "subscription", customer,
      client_reference_id: business.id, metadata,
      subscription_data: { metadata },
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${origin}/dashboard?business=${business.id}&billing=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/dashboard?business=${business.id}&billing=canceled`,
      custom_text: { submit: { message: "Premium is $20 per month per business. AI answers are subject to fair-use limits. Cancel anytime through your billing dashboard." } },
    }, { idempotencyKey: `openbookly-checkout-${business.id}-${sessions.data[0]?.id || "first"}` });
    if (!session.url) throw new Error("CheckoutUrlMissing");
    return Response.json({ url: session.url }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
