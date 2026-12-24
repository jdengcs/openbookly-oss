import { NextResponse } from "next/server";
import { createAuthClient } from "@/lib/server/auth";
import { authCacheHeaders } from "@/lib/server/auth-config";
import { authOrigin, safeReturnTo } from "@/lib/server/auth-security";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const url = new URL(request.url);
  const returnTo = safeReturnTo(url.searchParams.get("returnTo"));
  const origin = authOrigin(request);
  const redirect = (path: string) => NextResponse.redirect(new URL(path, origin), { status: 303, headers: authCacheHeaders });
  try {
    const code = url.searchParams.get("code");
    const tokenHash = url.searchParams.get("token_hash");
    const type = url.searchParams.get("type");
    if (url.searchParams.has("error") || (!code && !tokenHash)) throw new Error("Missing authorization response");
    const client = await createAuthClient();
    let recovery = false;
    if (code && !tokenHash && code.length <= 2048) {
      // Supabase matches this authorization code against the HttpOnly PKCE
      // verifier stored when this browser initiated the flow.
      const { data, error } = await client.auth.exchangeCodeForSession(code);
      if (error || !data.session) throw new Error("Invalid authorization code");
      recovery = ("redirectType" in data && data.redirectType === "recovery") || url.searchParams.get("flow") === "recovery";
    } else if (!code && tokenHash && /^[a-zA-Z0-9_-]{20,512}$/.test(tokenHash) && (type === "email" || type === "signup" || type === "recovery")) {
      // Custom Supabase email templates can link directly here, including when
      // users open email on a different device from the one used to sign up.
      const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type });
      if (error || !data.session) throw new Error("Invalid email link");
      recovery = type === "recovery";
    } else throw new Error("Unsupported authorization response");
    return redirect(recovery ? `/handler/reset-password?returnTo=${encodeURIComponent(returnTo)}` : returnTo);
  } catch {
    return redirect(`/handler/error?error=link_expired&returnTo=${encodeURIComponent(returnTo)}`);
  }
}
