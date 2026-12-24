import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ resolve: vi.fn(), user: vi.fn(), limit: vi.fn(), insert: vi.fn(), single: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/places", () => ({ resolvePlace: mocks.resolve }));
vi.mock("@/lib/server/businesses", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/server/businesses")>(), requireUser: mocks.user }));
vi.mock("@/lib/server/db", () => ({ consumeLimit: mocks.limit, getDb: () => ({ from: mocks.from }) }));
import { POST } from "../../app/api/businesses/route";

const ownerProfile = { name: "Owner name", address: "Owner address", category: "Owner category", website: "https://owner.example.invalid", phone: "Owner phone", independentlyProvided: true };
const request = (fields: Record<string, unknown>) => new Request("https://openbookly.com/api/businesses", { method: "POST", headers: { origin: "https://openbookly.com", "content-type": "application/json" }, body: JSON.stringify({ placeId: "google:ChIJ_one", contactName: "Owner", attested: true, ...fields }) });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://openbookly.com");
  mocks.user.mockResolvedValue({ id: "owner", email: "owner@example.invalid", emailVerified: true });
  mocks.resolve.mockResolvedValue({ id: "google:ChIJ_canonical", name: "GOOGLE_NAME", address: "GOOGLE_ADDRESS", category: "GOOGLE_CATEGORY", website: "https://google.example.invalid", phone: "GOOGLE_PHONE", latitude: 40, longitude: -74 });
  mocks.insert.mockImplementation(row => ({ select: () => ({ single: async () => ({ data: { ...row, id: "claimed-business" }, error: null }) }) }));
  const query = { select: mocks.select, eq: mocks.eq, single: mocks.single };
  mocks.select.mockReturnValue(query); mocks.eq.mockReturnValue(query);
  mocks.from.mockImplementation(table => table === "businesses" ? { insert: mocks.insert } : query);
  mocks.single.mockImplementation(async () => ({ data: { ...mocks.insert.mock.calls[0][0], id: "claimed-business", subscription_status: "free", subscription_period_end: null }, error: null }));
});
afterEach(() => vi.unstubAllEnvs());

it("requires an independent owner profile and attestation for Google claims", async () => {
  expect((await POST(request({}))).status).toBe(400);
  expect((await POST(request({ ownerProfile: { ...ownerProfile, independentlyProvided: false } }))).status).toBe(400);
  expect(mocks.resolve).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("stores only the canonical Google ID and independently supplied owner details", async () => {
  const response = await POST(request({ ownerProfile }));
  expect(response.status).toBe(201);
  expect(mocks.user).toHaveBeenCalledWith(true);
  expect(mocks.resolve).toHaveBeenCalledWith("google:ChIJ_one");
  const row = mocks.insert.mock.calls[0][0];
  expect(row).toMatchObject({ place_id: "google:ChIJ_canonical", name: "Owner name", address: "Owner address", category: "Owner category", website: ownerProfile.website, phone: "Owner phone", profile_source: "owner", latitude: null, longitude: null, owner_id: "owner" });
  expect(JSON.stringify(row)).not.toMatch(/GOOGLE_|google\.example/);
});

it("does not accept owner coordinates, premium state, or forged ownership fields", async () => {
  for (const fields of [{ ownerProfile: { ...ownerProfile, latitude: 40, longitude: -74 } }, { ownerProfile, premium: true }, { ownerProfile, owner_id: "another-owner" }]) {
    expect((await POST(request(fields))).status).toBe(400);
  }
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("still requires a server-confirmed place before saving an owner profile", async () => {
  mocks.resolve.mockResolvedValueOnce(null);
  expect((await POST(request({ ownerProfile }))).status).toBe(404);
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("returns the new claim's authoritative complimentary Premium immediately", async () => {
  const expires = new Date(Date.now() + 30 * 86400000).toISOString();
  mocks.single.mockImplementationOnce(async () => ({ data: { ...mocks.insert.mock.calls[0][0], id: "claimed-business", subscription_status: "free", subscription_period_end: null, complimentary_until: expires, premium_source: "complimentary" }, error: null }));
  const response = await POST(request({ ownerProfile }));
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ business: { id: "claimed-business", premium: true, premiumSource: "complimentary", complimentaryUntil: expires, subscriptionStatus: "free" } });
  expect(mocks.from).toHaveBeenCalledWith("business_entitlements");
  expect(mocks.eq.mock.calls).toEqual([["id", "claimed-business"], ["owner_id", "owner"]]);
});

it("explains that the claim was saved if its plan cannot be loaded", async () => {
  mocks.single.mockResolvedValueOnce({ data: null, error: { code: "unavailable" } });
  const response = await POST(request({ ownerProfile }));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ code: "claim_saved", error: expect.stringContaining("Your business was claimed") });
  expect(mocks.insert).toHaveBeenCalledOnce();
});
