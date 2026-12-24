import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), listUsers: vi.fn(), rpc: vi.fn(), limit: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/analytics", () => ({ requirePlatformAdmin: mocks.admin }));
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ rpc: mocks.rpc, from: mocks.from, auth: { admin: { listUsers: mocks.listUsers } } }), consumeLimit: mocks.limit }));
import { POST as developer } from "../../app/api/platform/developers/route";
import { POST as premium } from "../../app/api/platform/premium/route";
import { ApiError } from "../../lib/server/security";
const userId = "11111111-1111-4111-8111-111111111111";
const businessId = "22222222-2222-4222-8222-222222222222";
const post = (body: unknown, origin = "https://openbookly.com") => new Request("https://openbookly.com/api/platform/premium", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://openbookly.com");
  mocks.admin.mockResolvedValue({ id: userId, email: "admin@example.invalid", emailVerified: true });
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.listUsers.mockResolvedValue({ data: { users: [{ id: userId, email: "developer@example.invalid", email_confirmed_at: "2026-09-13" }] }, error: null });
  mocks.from.mockReturnValue(mocks); mocks.select.mockReturnValue(mocks); mocks.eq.mockReturnValue(mocks); mocks.maybeSingle.mockResolvedValue({ data: { user_id: userId }, error: null });
});
afterEach(() => vi.unstubAllEnvs());

it("requires a verified platform administrator before any developer or premium mutation", async () => {
  mocks.admin.mockRejectedValue(new ApiError(403, "Admin required", "admin_required"));
  expect((await developer(post({ email: "developer@example.invalid", active: true }))).status).toBe(403);
  expect((await premium(post({ businessId, enabled: true, reason: "QA" }))).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled(); expect(mocks.listUsers).not.toHaveBeenCalled();
});
it("rejects cross-origin writes and forged grant identity/duration fields", async () => {
  expect((await premium(post({ businessId, enabled: true, reason: "QA" }, "https://evil.example"))).status).toBe(403);
  for (const extra of [{ actorId: "forged" }, { days: 366 }, { subscriptionStatus: "active" }]) {
    expect((await premium(post({ businessId, enabled: true, reason: "QA", ...extra }))).status).toBe(400);
  }
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("resolves developer identity from provider-confirmed email rather than editable metadata", async () => {
  mocks.listUsers.mockResolvedValueOnce({ data: { users: [{ id: userId, email: "developer@example.invalid", user_metadata: { email_verified: true } }] }, error: null });
  expect((await developer(post({ email: "developer@example.invalid", active: true }))).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect((await developer(post({ email: "DEVELOPER@example.invalid", active: true }))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("set_developer_account", { p_email: "developer@example.invalid", p_user_id: userId, p_active: true, p_actor_id: userId });
});
it("can immediately disable an existing developer without relying on their current email delivery", async () => {
  expect((await developer(post({ email: "developer@example.invalid", active: false }))).status).toBe(200);
  expect(mocks.listUsers).not.toHaveBeenCalled();
  expect(mocks.rpc.mock.calls[0][1].p_active).toBe(false);
});
it("records a bounded default grant through the atomic service RPC without Stripe writes", async () => {
  const before = Date.now();
  expect((await premium(post({ businessId, enabled: true, reason: "QA check" }))).status).toBe(200);
  const [name, args] = mocks.rpc.mock.calls[0];
  expect(name).toBe("set_business_premium_override");
  expect(args).toMatchObject({ p_business_id: businessId, p_enabled: true, p_reason: "QA check", p_actor_id: userId });
  expect(Date.parse(args.p_expires_at) - before).toBeGreaterThanOrEqual(30 * 86400000);
  expect(Date.parse(args.p_expires_at) - before).toBeLessThan(30 * 86400000 + 5000);
  expect(mocks.from).not.toHaveBeenCalled();
});
