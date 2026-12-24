import { z } from "zod";
import { createAuthClient, authUserDto, googleAuthEnabled, verifiedAuthUser } from "@/lib/server/auth";
import { authCacheHeaders, authConfig } from "@/lib/server/auth-config";
import { authCallbackUrl, emailSchema, limitAuth, passwordSchema, returnToSchema, throwAuthError } from "@/lib/server/auth-security";
import { ApiError, apiError, assertSameOrigin, readBody } from "@/lib/server/security";

export const dynamic = "force-dynamic";
const credentials = z.object({ email: emailSchema, password: passwordSchema }).strict();
const registration = credentials.extend({ displayName: z.string().trim().max(120).optional(), returnTo: returnToSchema }).strict();
const destination = z.object({ returnTo: returnToSchema }).strict();
const emailDestination = destination.extend({ email: emailSchema }).strict();
const resend = destination.extend({ email: emailSchema.optional() }).strict();
const password = z.object({ password: passwordSchema }).strict();
const empty = z.object({}).strict();
const result = (body: unknown) => Response.json(body, { headers: authCacheHeaders });

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  try {
    assertSameOrigin(request);
    const { action } = await context.params;
    const client = await createAuthClient();
    switch (action) {
      case "sign-in": {
        const body = await readBody(request, credentials, 4096);
        await limitAuth(request, action, body.email);
        const { data, error } = await client.auth.signInWithPassword(body);
        throwAuthError(error, action);
        const user = authUserDto(data.user);
        if (!data.session || !user) throw new ApiError(401, "Sign in with your email and password.", "sign_in_required");
        return result({ user });
      }
      case "sign-up": {
        const body = await readBody(request, registration, 4096);
        await limitAuth(request, action, body.email);
        const { data, error } = await client.auth.signUp({ email: body.email, password: body.password, options: {
          data: { display_name: body.displayName || "" }, emailRedirectTo: authCallbackUrl(request, body.returnTo),
        } });
        throwAuthError(error, action);
        // Supabase intentionally obscures existing accounts. A pending response
        // means only that the provider accepted the flow, never that mail arrived.
        return result({ user: data.session ? authUserDto(data.user) : null, requiresEmailConfirmation: !data.session });
      }
      case "sign-out": {
        await readBody(request, empty, 512);
        const { error } = await client.auth.signOut({ scope: "local" });
        throwAuthError(error, action);
        return result({ success: true });
      }
      case "resend-verification": {
        const body = await readBody(request, resend, 4096);
        const user = await verifiedAuthUser(client);
        const email = user?.email || body.email;
        if (!email) throw new ApiError(400, "Enter your email address to resend the link.", "email_required");
        await limitAuth(request, action, email);
        if (!user?.emailVerified) {
          const { error } = await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: authCallbackUrl(request, body.returnTo) } });
          throwAuthError(error, action);
        }
        return result({ success: true });
      }
      case "forgot-password": {
        const body = await readBody(request, emailDestination, 4096);
        await limitAuth(request, action, body.email);
        const { error } = await client.auth.resetPasswordForEmail(body.email, { redirectTo: authCallbackUrl(request, body.returnTo, true) });
        throwAuthError(error, action);
        return result({ success: true });
      }
      case "update-password": {
        const body = await readBody(request, password, 2048);
        const user = await verifiedAuthUser(client);
        if (!user) throw new ApiError(401, "Open the password reset link in your email to continue.", "sign_in_required");
        await limitAuth(request, action, user.email);
        const { data, error } = await client.auth.updateUser({ password: body.password });
        throwAuthError(error, action);
        return result({ user: authUserDto(data.user), success: true });
      }
      case "google": {
        const body = await readBody(request, destination, 4096);
        if (!googleAuthEnabled()) throw new ApiError(503, "Google sign-in is temporarily unavailable. Please try again later.", "google_unavailable");
        await limitAuth(request, action);
        const { data, error } = await client.auth.signInWithOAuth({ provider: "google", options: {
          redirectTo: authCallbackUrl(request, body.returnTo), skipBrowserRedirect: true,
          queryParams: { prompt: "select_account" },
        } });
        throwAuthError(error, action);
        const url = data.url ? new URL(data.url) : null;
        if (!url || url.origin !== authConfig()?.url || url.pathname !== "/auth/v1/authorize") throw new ApiError(503, "Google sign-in could not start. Please try again.", "auth_unavailable");
        return result({ url: url.href });
      }
      default: throw new ApiError(404, "This account action was not found.", "not_found");
    }
  } catch (error) {
    const response = apiError(error);
    for (const [name, value] of Object.entries(authCacheHeaders)) response.headers.set(name, value);
    return response;
  }
}
