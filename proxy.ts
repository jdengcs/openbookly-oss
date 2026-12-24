import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authCacheHeaders, authConfig, authCookieOptions } from "@/lib/server/auth-config";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const config = authConfig();
  if (config) {
    const client = createServerClient(config.url, config.key, {
      cookieOptions: authCookieOptions,
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(values, headers) {
          for (const { name, value } of values) request.cookies.set(name, value);
          const previous = response.cookies.getAll();
          response = NextResponse.next({ request });
          for (const cookie of previous) response.cookies.set(cookie);
          for (const { name, value, options } of values) response.cookies.set(name, value, { ...options, ...authCookieOptions });
          for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
        },
      },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(12_000) }) },
    });
    // Refresh only; protected APIs independently validate current user/owner.
    try { await client.auth.getClaims(); } catch { /* The page shows an actionable service error. */ }
  }
  for (const [name, value] of Object.entries(authCacheHeaders)) response.headers.set(name, value);
  return response;
}

export const config = { matcher: ["/dashboard/:path*", "/handler/:path*", "/platform/:path*"] };
