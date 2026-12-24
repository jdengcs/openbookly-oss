import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), user: vi.fn(), limit: vi.fn(), google: vi.fn(),
  signInWithPassword: vi.fn(), signUp: vi.fn(), signOut: vi.fn(), resend: vi.fn(), resetPasswordForEmail: vi.fn(), updateUser: vi.fn(), signInWithOAuth: vi.fn(), exchangeCodeForSession: vi.fn(), verifyOtp: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", () => ({
  createAuthClient: mocks.createClient, verifiedAuthUser: mocks.user, googleAuthEnabled: mocks.google,
  authUserDto: (user: { id: string; email: string } | null) => user ? { id: user.id, email: user.email, displayName: "", emailVerified: true } : null,
}));
vi.mock("@/lib/server/db", () => ({ consumeLimit: mocks.limit }));
import { POST } from "@/app/api/auth/[action]/route";
import { GET as callback } from "@/app/api/auth/callback/route";
import { safeReturnTo } from "@/lib/server/auth-security";

const request = (body: unknown, origin = "https://openbookly.com") => new Request("https://openbookly.com/api/auth/sign-in", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
const post = (action: string, body: unknown, origin?: string) => POST(request(body, origin), { params: Promise.resolve({ action }) });
const rawUser = { id: "owner", email: "owner@example.invalid", app_metadata: { hidden: "secret" } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://openbookly.com");
  vi.stubEnv("SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("RATE_LIMIT_SALT", "test-salt");
  mocks.createClient.mockResolvedValue({ auth: mocks });
  mocks.limit.mockResolvedValue(undefined);
  mocks.user.mockResolvedValue(null);
  mocks.google.mockReturnValue(false);
  mocks.signInWithPassword.mockResolvedValue({ data: { user: rawUser, session: { access_token: "secret-token" } }, error: null });
  mocks.signUp.mockResolvedValue({ data: { user: rawUser, session: null }, error: null });
  mocks.resend.mockResolvedValue({ error: null });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.resetPasswordForEmail.mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("authentication request boundaries", () => {
  it("rejects cross-site sign-in before touching sessions or providers", async () => {
    expect((await post("sign-in", { email: "owner@example.invalid", password: "pass123456" }, "https://evil.example")).status).toBe(403);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
  it("does not return access tokens or user metadata after password sign-in", async () => {
    const response = await post("sign-in", { email: "owner@example.invalid", password: "pass123456" });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain("secret");
    expect(response.headers.get("cache-control")).toContain("private");
    expect(mocks.limit).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(mocks.limit.mock.calls)).not.toContain("owner@example.invalid");
  });
  it("fails closed when durable limits are unavailable before any email is sent", async () => {
    mocks.limit.mockRejectedValueOnce(new Error("Storage unavailable"));
    expect((await post("sign-up", { email: "owner@example.invalid", password: "pass123456" })).status).toBe(503);
    expect(mocks.signUp).not.toHaveBeenCalled();
  });
  it("requires confirmation while preserving a safe return-to-map path", async () => {
    const response = await post("sign-up", { email: "owner@example.invalid", password: "pass123456", displayName: "Owner", returnTo: "/?place=osm%3AN%3A1&claim=1" });
    expect(await response.json()).toEqual({ user: null, requiresEmailConfirmation: true });
    const options = mocks.signUp.mock.calls[0][0].options;
    expect(options.data).toEqual({ display_name: "Owner" });
    const destination = new URL(options.emailRedirectTo);
    expect(destination.origin).toBe("https://openbookly.com");
    expect(destination.searchParams.get("returnTo")).toBe("/?place=osm%3AN%3A1&claim=1");
    expect(options).not.toHaveProperty("email_confirm");
  });
  it("allows unauthenticated confirmation resends without disclosing account existence", async () => {
    mocks.resend.mockResolvedValue({ error: { code: "user_not_found", status: 400 } });
    const response = await post("resend-verification", { email: "missing@example.invalid" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
  });
  it("uses the authenticated email instead of an attacker-supplied resend address", async () => {
    mocks.user.mockResolvedValue({ email: "owner@example.invalid", emailVerified: false });
    await post("resend-verification", { email: "target@example.invalid" });
    expect(mocks.resend.mock.calls[0][0].email).toBe("owner@example.invalid");
  });
  it("keeps email-provider setup failures visible rather than claiming delivery", async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ error: { code: "unexpected_failure", status: 500 } });
    expect((await post("forgot-password", { email: "owner@example.invalid" })).status).toBe(503);
  });
  it("requires a verified server session before changing a password", async () => {
    expect((await post("update-password", { password: "pass123456" })).status).toBe(401);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("signs out the current browser only after same-origin validation", async () => {
    expect((await post("sign-out", {})).status).toBe(200);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
  it("keeps Google gated and accepts only the configured Supabase authorize URL", async () => {
    expect((await post("google", {})).status).toBe(503);
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
    mocks.google.mockReturnValue(true);
    mocks.signInWithOAuth.mockResolvedValue({ data: { url: "https://evil.example/authorize" }, error: null });
    expect((await post("google", {})).status).toBe(503);
    mocks.signInWithOAuth.mockResolvedValue({ data: { url: "https://project.supabase.co/auth/v1/authorize?provider=google" }, error: null });
    expect((await post("google", {})).status).toBe(200);
  });
});

describe("authentication callback redirects", () => {
  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/%2Fevil.example", "/%252fevil.example", "/%0aevil", "/api/auth/sign-out", "/handler/sign-in", "/bad%ZZ"])("rejects unsafe return path %s", value => {
    expect(safeReturnTo(value)).toBe("/dashboard");
  });
  it("exchanges authorization codes and never carries code tokens to the destination", async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({ data: { session: {} }, error: null });
    const response = await callback(new Request("https://openbookly.com/api/auth/callback?code=sensitive-code&returnTo=%2F%3Fplace%3Dosm%253AN%253A1"));
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("sensitive-code");
    expect(response.headers.get("location")).toBe("https://openbookly.com/?place=osm%3AN%3A1");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it("uses Supabase recovery verification before showing the password form", async () => {
    const token = "a".repeat(64);
    mocks.verifyOtp.mockResolvedValue({ data: { session: {} }, error: null });
    const response = await callback(new Request(`https://openbookly.com/api/auth/callback?token_hash=${token}&type=recovery&returnTo=%2Fdashboard`));
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: token, type: "recovery" });
    expect(response.headers.get("location")).toContain("/handler/reset-password?returnTo=%2Fdashboard");
  });
  it("turns rejected codes into a safe error page without leaking provider details", async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({ data: {}, error: { message: "sensitive-provider-details" } });
    const response = await callback(new Request("https://openbookly.com/api/auth/callback?code=invalid&returnTo=https://evil.example"));
    expect(response.headers.get("location")).toBe("https://openbookly.com/handler/error?error=link_expired&returnTo=%2Fdashboard");
    expect(response.headers.get("location")).not.toContain("sensitive");
  });
});
