import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ db: vi.fn(), rpc: vi.fn(), limit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({ getDb: mocks.db, consumeLimit: mocks.limit }));
import { COMMUNITY_COOKIE, COOKIE_LIFETIME_SECONDS, communityNetwork, communityNetworkHash, communitySnapshotDto, communityVisitorHash, excludedCommunityRequest, parseCommunityCookie, signedCommunityCookie } from "../../lib/server/community";
import { GET, POST } from "../../app/api/community/route";
import { ApiError } from "../../lib/server/security";
const now = new Date("2026-09-13T18:00:00.900Z").getTime();
const agent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36";
const snapshot = { uniqueVisitors: 1, hereNow: 1, goal: 10000, startedAt: "2026-09-13T17:00:00Z", asOf: "2026-09-13T18:00:00Z" };
const identity = { identity: "a".repeat(43), issuedAt: now - 10_000 };
function request(cookie?: string, headers: Record<string, string> = {}, body: unknown = {}) {
  return new Request("https://openbookly.com/api/community", { method: "POST", headers: { origin: "https://openbookly.com", "content-type": "application/json", "user-agent": agent, "x-vercel-forwarded-for": "203.0.113.8", ...(cookie ? { cookie: `${COMMUNITY_COOKIE}=${cookie}` } : {}), ...headers }, body: JSON.stringify(body) });
}
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(now);
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL", "1");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://openbookly.com"); vi.stubEnv("COMMUNITY_COOKIE_SECRET", "test-only-community-signing-secret-with-32-bytes");
  mocks.db.mockReturnValue({ rpc: mocks.rpc }); mocks.limit.mockResolvedValue(undefined);
  mocks.rpc.mockImplementation(async (name: string) => ({ error: null, data: name === "community_snapshot" ? snapshot : { status: "accepted", snapshot } }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("first-party community identity", () => {
  it("issues a separate secure HttpOnly pending cookie without incrementing a visitor", async () => {
    const response = await POST(request());
    expect(response.status).toBe(202); expect(await response.json()).toEqual({ status: "pending", retryAfterSeconds: 10 });
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-openbookly-community=v1\.[A-Za-z0-9_-]{43}\.\d{13}\.[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000$/);
    expect(cookie).not.toContain("Domain="); expect(mocks.db).not.toHaveBeenCalled();
    expect(mocks.limit).toHaveBeenCalledTimes(4);
    expect(mocks.limit.mock.calls.map(call => call[0])).toEqual(expect.arrayContaining(["community-issue-global-day"]));
  });
  it("requires an exact ten seconds from signed millisecond issuance and cookie confirmation", async () => {
    const cookie = signedCommunityCookie({ ...identity, issuedAt: now });
    vi.setSystemTime(now + 9999);
    const pending = await POST(request(cookie));
    expect(pending.status).toBe(202); expect(await pending.json()).toEqual({ status: "pending", retryAfterSeconds: 1 });
    expect(pending.headers.get("set-cookie")).toBeNull(); expect(mocks.db).not.toHaveBeenCalled(); expect(mocks.limit).not.toHaveBeenCalled();
    vi.setSystemTime(now + 10000);
    const accepted = await POST(request(cookie));
    expect(accepted.status).toBe(200); expect(await accepted.json()).toEqual({ status: "accepted", snapshot });
    expect(accepted.headers.get("set-cookie")).toBeNull();
  });
  it("starts the signed delay after slow storage checks, not before them", async () => {
    mocks.limit.mockImplementation(async () => { vi.setSystemTime(Date.now() + 4000); });
    const response = await POST(request());
    const cookie = response.headers.get("set-cookie")!.split(";")[0].slice(COMMUNITY_COOKIE.length + 1);
    expect(parseCommunityCookie(request(cookie))?.issuedAt).toBe(now + 16000);
    expect((await POST(request(cookie))).status).toBe(202);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it("does not accept tampered IDs, timestamps, signatures, duplicate cookies or the chat cookie", () => {
    const valid = signedCommunityCookie(identity);
    expect(parseCommunityCookie(request(valid))).toEqual(identity);
    for (const modified of [valid.replace("v1.a", "v1.b"), valid.replace(String(identity.issuedAt), String(identity.issuedAt - 1000)), valid.slice(0, -5) + "xxxxx", "untrusted", "v2." + valid.slice(3)]) expect(parseCommunityCookie(request(modified))).toBeNull();
    expect(parseCommunityCookie(request(undefined, { cookie: `${COMMUNITY_COOKIE}=${valid}; ${COMMUNITY_COOKIE}=${valid}` }))).toBeNull();
    expect(parseCommunityCookie(request(undefined, { cookie: `__Host-openbookly-visitor=${identity.identity}` }))).toBeNull();
    expect(parseCommunityCookie(request(signedCommunityCookie({ ...identity, issuedAt: now + 2000 })))).toBeNull();
    expect(parseCommunityCookie(request(signedCommunityCookie({ ...identity, issuedAt: now - COOKIE_LIFETIME_SECONDS * 1000 - 1 })))).toBeNull();
  });
  it("refreshes an old cookie with the same identity rather than minting a new visitor", async () => {
    const old = { ...identity, issuedAt: now - 8 * 86400_000 };
    const response = await POST(request(signedCommunityCookie(old)));
    const cookie = response.headers.get("set-cookie")!.split(";")[0].slice(COMMUNITY_COOKIE.length + 1);
    const refreshed = parseCommunityCookie(request(cookie));
    expect(refreshed).toEqual({ identity: old.identity, issuedAt: now });
    expect(communityVisitorHash(refreshed!.identity)).toBe(communityVisitorHash(old.identity));
  });
  it("keeps a valid signed cookie unchanged through database failures and enrollment caps", async () => {
    const cookie = signedCommunityCookie({ ...identity, issuedAt: now - 8 * 86400_000 });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST000" } }).mockResolvedValueOnce({ data: { status: "limited" }, error: null });
    for (const status of [503, 429]) { const response = await POST(request(cookie)); expect(response.status).toBe(status); expect(response.headers.get("set-cookie")).toBeNull(); }
    expect(parseCommunityCookie(request(cookie))?.identity).toBe(identity.identity);
  });
  it("never falls back to unrelated service or authentication keys", async () => {
    vi.stubEnv("COMMUNITY_COOKIE_SECRET", ""); vi.stubEnv("RATE_LIMIT_SALT", "another-project-key"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "another-service-key");
    const response = await POST(request()); expect(response.status).toBe(503);
    expect(mocks.db).not.toHaveBeenCalled(); expect(mocks.limit).not.toHaveBeenCalled(); expect(response.headers.get("set-cookie")).toBeNull();
  });
});

describe("excluded traffic and allocation boundaries", () => {
  it.each([{ dnt: "1" }, { "sec-gpc": "1" }, { "user-agent": "Googlebot/2.1" }, { "user-agent": "Mozilla/5.0 HeadlessChrome/140.0" }, { "user-agent": "curl/8.0" }, { "user-agent": "" }] as Record<string, string>[])("excludes privacy signals and known bots before any writes or cookies: %j", async headers => {
    const response = await POST(request(undefined, headers, { unexpected: "also ignored" }));
    expect(response.status).toBe(204); expect(response.headers.get("set-cookie")).toBeNull(); expect(mocks.db).not.toHaveBeenCalled(); expect(mocks.limit).not.toHaveBeenCalled();
  });
  it.each(["preview", "development", ""])('excludes VERCEL_ENV=%s even during a production build', async environment => {
    vi.stubEnv("VERCEL_ENV", environment);
    expect((await POST(request())).status).toBe(204); expect(mocks.db).not.toHaveBeenCalled(); expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("excludes local production start and development regardless of forged request headers", async () => {
    vi.stubEnv("VERCEL", "");
    expect(excludedCommunityRequest(request())).toBe(true);
    expect((await POST(request())).status).toBe(204);
    vi.stubEnv("VERCEL", "1"); vi.stubEnv("NODE_ENV", "development");
    expect((await POST(request())).status).toBe(204); expect(mocks.db).not.toHaveBeenCalled(); expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("rejects client IDs, counts, extra fields and foreign origins", async () => {
    for (const body of [{ uniqueVisitors: 9999 }, { visitorId: identity.identity }, { visible: true }]) expect((await POST(request(undefined, {}, body))).status).toBe(400);
    expect((await POST(request(undefined, { origin: "https://attacker.invalid" }))).status).toBe(403);
    expect(mocks.db).not.toHaveBeenCalled(); expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("bounds cookie minting and never replaces a valid cookie after heartbeat throttling", async () => {
    mocks.limit.mockRejectedValue(new ApiError(429, "Limited", "rate_limited"));
    for (const cookie of [undefined, signedCommunityCookie(identity)]) {
      const response = await POST(request(cookie)); expect(response.status).toBe(429); expect(response.headers.get("set-cookie")).toBeNull();
    }
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it("uses only Vercel's trusted network header; raw IP and user-agent never enter RPC arguments", async () => {
    const first = request(undefined, { "x-forwarded-for": "198.51.100.1" });
    const second = request(undefined, { "x-forwarded-for": "192.0.2.1" });
    expect(communityNetworkHash(first)).toBe(communityNetworkHash(second));
    expect(() => communityNetworkHash(request(undefined, { "x-vercel-forwarded-for": "", "x-forwarded-for": "198.51.100.1" }))).toThrow();
    await POST(request(signedCommunityCookie(identity)));
    expect(mocks.rpc).toHaveBeenCalledWith("record_community_presence", { p_visitor_hash: expect.stringMatching(/^[a-f0-9]{64}$/), p_network_hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(JSON.stringify([mocks.rpc.mock.calls, mocks.limit.mock.calls])).not.toMatch(/203\.0\.113|Mozilla|aaaaaaaa/);
  });
  it("groups IPv6/64 rotation and equivalent IPv4 representations into one enrollment network", () => {
    expect(communityNetwork("2001:db8:1234:5678::1")).toBe(communityNetwork("2001:db8:1234:5678:ffff:1234:3333:4444"));
    expect(communityNetwork("2001:db8:1234:5678::1")).not.toBe(communityNetwork("2001:db8:1234:5679::1"));
    expect(communityNetwork("::ffff:192.0.2.1")).toBe(communityNetwork("192.0.2.1"));
    expect(communityNetwork("::ffff:c000:201")).toBe(communityNetwork("192.0.2.1"));
    expect(communityNetwork("invalid")).toBeNull(); expect(communityNetwork("203.0.113.1:443")).toBeNull();
  });
});

describe("aggregate snapshots and retry semantics", () => {
  it("returns only shared aggregate fields and caches reads without cookies or enrollment", async () => {
    const response = await GET(); expect(await response.json()).toEqual(snapshot);
    expect(response.headers.get("cache-control")).toContain("s-maxage=15"); expect(response.headers.get("set-cookie")).toBeNull();
    expect(mocks.rpc).toHaveBeenCalledWith("community_snapshot"); expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("returns503 on unavailable or invalid totals, never inventing a zero", async () => {
    for (const data of [null, { ...snapshot, uniqueVisitors: -1 }, { ...snapshot, hereNow: 2 }, { ...snapshot, goal: 9999 }, { ...snapshot, startedAt: "2026-09-14T00:00:00Z" }, { ...snapshot, identity: "private" }]) {
      mocks.rpc.mockResolvedValueOnce({ data, error: null }); const response = await GET(); expect(response.status).toBe(503); expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(communitySnapshotDto({ ...snapshot, uniqueVisitors: 0, hereNow: 0 })).toMatchObject({ uniqueVisitors: 0, hereNow: 0 });
  });
  it("replays a lost accepted response and concurrent requests using the identical opaque hash", async () => {
    const accepted = new Set<string>();
    mocks.rpc.mockImplementation(async (_name, args: { p_visitor_hash: string }) => { accepted.add(args.p_visitor_hash); return { error: null, data: { status: "accepted", snapshot: { ...snapshot, uniqueVisitors: accepted.size } } }; });
    const cookie = signedCommunityCookie(identity);
    // The client discards the first response, then repeats exactly the cookie.
    await POST(request(cookie));
    const replies = await Promise.all([POST(request(cookie)), POST(request(cookie))]);
    for (const response of replies) expect(await response.json()).toMatchObject({ status: "accepted", snapshot: { uniqueVisitors: 1 } });
    expect(accepted.size).toBe(1); expect(mocks.rpc.mock.calls.every(call => call[1].p_visitor_hash === communityVisitorHash(identity.identity))).toBe(true);
  });
});
