import type Stripe from "stripe";
import { getDb } from "@/lib/server/db";
import { assertStripeMode, getStripe, synchronizeSubscription } from "@/lib/server/stripe";
import { ApiError, apiError, readTextBody } from "@/lib/server/security";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new ApiError(503, "The billing webhook is not configured.", "setup_required");
    const signature = request.headers.get("stripe-signature");
    if (!signature) throw new ApiError(400, "A Stripe signature is required.", "invalid_signature");
    const stripe = getStripe();
    const raw = await readTextBody(request, 1_000_000);
    let event: Stripe.Event;
    try { event = stripe.webhooks.constructEvent(raw, signature, secret); }
    catch { throw new ApiError(400, "The Stripe signature is invalid.", "invalid_signature"); }
    assertStripeMode(event.livemode);
    const { data: processed, error } = await getDb().from("stripe_events").select("id").eq("id", event.id).maybeSingle();
    if (error) throw error;
    if (processed) return Response.json({ received: true });
    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      if (session.metadata?.platform === "openbookly" && session.mode === "subscription" && session.subscription) {
        await synchronizeSubscription(stripe, event, typeof session.subscription === "string" ? session.subscription : session.subscription.id);
      }
    } else if (["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)) {
      await synchronizeSubscription(stripe, event, (event.data.object as Stripe.Subscription).id);
    }
    return Response.json({ received: true });
  } catch (error) { return apiError(error); }
}
