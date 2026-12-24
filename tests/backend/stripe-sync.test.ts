import type Stripe from "stripe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), retrieve: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../lib/server/auth", () => ({ createAuthClient: vi.fn(), verifiedAuthUser: vi.fn() }));
vi.mock("../../lib/server/db", () => ({ getDb: () => ({ rpc: mocks.rpc }) }));
import { synchronizeSubscription } from "../../lib/server/stripe";

beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture"); vi.stubEnv("STRIPE_PREMIUM_PRICE_ID", "price_premium"); });
afterEach(() => vi.unstubAllEnvs());
const subscription = (status: string) => ({ id: "sub_one", livemode: false, status, customer: "cus_one", metadata: { platform: "openbookly", business_id: "11111111-1111-4111-8111-111111111111", owner_id: "owner" }, items: { data: [{ price: { id: "price_premium" }, quantity: 1, current_period_end: 1_800_000_000 }] }, cancel_at_period_end: false });
const event = { id: "evt_one", type: "customer.subscription.updated", created: 1_700_000_000 } as Stripe.Event;
const stripe = { subscriptions: { retrieve: mocks.retrieve } } as unknown as Stripe;

it("re-reads provider state inside the lease and fences the write with the same token", async () => {
  const order: string[] = [];
  mocks.retrieve.mockImplementation(async () => { order.push("retrieve"); return subscription(order.length === 1 ? "active" : "past_due"); });
  mocks.rpc.mockImplementation(async (name: string) => { order.push(name); return { data: true, error: null }; });
  await synchronizeSubscription(stripe, event, "sub_one");
  expect(order).toEqual(["retrieve", "acquire_operation_lock", "retrieve", "apply_stripe_subscription_fenced", "release_operation_lock"]);
  const acquire = mocks.rpc.mock.calls[0][1];
  const write = mocks.rpc.mock.calls[1][1];
  expect(write.p_status).toBe("past_due");
  expect(write.p_lock_token).toBe(acquire.p_token);
});

it("does not write billing when another worker owns the lease", async () => {
  mocks.retrieve.mockResolvedValue(subscription("active"));
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  await expect(synchronizeSubscription(stripe, event, "sub_one")).rejects.toMatchObject({ status: 409 });
  expect(mocks.retrieve).toHaveBeenCalledTimes(1);
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it("recognizes the portal's explicit cancellation date without ending paid access early", async () => {
  mocks.retrieve.mockResolvedValue({ ...subscription("active"), cancel_at: 1_800_000_000, cancel_at_period_end: false });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  await synchronizeSubscription(stripe, event, "sub_one");
  const [, write] = mocks.rpc.mock.calls.find(([name]) => name === "apply_stripe_subscription_fenced")!;
  expect(write).toMatchObject({ p_cancel_at_period_end: true, p_status: "active", p_period_end: new Date(1_800_000_000_000).toISOString() });
});

it("does not label another cancellation date as period end or reactivate a canceled subscription", async () => {
  mocks.retrieve.mockResolvedValue({ ...subscription("canceled"), cancel_at: 1_790_000_000, cancel_at_period_end: false });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  await synchronizeSubscription(stripe, event, "sub_one");
  const [, write] = mocks.rpc.mock.calls.find(([name]) => name === "apply_stripe_subscription_fenced")!;
  expect(write).toMatchObject({ p_cancel_at_period_end: false, p_status: "canceled" });
});
