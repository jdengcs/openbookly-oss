import type { User } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), create: vi.fn(), cookies: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.create }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
import { authUserDto, createAuthClient, getAuthState, verifiedAuthUser } from "@/lib/server/auth";
import { authConfig } from "@/lib/server/auth-config";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_GOOGLE_ENABLED", "false");
  mocks.create.mockReturnValue({ auth: { getUser: mocks.getUser } });
  mocks.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
});
afterEach(() => vi.unstubAllEnvs());

describe("Supabase server identity", () => {
  it("does not accept privileged keys in the authentication client", () => {
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_secret_never-for-auth");
    expect(authConfig()).toBeNull();
  });
  it("renders a no-setup state without touching cookies or constructing a client", async () => {
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect(await getAuthState()).toEqual({ user: null, configured: false, googleEnabled: false });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.cookies).not.toHaveBeenCalled();
  });
  it("uses verified provider email timestamps, never user-editable verification flags", () => {
    const source = { id: "owner", email: "owner@example.invalid", user_metadata: { email_verified: true, email_confirmed_at: "forged", display_name: "Owner", role: "admin" } } as unknown as User;
    expect(authUserDto(source)).toEqual({ id: "owner", email: "owner@example.invalid", displayName: "Owner", emailVerified: false });
    expect(authUserDto({ ...source, email_confirmed_at: "2026-09-13T00:00:00Z" })?.emailVerified).toBe(true);
    expect(authUserDto({ ...source, is_anonymous: true })).toBeNull();
  });
  it("validates through auth.getUser and projects no session tokens or private metadata", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "owner", email: "owner@example.invalid", email_confirmed_at: "confirmed", user_metadata: { secret: "sentinel" }, app_metadata: { role: "admin" } } }, error: null });
    const state = await getAuthState();
    expect(mocks.getUser).toHaveBeenCalledTimes(1);
    expect(state.user?.emailVerified).toBe(true);
    expect(JSON.stringify(state)).not.toMatch(/sentinel|app_metadata|admin/);
  });
  it("distinguishes an absent/expired session from an unavailable auth provider", async () => {
    const client = await createAuthClient();
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { name: "AuthSessionMissingError" } });
    expect(await verifiedAuthUser(client)).toBeNull();
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { status: 503, name: "AuthApiError" } });
    await expect(verifiedAuthUser(client)).rejects.toMatchObject({ status: 503, code: "auth_unavailable" });
  });
  it("uses fresh HttpOnly cookie clients and does not silently lose mutation cookies", async () => {
    mocks.cookies.mockResolvedValue({ getAll: () => [], set: () => { throw new Error("Read-only cookies"); } });
    await createAuthClient();
    const options = mocks.create.mock.calls[0][2];
    expect(options.cookieOptions).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(() => options.cookies.setAll([{ name: "session", value: "value", options: {} }])).toThrow("Read-only");
    await createAuthClient(true);
    expect(() => mocks.create.mock.calls[1][2].cookies.setAll([{ name: "session", value: "value", options: {} }])).not.toThrow();
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });
});
