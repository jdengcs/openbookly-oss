import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/server/security";

const mocks = vi.hoisted(() => ({ user: vi.fn(), owned: vi.fn(), reconcile: vi.fn(), stripe: vi.fn(), limit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/businesses", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/server/businesses")>(), requireUser: mocks.user, ownedBusiness: mocks.owned }));
vi.mock("@/lib/server/db", () => ({ consumeLimit: mocks.limit }));
vi.mock("@/lib/server/stripe", () => ({ getStripe: mocks.stripe, reconcileBusinessSubscription: mocks.reconcile }));
import { POST } from "@/app/api/billing/confirm/route";

const business = { id: "11111111-1111-4111-8111-111111111111", owner_id: "private-owner", owner_email: "private@example.invalid", stripe_customer_id: "cus_private", stripe_subscription_id: "sub_private", name: "Owner business", subscription_status: "active", subscription_period_end: new Date(Date.now() + 86400000).toISOString(), premium_source: "stripe" };
const request = (body: unknown = { businessId: business.id, sessionId: "cs_test_owned" }, origin = "https://openbookly.com") => new Request("https://openbookly.com/api/billing/confirm", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://openbookly.com");
  mocks.user.mockResolvedValue({ id: "private-owner" });
  mocks.owned.mockResolvedValue(business);
  mocks.reconcile.mockResolvedValue("active");
  mocks.stripe.mockReturnValue({ serverStripe: true });
});
afterEach(() => vi.unstubAllEnvs());

it("returns refreshed public business fields after verified provider reconciliation", async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const result = await response.json();
  expect(result).toMatchObject({ status: "active", business: { id: business.id, premium: true, premiumSource: "stripe" } });
  const serialized = JSON.stringify(result);
  for (const secret of ["private-owner", "private@example.invalid", "cus_private", "sub_private"]) expect(serialized).not.toContain(secret);
  expect(mocks.user).toHaveBeenCalledWith(true);
  expect(mocks.owned).toHaveBeenCalledTimes(2);
  expect(mocks.limit).toHaveBeenCalledBefore(mocks.reconcile);
  expect(mocks.reconcile).toHaveBeenCalledWith({ serverStripe: true }, business, { sessionId: "cs_test_owned" });
});
it("supports portal/manual/legacy refresh without a client subscription identifier", async () => {
  mocks.reconcile.mockResolvedValue("updated");
  const response = await POST(request({ businessId: business.id }));
  expect((await response.json()).status).toBe("updated");
  expect(mocks.reconcile).toHaveBeenCalledWith(expect.anything(), business, { sessionId: undefined });
});
it.each([
  { businessId: business.id, subscriptionId: "sub_forged" },
  { businessId: business.id, sessionId: "https://evil.example" },
  { businessId: business.id, sessionId: "cs_" + "a".repeat(241) },
  { businessId: "not-a-business", sessionId: "cs_test_owned" },
  { businessId: business.id, priceId: "price_free" },
])("rejects client supplied identifiers or overrides %# before provider access", async body => {
  const response = await POST(request(body));
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(mocks.reconcile).not.toHaveBeenCalled();
});
it("rejects a cross-origin request before authentication or provider calls", async () => {
  expect((await POST(request(undefined, "https://evil.example"))).status).toBe(403);
  expect(mocks.user).not.toHaveBeenCalled();
  expect(mocks.reconcile).not.toHaveBeenCalled();
});
it.each([401, 403])("requires authenticated and confirmed account: %s", async status => {
  mocks.user.mockRejectedValue(new ApiError(status, "Sign in or verify your account."));
  expect((await POST(request())).status).toBe(status);
  expect(mocks.reconcile).not.toHaveBeenCalled();
});
it("checks the current owner before reconciliation", async () => {
  mocks.owned.mockRejectedValue(new ApiError(404, "Not owned."));
  expect((await POST(request())).status).toBe(404);
  expect(mocks.reconcile).not.toHaveBeenCalled();
});
it("applies the durable rate limit before provider calls", async () => {
  mocks.limit.mockRejectedValue(new ApiError(429, "Please try again shortly."));
  expect((await POST(request())).status).toBe(429);
  expect(mocks.reconcile).not.toHaveBeenCalled();
});
it("bounds oversized confirmation bodies", async () => {
  expect((await POST(request({ businessId: business.id, sessionId: "cs_" + "x".repeat(4096) }))).status).toBe(413);
  expect(mocks.reconcile).not.toHaveBeenCalled();
});
