import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ db: vi.fn(), stripe: vi.fn(), synchronize: vi.fn(), reconcile: vi.fn(), user: vi.fn(), owned: vi.fn(), limit: vi.fn(), customer: vi.fn(), price: vi.fn(), listSessions: vi.fn(), listSubscriptions: vi.fn(), createSession: vi.fn(), listLineItems: vi.fn(), createPortal: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({ getDb: mocks.db, consumeLimit: mocks.limit }));
vi.mock("@/lib/server/stripe", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/server/stripe")>(), getStripe: mocks.stripe, synchronizeSubscription: mocks.synchronize, reconcileBusinessSubscription: mocks.reconcile, ensureCustomer: mocks.customer, validatePremiumPrice: mocks.price }));
vi.mock("@/lib/server/businesses", () => ({ requireUser: mocks.user, ownedBusiness: mocks.owned }));
import { POST as webhook } from "../../app/api/stripe/webhook/route";
import { POST as checkout } from "../../app/api/billing/checkout/route";
import { POST as portal } from "../../app/api/billing/portal/route";
const webhookSecret = "whsec_test_only_secret";
const stripe = new Stripe("sk_test_fixture");

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", webhookSecret);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://openbookly.com");
  mocks.stripe.mockReturnValue(stripe);
  mocks.user.mockResolvedValue({ id: "owner" });
  mocks.owned.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111" });
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) };
  query.select.mockReturnValue(query); query.eq.mockReturnValue(query);
  mocks.db.mockReturnValue({ from: vi.fn().mockReturnValue(query) });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

function readyCheckout() {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture");
  vi.stubEnv("OPENAI_API_KEY", "test");
  vi.stubEnv("OPENAI_PREMIUM_ENABLED", "true");
  vi.stubEnv("OPENAI_PREMIUM_MODEL", "gpt-6-astra");
  mocks.stripe.mockReturnValue({ subscriptions: { list: mocks.listSubscriptions }, checkout: { sessions: { list: mocks.listSessions, create: mocks.createSession, listLineItems: mocks.listLineItems } }, billingPortal: { sessions: { create: mocks.createPortal } } });
  mocks.customer.mockResolvedValue("cus_one"); mocks.price.mockResolvedValue("price_one");
  mocks.listSessions.mockResolvedValue({ data: [] });
  mocks.listSubscriptions.mockResolvedValue({ data: [] });
  mocks.createSession.mockResolvedValue({ url: "https://checkout.stripe.com/test" });
  return () => new Request("https://openbookly.com/api/billing/checkout", { method: "POST", headers: { origin: "https://openbookly.com", "content-type": "application/json" }, body: JSON.stringify({ businessId: "11111111-1111-4111-8111-111111111111" }) });
}

describe("Stripe signature and purchase boundaries", () => {
  it("cancels an oversized chunked webhook before draining an undeclared body", async () => {
    let pulled = 0;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 40) controller.close();
        else controller.enqueue(new Uint8Array(65_536));
      },
      cancel,
    }, { highWaterMark: 0 });
    const request = new Request("https://openbookly.com/api/stripe/webhook", {
      method: "POST", headers: { "stripe-signature": "invalid" }, body: stream, duplex: "half",
    } as RequestInit);
    const response = await webhook(request);
    expect(response.status).toBe(413);
    expect(pulled).toBeLessThan(40);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
    expect(mocks.db).not.toHaveBeenCalled();
    expect(mocks.synchronize).not.toHaveBeenCalled();
  });
  it("preserves signed whitespace and Unicode split across request chunks", async () => {
    const raw = ` ${JSON.stringify({ id: "evt_unicode", livemode: false, type: "customer.subscription.updated", created: Math.floor(Date.now() / 1000), data: { object: { id: "sub_one", metadata: { note: "咖啡 ☕" } } } })}\n`;
    const signature = stripe.webhooks.generateTestHeaderString({ payload: raw, secret: webhookSecret });
    const bytes = new TextEncoder().encode(raw);
    let index = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(controller) { if (index === bytes.length) controller.close(); else controller.enqueue(bytes.slice(index, ++index)); } });
    const response = await webhook(new Request("https://openbookly.com/api/stripe/webhook", {
      method: "POST", headers: { "stripe-signature": signature }, body: stream, duplex: "half",
    } as RequestInit));
    expect(response.status).toBe(200);
    expect(mocks.synchronize.mock.calls[0][2]).toBe("sub_one");
  });
  it("rejects unsigned and tampered webhook bodies before database access", async () => {
    const raw = JSON.stringify({ id: "evt_test", type: "customer.subscription.updated", data: { object: { id: "sub_one" } } });
    const unsigned = await webhook(new Request("https://openbookly.com/api/stripe/webhook", { method: "POST", body: raw }));
    expect(unsigned.status).toBe(400);
    const signature = stripe.webhooks.generateTestHeaderString({ payload: raw, secret: webhookSecret });
    const tampered = await webhook(new Request("https://openbookly.com/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": signature }, body: raw.replace("sub_one", "sub_other") }));
    expect(tampered.status).toBe(400);
    expect(mocks.db).not.toHaveBeenCalled();
    expect(mocks.synchronize).not.toHaveBeenCalled();
  });
  it("dispatches a correctly signed subscription event to live-state synchronization", async () => {
    const raw = JSON.stringify({ id: "evt_test", livemode: false, type: "customer.subscription.updated", created: Math.floor(Date.now() / 1000), data: { object: { id: "sub_one" } } });
    const signature = stripe.webhooks.generateTestHeaderString({ payload: raw, secret: webhookSecret });
    const result = await webhook(new Request("https://openbookly.com/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": signature }, body: raw }));
    expect(result.status).toBe(200);
    expect(mocks.synchronize.mock.calls[0][2]).toBe("sub_one");
  });
  it("does not create checkout before premium serving has been verified", async () => {
    vi.stubEnv("OPENAI_PREMIUM_ENABLED", "false");
    const result = await checkout(new Request("https://openbookly.com/api/billing/checkout", { method: "POST", headers: { origin: "https://openbookly.com", "content-type": "application/json" }, body: JSON.stringify({ businessId: "11111111-1111-4111-8111-111111111111" }) }));
    expect(result.status).toBe(503);
    expect((await result.json()).error).toMatch(/Premium is being connected/);
    expect(mocks.stripe).not.toHaveBeenCalled();
  });
  it("rejects client pricing and checkout return URL overrides", async () => {
    const result = await checkout(new Request("https://openbookly.com/api/billing/checkout", { method: "POST", headers: { origin: "https://openbookly.com", "content-type": "application/json" }, body: JSON.stringify({ businessId: "11111111-1111-4111-8111-111111111111", price: 1, returnUrl: "https://evil.example" }) }));
    expect(result.status).toBe(400);
    expect(mocks.stripe).not.toHaveBeenCalled();
  });
  it("does not open a paid checkout while complimentary Premium is active", async () => {
    const request = readyCheckout();
    mocks.owned.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111", complimentary_until: new Date(Date.now() + 86400000).toISOString() });
    const response = await checkout(request());
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("complimentary_active");
    expect(mocks.stripe).not.toHaveBeenCalled();
  });
  it("keeps live paid subscriptions paused until the commercial launch gate is enabled", async () => {
    const request = readyCheckout();
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_fixture");
    vi.stubEnv("BILLING_LAUNCH_ENABLED", "false");
    const response = await checkout(request());
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("billing_launch_pending");
    expect(mocks.stripe).not.toHaveBeenCalled();
  });
  it("allows isolated test-mode checkout without enabling live sales", async () => {
    const request = readyCheckout();
    vi.stubEnv("BILLING_LAUNCH_ENABLED", "false");
    expect((await checkout(request())).status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
  });
  it("checks subscriptions after the checkout snapshot so a just-completed purchase cannot duplicate", async () => {
    const request = readyCheckout();
    const order: string[] = [];
    mocks.listSessions.mockImplementation(async () => { order.push("sessions"); return { data: [{ id: "cs_completed", status: "complete" }] }; });
    mocks.listSubscriptions.mockImplementation(async () => { order.push("subscriptions"); return { data: [{ id: "sub_active", status: "active" }] }; });
    const response = await checkout(request());
    expect(order).toEqual(["sessions", "subscriptions"]);
    expect(response.status).toBe(409);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
  it("uses the same Stripe idempotency key across a UTC date boundary", async () => {
    const request = readyCheckout();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-13T23:59:59.999Z"));
    expect((await checkout(request())).status).toBe(200);
    vi.setSystemTime(new Date("2026-09-14T00:00:00.001Z"));
    expect((await checkout(request())).status).toBe(200);
    expect(mocks.createSession.mock.calls[0][1].idempotencyKey).toBe(mocks.createSession.mock.calls[1][1].idempotencyKey);
  });
  it("puts the real checkout identifier in the confirmation return URL", async () => {
    const request = readyCheckout();
    const response = await checkout(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.createSession.mock.calls[0][0].success_url).toBe("https://openbookly.com/dashboard?business=11111111-1111-4111-8111-111111111111&billing=success&session_id={CHECKOUT_SESSION_ID}");
  });
  it.each(["sessions", "subscriptions"])("fails closed when %s history is truncated", async kind => {
    const request = readyCheckout();
    (kind === "sessions" ? mocks.listSessions : mocks.listSubscriptions).mockResolvedValue({ data: [], has_more: true });
    const response = await checkout(request());
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("billing_history_review");
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
  it("repairs a missed cancellation before creating the replacement subscription", async () => {
    const request = readyCheckout();
    const business = { id: "11111111-1111-4111-8111-111111111111", stripe_subscription_id: "sub_old", subscription_status: "active" };
    mocks.owned.mockResolvedValueOnce(business).mockResolvedValueOnce({ ...business, subscription_status: "canceled" });
    mocks.listSubscriptions.mockResolvedValue({ data: [{ id: "sub_old", status: "canceled" }] });
    expect((await checkout(request())).status).toBe(200);
    expect(mocks.reconcile).toHaveBeenCalledWith(expect.anything(), business, { discover: false });
    expect(mocks.reconcile.mock.invocationCallOrder[0]).toBeLessThan(mocks.createSession.mock.invocationCallOrder[0]);
  });
  it("does not start a replacement if the reconciled subscription is still open", async () => {
    const request = readyCheckout();
    mocks.owned.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111", stripe_subscription_id: "sub_old", subscription_status: "past_due" });
    expect((await checkout(request())).status).toBe(409);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
  it("reuses only a matching owned checkout with the configured price and quantity", async () => {
    const request = readyCheckout();
    mocks.listSessions.mockResolvedValue({ data: [{ id: "cs_open", status: "open", mode: "subscription", livemode: false, client_reference_id: "11111111-1111-4111-8111-111111111111", metadata: { business_id: "11111111-1111-4111-8111-111111111111", owner_id: "owner", platform: "openbookly" }, url: "https://checkout.stripe.com/existing" }] });
    mocks.listLineItems.mockResolvedValue({ data: [{ price: { id: "price_one" }, quantity: 1 }] });
    const response = await checkout(request());
    expect(await response.json()).toEqual({ url: "https://checkout.stripe.com/existing" });
    expect(mocks.createSession).not.toHaveBeenCalled();
    mocks.listLineItems.mockResolvedValue({ data: [{ price: { id: "price_wrong" }, quantity: 1 }] });
    expect((await checkout(request())).status).toBe(409);
  });
  it("rejects a correctly signed event from the wrong Stripe mode before database access", async () => {
    const raw = JSON.stringify({ id: "evt_wrong_mode", livemode: true, type: "customer.subscription.updated", data: { object: { id: "sub_one" } } });
    const signature = stripe.webhooks.generateTestHeaderString({ payload: raw, secret: webhookSecret });
    const response = await webhook(new Request("https://openbookly.com/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": signature }, body: raw }));
    expect(response.status).toBe(409);
    expect(mocks.db).not.toHaveBeenCalled();
    expect(mocks.synchronize).not.toHaveBeenCalled();
  });
  it("returns from the configured customer portal to billing for verified refresh", async () => {
    const request = readyCheckout();
    mocks.owned.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111", stripe_customer_id: "cus_owned" });
    mocks.createPortal.mockResolvedValue({ url: "https://billing.stripe.com/owned" });
    const response = await portal(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.createPortal).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_owned", return_url: "https://openbookly.com/dashboard?business=11111111-1111-4111-8111-111111111111&billing=portal" }));
  });
});
