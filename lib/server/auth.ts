import "server-only";
import { SUPPORT_EMAIL } from "@/lib/site";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { AuthSession, AuthUser } from "@/lib/auth-types";
import { authConfig, authCookieOptions } from "./auth-config";
import { ApiError } from "./security";

export function authConfigured(): boolean { return authConfig() !== null; }
export function googleAuthEnabled(): boolean { return authConfigured() && process.env.SUPABASE_GOOGLE_ENABLED === "true"; }

export async function createAuthClient(readOnly = false) {
  const config = authConfig();
  if (!config) throw new ApiError(503, `Sign-in is being connected. Please try again soon or contact ${SUPPORT_EMAIL}.`, "setup_required");
  const store = await cookies();
  return createServerClient(config.url, config.key, {
    cookieOptions: authCookieOptions,
    cookies: {
      getAll: () => store.getAll(),
      setAll(values) {
        try { for (const { name, value, options } of values) store.set(name, value, { ...options, ...authCookieOptions }); }
        catch (error) {
          // Proxy refreshes page sessions before Server Components render. API
          // mutations must propagate cookie failures instead of claiming success.
          if (!readOnly) throw error;
        }
      },
    },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(12_000) }) },
  });
}

export function authUserDto(user: User | null): AuthUser | null {
  if (!user || user.is_anonymous || !user.email) return null;
  const name = user.user_metadata?.display_name ?? user.user_metadata?.full_name ?? user.user_metadata?.name;
  return {
    id: user.id, email: user.email,
    displayName: typeof name === "string" ? name.slice(0, 120) : "",
    // User-editable metadata is display-only. Supabase's confirmed timestamp
    // comes from the verified /user response and is the sole claim prerequisite.
    emailVerified: !!user.email_confirmed_at,
  };
}

export async function verifiedAuthUser(client: SupabaseClient): Promise<AuthUser | null> {
  const { data, error } = await client.auth.getUser();
  if (error) {
    if (error.name === "AuthSessionMissingError" || ["session_not_found", "refresh_token_not_found", "refresh_token_already_used", "bad_jwt", "user_not_found", "session_expired"].includes(error.code || "")) return null;
    throw new ApiError(503, "We couldn’t check your sign-in. Please try again.", "auth_unavailable");
  }
  return authUserDto(data.user);
}

export async function getAuthState(): Promise<AuthSession> {
  const state: AuthSession = { user: null, configured: authConfigured(), googleEnabled: googleAuthEnabled() };
  if (!state.configured) return state;
  try { state.user = await verifiedAuthUser(await createAuthClient(true)); }
  catch { state.error = "We couldn’t check your sign-in. Please try again."; }
  return state;
}
