import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), getDb: vi.fn(), createClient: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../lib/server/auth", () => ({ createAuthClient: mocks.createClient, verifiedAuthUser: mocks.getUser }));
vi.mock("../../lib/server/db", () => ({ getDb: mocks.getDb, databaseConfigured: () => true }));
import { businessDto, enrichPlaces, ownedBusiness, premiumActive, requireUser } from "../../lib/server/businesses";

beforeEach(() => { vi.clearAllMocks(); mocks.createClient.mockResolvedValue({}); });

describe("verified identity and business ownership", () => {
  it("reports missing authentication setup without initializing a provider", async () => {
    mocks.createClient.mockRejectedValueOnce(Object.assign(new Error("setup"), { status: 503, code: "setup_required" }));
    await expect(requireUser()).rejects.toMatchObject({ status: 503, code: "setup_required" });
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it("refuses anonymous users and unverified ownership claims", async () => {
    mocks.getUser.mockResolvedValue(null);
    await expect(requireUser()).rejects.toMatchObject({ status: 401 });
    mocks.getUser.mockResolvedValue({ id: "owner", email: "owner@example.invalid", emailVerified: false });
    await expect(requireUser(true)).rejects.toMatchObject({ code: "email_verification_required" });
  });
  it("queries with both the business ID and current owner ID", async () => {
    const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) };
    query.select.mockReturnValue(query); query.eq.mockReturnValue(query);
    mocks.getDb.mockReturnValue({ from: vi.fn().mockReturnValue(query) });
    await expect(ownedBusiness("11111111-1111-4111-8111-111111111111", "attacker")).rejects.toMatchObject({ status: 404 });
    expect(query.eq.mock.calls).toEqual([["id", "11111111-1111-4111-8111-111111111111"], ["owner_id", "attacker"]]);
  });
  it("turns invalid account credentials into an actionable service response", async () => {
    mocks.getUser.mockRejectedValueOnce(Object.assign(new Error("Invalid provider key"), { status: 503, code: "auth_unavailable" }));
    await expect(requireUser()).rejects.toMatchObject({ status: 503, code: "auth_unavailable" });
  });
  it("does not grant premium to unpaid, expired, or merely client-labeled businesses", () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    expect(premiumActive({ subscription_status: "active", subscription_period_end: future })).toBe(true);
    expect(premiumActive({ subscription_status: "active", subscription_period_end: past })).toBe(false);
    expect(premiumActive({ subscription_status: "past_due", subscription_period_end: future })).toBe(false);
    expect(premiumActive({ subscription_status: "free", subscription_period_end: future })).toBe(false);
    expect(premiumActive({ subscription_status: "active", subscription_period_end: null })).toBe(false);
    expect(premiumActive({ subscription_status: "free", subscription_period_end: null, complimentary_until: future })).toBe(true);
    expect(premiumActive({ subscription_status: "canceled", subscription_period_end: future, complimentary_until: past })).toBe(false);
  });
  it("never projects customer, owner-email, or subscription IDs to the client", () => {
    const row = { id: "business", place_id: "osm:N:1", owner_id: "private-owner", owner_email: "private-email", stripe_customer_id: "cus_private", stripe_subscription_id: "sub_private", subscription_status: "free", subscription_period_end: null, contact_name: "Owner", claim_status: "self-attested", name: "Cafe", address: "Town", latitude: 1, longitude: 1, category: "Cafe", website: null, phone: null, description: "", cancel_at_period_end: false, created_at: "2026-09-13", chat_count: 0 };
    const output = JSON.stringify(businessDto(row as Parameters<typeof businessDto>[0]));
    for (const secret of ["private-owner", "private-email", "cus_private", "sub_private"]) expect(output).not.toContain(secret);
  });
  it("adds only public claim metadata and contact edits to search results", async () => {
    const query = { select: vi.fn(), in: vi.fn().mockResolvedValue({ data: [{ id: "business", place_id: "osm:N:1", subscription_status: "free", subscription_period_end: null, website: "https://example.com", phone: "+1 555", owner_id: "sentinel-private", stripe_customer_id: "cus_private", owner_email: "private@example.invalid" }], error: null }) };
    query.select.mockReturnValue(query);
    mocks.getDb.mockReturnValue({ from: vi.fn().mockReturnValue(query) });
    const [result] = await enrichPlaces([{ id: "osm:N:1", name: "Cafe", address: "Town", latitude: 1, longitude: 1, category: "Cafe", source: "openstreetmap" }]);
    expect(result.website).toBe("https://example.com");
    expect(result.claimed).toBe(true);
    expect(result.premium).toBe(false);
    for (const secret of ["sentinel-private", "cus_private", "private@example.invalid"]) expect(JSON.stringify(result)).not.toContain(secret);
    expect(query.select.mock.calls[0][0]).not.toMatch(/owner|stripe_customer|\*/);
  });
  it("keeps provider relevance order and never trusts provider premium labels", async () => {
    const query = { select: vi.fn(), in: vi.fn().mockResolvedValue({ data: [{ id: "paid-business", place_id: "google:second", subscription_status: "active", subscription_period_end: new Date(Date.now() + 86400000).toISOString() }], error: null }) };
    query.select.mockReturnValue(query);
    mocks.getDb.mockReturnValue({ from: vi.fn().mockReturnValue(query) });
    const place = { name: "Place", address: "Town", latitude: 1, longitude: 1, category: "Cafe", source: "openbookly" as const };
    const results = await enrichPlaces([{ ...place, id: "google:first", claimed: true, premium: true, businessId: "forged" }, { ...place, id: "google:second" }]);
    expect(results.map(row => row.id)).toEqual(["google:first", "google:second"]);
    expect(results[0]).toMatchObject({ claimed: false, premium: false, businessId: undefined });
    expect(results[1]).toMatchObject({ claimed: true, premium: true, businessId: "paid-business" });
  });
});
