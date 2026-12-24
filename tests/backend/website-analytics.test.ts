import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), client: vi.fn(), db: vi.fn(), rpc: vi.fn(), from: vi.fn(), range: vi.fn(), limit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", () => ({ createAuthClient: mocks.client, verifiedAuthUser: mocks.user }));
vi.mock("@/lib/server/db", () => ({ getDb: mocks.db, consumeLimit: mocks.limit }));
import { POST } from "../../app/api/analytics/events/route";
import { GET } from "../../app/api/analytics/report/route";
import { summarizeEvents } from "../../lib/server/analytics";
import { EVENT_NAMES } from "../../lib/analytics";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://openbookly.com");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("RATE_LIMIT_SALT", "test-only");
  vi.stubEnv("PLATFORM_ADMIN_EMAILS", "admin@example.invalid");
  vi.stubEnv("VERCEL", "1");
  mocks.user.mockResolvedValue({ id: "admin", email: "admin@example.invalid", emailVerified: true });
  mocks.client.mockResolvedValue({});
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.range.mockResolvedValue({ data: [], error: null });
  const query = { select: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: mocks.range };
  mocks.from.mockReturnValue(query);
  mocks.db.mockReturnValue({ rpc: mocks.rpc, from: mocks.from });
});
afterEach(() => { vi.unstubAllEnvs(); });

const eventRequest = (body: string, headers: Record<string, string> = {}) => new Request("https://openbookly.com/api/analytics/events", {
  method: "POST", headers: { origin: "https://openbookly.com", "content-type": "application/json", "x-vercel-forwarded-for": "203.0.113.42", ...headers }, body,
});

describe("anonymous aggregate ingestion", () => {
  it.each(["preview", "development"])("does not persist %s deployment activity", async environment => {
    vi.stubEnv("VERCEL_ENV", environment);
    expect((await POST(eventRequest('{"event":"page_view_map"}'))).status).toBe(204);
    expect(mocks.db).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("accepts only the event name and applies a bounded hashed request limit", async () => {
    const response = await POST(eventRequest('{"event":"chat_start"}'));
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.rpc).toHaveBeenCalledWith("record_website_event", { p_event: "chat_start" });
    expect(mocks.limit).toHaveBeenCalledWith(expect.stringMatching(/^website-events:[a-f0-9]{64}$/), 120, 60);
    expect(JSON.stringify(mocks.limit.mock.calls)).not.toContain("203.0.113.42");
    expect(mocks.user).not.toHaveBeenCalled();
  });
  it.each([
    ['{"event":"private search"}', {}, 400],
    ['{"event":"search_submit","query":"private text"}', {}, 400],
    ['{"event":"chat_start","userId":"person"}', {}, 400],
    ['{', {}, 400],
    [' '.repeat(257), {}, 413],
    ['{"event":"chat_start"}', { origin: "https://attacker.example" }, 403],
    ['{"event":"chat_start"}', { "content-type": "text/plain" }, 415],
  ])("rejects invalid or cross-origin payloads without writing", async (body, headers, status) => {
    const response = await POST(eventRequest(body, headers));
    expect(response.status).toBe(status);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it.each<Record<string, string>>([{ dnt: "1" }, { "sec-gpc": "1" }])("respects privacy preference headers without even storing a rate identifier", async headers => {
    const response = await POST(eventRequest('{"event":"chat_start"}', headers));
    expect(response.status).toBe(204);
    expect(mocks.db).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });
});

describe("private report authorization", () => {
  it.each([
    [null, 401],
    [{ id: "unconfirmed", email: "admin@example.invalid", emailVerified: false }, 403],
    [{ id: "other", email: "other@example.com", emailVerified: true, user_metadata: { admin: true, email: "admin@example.invalid" } }, 403],
  ])("never reads aggregates for an unauthorized account", async (user, status) => {
    mocks.user.mockResolvedValue(user);
    const response = await GET(new Request("https://openbookly.com/api/analytics/report?days=30"));
    expect(response.status).toBe(status);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it("returns private uncached totals only after server-verified administrator access", async () => {
    const response = await GET(new Request("https://openbookly.com/api/analytics/report?days=7"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect((await response.json()).daily).toHaveLength(7);
    expect(mocks.user).toHaveBeenCalledOnce();
  });
  it.each(["", undefined])("an empty or missing admin allowlist fails closed (%j)", async allowlist => {
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", allowlist);
    expect((await GET(new Request("https://openbookly.com/api/analytics/report"))).status).toBe(403);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it("rejects arbitrary report windows", async () => {
    expect((await GET(new Request("https://openbookly.com/api/analytics/report?days=36500"))).status).toBe(400);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it("paginates beyond the default database response cap", async () => {
    const midnight = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const rows = Array.from({ length: 1100 }, (_, index) => ({
      day: new Date(midnight - Math.floor(index / EVENT_NAMES.length) * 86_400_000).toISOString().slice(0, 10),
      event: EVENT_NAMES[index % EVENT_NAMES.length], count: 1,
    }));
    mocks.range.mockImplementation(async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }));
    const response = await GET(new Request("https://openbookly.com/api/analytics/report?days=90"));
    const report = await response.json();
    expect(mocks.range).toHaveBeenCalledTimes(3);
    expect(Object.values(report.totals).reduce((sum: number, count) => sum + Number(count), 0)).toBe(1100);
  });
});

it("fills missing UTC days and excludes out-of-window or invalid counts", () => {
  const report = summarizeEvents([
    { day: "2026-09-13", event: "chat_start", count: "3" },
    { day: "2026-09-07", event: "search_submit", count: 2 },
    { day: "2026-09-06", event: "chat_start", count: 10 },
    { day: "2026-09-13", event: "unexpected", count: 500 },
    { day: "2026-09-13", event: "search_submit", count: -1 },
  ], 7, new Date("2026-09-13T00:01:00Z"));
  expect(report.daily).toHaveLength(7);
  expect(report.start).toBe("2026-09-07");
  expect(report.totals.chat_start).toBe(3);
  expect(report.totals.search_submit).toBe(2);
  expect(report.daily[1].counts.chat_start).toBe(0);
});
