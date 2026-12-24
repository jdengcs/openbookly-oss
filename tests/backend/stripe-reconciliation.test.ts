import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessRow } from "@/lib/server/businesses";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), owned: vi.fn(), retrieveSession: vi.fn(), retrieveSubscription: vi.fn(), listSubscriptions: vi.fn(), retrievePrice: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/server/businesses", () => ({ ownedBusiness: mocks.owned }));
import { reconcileBusinessSubscription, validatePremiumPrice } from "@/lib/server/stripe";

const business = { id: "11111111-1111-4111-8111-111111111111", owner_id: "owner", stripe_customer_id: "cus_owned", stripe_subscription_id: null, subscription_status: "free", subscription_period_end: null } as BusinessRow;
const metadata = { platform: "openbookly", business_id: business.id, owner_id: business.owner_id };
const session = () => ({ id: "cs_test_owned", customer: "cus_owned", metadata, client_reference_id: business.id, mode: "subscription", status: "complete", payment_status: "paid", subscription: "sub_owned", livemode: false });
const subscription = () => ({ id: "sub_owned", customer: "cus_owned", metadata, status: "active", livemode: false, cancel_at_period_end: false, items: { has_more: false, data: [{ price: { id: "price_premium" }, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 86400 }] } });
const stripe = { checkout: { sessions: { retrieve: mocks.retrieveSession } }, subscriptions: { retrieve: mocks.retrieveSubscription, list: mocks.listSubscriptions }, prices: { retrieve: mocks.retrievePrice } } as unknown as Stripe;
const writes = () => mocks.rpc.mock.calls.filter(([name]) => name === "reconcile_stripe_subscription_fenced");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture");
  vi.stubEnv("STRIPE_PREMIUM_PRICE_ID", "price_premium");
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.owned.mockResolvedValue(business);
  mocks.retrieveSession.mockResolvedValue(session());
  mocks.retrieveSubscription.mockResolvedValue(subscription());
  mocks.listSubscriptions.mockResolvedValue({ data: [], has_more: false });
  mocks.retrievePrice.mockResolvedValue({ id: "price_premium", active: true, livemode: false, currency: "usd", unit_amount: 2000, type: "recurring", billing_scheme: "per_unit", transform_quantity: null, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } });
});
afterEach(() => vi.unstubAllEnvs());

describe("verified checkout and lifecycle reconciliation", () => {
  it("recovers a paid subscription after lost webhook delivery under the lease", async () => {
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("active");
    const write = writes()[0][1];
    expect(write).toMatchObject({ p_business_id: business.id, p_owner_id: "owner", p_customer_id: "cus_owned", p_subscription_id: "sub_owned", p_expected_subscription_id: null, p_status: "active" });
    expect(write.p_reconciliation_id).toMatch(/^internal:billing:[0-9a-f-]{36}$/);
    expect(write).not.toHaveProperty("p_event_created");
    expect(write.p_lock_token).toBe(mocks.rpc.mock.calls[0][1].p_token);
    expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.owned.mock.invocationCallOrder[0]);
    expect(mocks.owned.mock.invocationCallOrder[0]).toBeLessThan(mocks.retrieveSession.mock.invocationCallOrder[0]);
    expect(mocks.retrieveSession.mock.invocationCallOrder[0]).toBeLessThan(mocks.retrieveSubscription.mock.invocationCallOrder[0]);
    expect(mocks.rpc.mock.calls.at(-1)?.[0]).toBe("release_operation_lock");
  });
  it.each([
    ["another business", { metadata: { ...metadata, business_id: "another" } }],
    ["another owner", { metadata: { ...metadata, owner_id: "another" } }],
    ["another customer", { customer: "cus_other" }],
    ["another platform", { metadata: { ...metadata, platform: "other" } }],
    ["one-time payment", { mode: "payment" }],
    ["wrong reference", { client_reference_id: "another" }],
  ])("rejects a checkout for %s without updating entitlement", async (_, override) => {
    mocks.retrieveSession.mockResolvedValue({ ...session(), ...override });
    await expect(reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).rejects.toMatchObject({ status: 404, code: "checkout_not_found" });
    expect(writes()).toHaveLength(0);
    expect(mocks.retrieveSubscription).not.toHaveBeenCalled();
  });
  it("rejects a forged checkout identifier with a safe not-found response", async () => {
    mocks.retrieveSession.mockRejectedValue(new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "fixture provider detail", code: "resource_missing" }));
    await expect(reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_forged" })).rejects.toMatchObject({ status: 404, code: "checkout_not_found" });
    expect(writes()).toHaveLength(0);
  });
  it("rejects test/live checkout mismatch", async () => {
    mocks.retrieveSession.mockResolvedValue({ ...session(), livemode: true });
    await expect(reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).rejects.toMatchObject({ code: "billing_mode_mismatch" });
    expect(writes()).toHaveLength(0);
  });
  it.each([
    ["open", "unpaid", "incomplete"],
    ["expired", "unpaid", "expired"],
    ["complete", "unpaid", "pending"],
  ])("does not grant access for %s checkout with %s payment", async (status, paymentStatus, expected) => {
    mocks.retrieveSession.mockResolvedValue({ ...session(), status, payment_status: paymentStatus });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe(expected);
    expect(writes()).toHaveLength(0);
    expect(mocks.retrieveSubscription).not.toHaveBeenCalled();
  });
  it("keeps a completed checkout pending if Stripe has not attached its subscription", async () => {
    mocks.retrieveSession.mockResolvedValue({ ...session(), subscription: null });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("pending");
    expect(writes()).toHaveLength(0);
  });
  it.each([
    ["wrong owner", { metadata: { ...metadata, owner_id: "other" } }],
    ["wrong customer", { customer: "cus_other" }],
    ["wrong business", { metadata: { ...metadata, business_id: "other" } }],
    ["wrong environment", { livemode: true }],
  ])("independently rejects subscription %s after checking the session", async (_, override) => {
    mocks.retrieveSubscription.mockResolvedValue({ ...subscription(), ...override });
    await expect(reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).rejects.toMatchObject({ status: 409 });
    expect(writes()).toHaveLength(0);
  });
  it.each([
    [{ has_more: false, data: [{ price: { id: "price_other" }, quantity: 1 }] }],
    [{ has_more: false, data: [{ price: { id: "price_premium" }, quantity: 2 }] }],
    [{ has_more: true, data: [{ price: { id: "price_premium" }, quantity: 1 }] }],
    [{ has_more: false, data: [{ price: { id: "price_premium" }, quantity: 1 }, { price: { id: "price_other" }, quantity: 1 }] }],
  ])("does not grant Premium for an invalid plan %#", async items => {
    mocks.retrieveSubscription.mockResolvedValue({ ...subscription(), items });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("updated");
    expect(writes()[0][1].p_status).toBe("invalid_plan");
  });
  it("reads current subscription state instead of granting from an old successful session", async () => {
    mocks.retrieveSubscription.mockResolvedValue({ ...subscription(), status: "canceled" });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("updated");
    expect(writes()[0][1].p_status).toBe("canceled");
  });
  it("refreshes portal cancellation against the server-mapped subscription", async () => {
    mocks.owned.mockResolvedValue({ ...business, stripe_subscription_id: "sub_owned" });
    const current = subscription();
    mocks.retrieveSubscription.mockResolvedValue({ ...current, cancel_at: current.items.data[0].current_period_end });
    expect(await reconcileBusinessSubscription(stripe, business)).toBe("active");
    expect(mocks.retrieveSession).not.toHaveBeenCalled();
    expect(mocks.listSubscriptions).not.toHaveBeenCalled();
    expect(writes()[0][1]).toMatchObject({ p_subscription_id: "sub_owned", p_cancel_at_period_end: true });
  });
  it("recovers a missing mapping using only the owned customer's subscription list", async () => {
    mocks.listSubscriptions.mockResolvedValue({ data: [subscription()], has_more: false });
    expect(await reconcileBusinessSubscription(stripe, business)).toBe("active");
    expect(mocks.listSubscriptions).toHaveBeenCalledWith({ customer: "cus_owned", status: "all", limit: 100 });
    expect(mocks.retrieveSubscription).toHaveBeenCalledWith("sub_owned");
    expect(mocks.retrieveSession).not.toHaveBeenCalled();
  });
  it("does not recover another owner's subscription from a customer list", async () => {
    mocks.listSubscriptions.mockResolvedValue({ data: [{ ...subscription(), metadata: { ...metadata, owner_id: "other" } }], has_more: false });
    expect(await reconcileBusinessSubscription(stripe, business)).toBe("updated");
    expect(mocks.retrieveSubscription).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });
  it.each([true, false])("fails closed on truncated or ambiguous recovery history: truncated=%s", async truncated => {
    mocks.listSubscriptions.mockResolvedValue({ data: truncated ? [subscription()] : [subscription(), { ...subscription(), id: "sub_second" }], has_more: truncated });
    await expect(reconcileBusinessSubscription(stripe, business)).rejects.toMatchObject({ status: 409 });
    expect(writes()).toHaveLength(0);
  });
  it("repairs the old canceled mapping before applying a verified new checkout", async () => {
    mocks.owned.mockResolvedValue({ ...business, stripe_subscription_id: "sub_old", subscription_status: "active" });
    mocks.retrieveSubscription.mockResolvedValueOnce({ ...subscription(), id: "sub_old", status: "canceled" }).mockResolvedValueOnce(subscription());
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("active");
    expect(writes().map(([, value]) => [value.p_expected_subscription_id, value.p_subscription_id, value.p_status])).toEqual([["sub_old", "sub_old", "canceled"], ["sub_old", "sub_owned", "active"]]);
  });
  it("allows replacement after cancellation of an old differently priced subscription", async () => {
    mocks.owned.mockResolvedValue({ ...business, stripe_subscription_id: "sub_old" });
    mocks.retrieveSubscription.mockResolvedValueOnce({ ...subscription(), id: "sub_old", status: "canceled", items: { data: [{ price: { id: "price_historical" }, quantity: 1 }] } }).mockResolvedValueOnce(subscription());
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("active");
    expect(writes().map(([, value]) => value.p_status)).toEqual(["canceled", "active"]);
  });
  it("keeps the current active subscription when returning from a different checkout", async () => {
    mocks.owned.mockResolvedValue({ ...business, stripe_subscription_id: "sub_old" });
    mocks.retrieveSubscription.mockResolvedValue({ ...subscription(), id: "sub_old" });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("active");
    expect(writes()).toHaveLength(1);
    expect(writes()[0][1].p_subscription_id).toBe("sub_old");
  });
  it("discovers newer paid access when an old completed checkout is revisited", async () => {
    mocks.owned.mockResolvedValue({ ...business, stripe_subscription_id: "sub_old", subscription_status: "active" });
    mocks.retrieveSession.mockResolvedValue({ ...session(), subscription: "sub_old" });
    mocks.listSubscriptions.mockResolvedValue({ data: [subscription(), { ...subscription(), id: "sub_old", status: "canceled" }], has_more: false });
    mocks.retrieveSubscription.mockResolvedValueOnce({ ...subscription(), id: "sub_old", status: "canceled" }).mockResolvedValueOnce(subscription());
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("active");
    expect(writes().map(([, value]) => value.p_subscription_id)).toEqual(["sub_old", "sub_owned"]);
  });
  it.each(["open", "expired"])("refreshes current mapped access after an %s checkout return", async status => {
    mocks.owned.mockResolvedValue({ ...business, stripe_subscription_id: "sub_current" });
    mocks.retrieveSession.mockResolvedValue({ ...session(), status, payment_status: "unpaid", subscription: null });
    mocks.retrieveSubscription.mockResolvedValue({ ...subscription(), id: "sub_current" });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("active");
    expect(writes()[0][1].p_subscription_id).toBe("sub_current");
  });
  it("recovers a different current subscription after an expired checkout and lost mapping", async () => {
    mocks.retrieveSession.mockResolvedValue({ ...session(), status: "expired", payment_status: "unpaid", subscription: null });
    mocks.listSubscriptions.mockResolvedValue({ data: [subscription()], has_more: false });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("active");
    expect(writes()[0][1].p_subscription_id).toBe("sub_owned");
  });
  it("never overwrites a newer terminal mapping using an ancient canceled receipt", async () => {
    mocks.owned.mockResolvedValue({ ...business, stripe_subscription_id: "sub_newer" });
    mocks.retrieveSubscription.mockResolvedValueOnce({ ...subscription(), id: "sub_newer", status: "canceled" }).mockResolvedValueOnce({ ...subscription(), id: "sub_owned", status: "canceled" });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("updated");
    expect(writes()).toHaveLength(1);
    expect(writes()[0][1].p_subscription_id).toBe("sub_newer");
  });
  it("does not grant a listed active subscription from the same unpaid receipt", async () => {
    mocks.retrieveSession.mockResolvedValue({ ...session(), payment_status: "unpaid" });
    mocks.listSubscriptions.mockResolvedValue({ data: [subscription()], has_more: false });
    expect(await reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).toBe("pending");
    expect(writes()).toHaveLength(0);
  });
  it("fails before provider access when another worker owns the lease", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).rejects.toMatchObject({ code: "billing_update_busy" });
    expect(mocks.retrieveSession).not.toHaveBeenCalled();
    expect(mocks.retrieveSubscription).not.toHaveBeenCalled();
  });
  it("never reports success after a rejected fenced database write", async () => {
    mocks.rpc.mockImplementation(async name => ({ data: null, error: name === "reconcile_stripe_subscription_fenced" ? new Error("Billing update lease expired") : null }));
    mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(reconcileBusinessSubscription(stripe, business, { sessionId: "cs_test_owned" })).rejects.toThrow("Billing update lease expired");
    expect(mocks.rpc.mock.calls.at(-1)?.[0]).toBe("release_operation_lock");
  });
});

describe("configured fixed monthly price", () => {
  it("accepts the configured fixed $20 USD monthly licensed price", async () => {
    expect(await validatePremiumPrice(stripe)).toBe("price_premium");
  });
  it.each([
    { active: false }, { livemode: true }, { currency: "eur" }, { unit_amount: 1000 }, { type: "one_time" },
    { billing_scheme: "tiered" }, { transform_quantity: { divide_by: 2, round: "up" } },
    { recurring: { interval: "month", interval_count: 1, usage_type: "metered" } },
    { recurring: { interval: "year", interval_count: 1, usage_type: "licensed" } },
  ])("rejects a mismatched price %#", async override => {
    const current = await mocks.retrievePrice();
    mocks.retrievePrice.mockResolvedValue({ ...current, ...override });
    await expect(validatePremiumPrice(stripe)).rejects.toMatchObject({ status: expect.any(Number) });
  });
});
