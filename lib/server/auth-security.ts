import "server-only";
import { SUPPORT_EMAIL } from "@/lib/site";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { consumeLimit } from "./db";
import { ApiError, appOrigin, requestFingerprint } from "./security";

export const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
export const passwordSchema = z.string().min(8, "Use at least 8 characters for your password.").max(128, "Use at most 128 characters for your password.");
export const returnToSchema = z.string().max(2048).optional();

/** Parsing base only. A returned path never leaves the current origin. */
const RELATIVE_BASE = "https://relative.invalid";

export function safeReturnTo(value: string | null | undefined): string {
  if (!value || value.length > 2048 || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return "/dashboard";
  try {
    const url = new URL(value, RELATIVE_BASE);
    let path = url.pathname;
    // Reject repeated encoding as well as ordinary slash/control tricks.
    for (let depth = 0; depth < 3; depth++) {
      const decoded = decodeURIComponent(path);
      if (decoded.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(decoded) || /^\/(?:api|handler)(?:\/|$)/.test(decoded)) return "/dashboard";
      if (decoded === path) break;
      path = decoded;
    }
    if (url.origin !== RELATIVE_BASE) return "/dashboard";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return "/dashboard"; }
}

export function authOrigin(request: Request): string {
  const canonical = appOrigin();
  const requested = new URL(request.url).origin;
  if (requested === canonical || (process.env.VERCEL_URL && requested === `https://${process.env.VERCEL_URL}`)) return requested;
  return canonical;
}

export function authCallbackUrl(request: Request, returnTo: string | undefined, recovery = false): string {
  const callback = new URL("/api/auth/callback", authOrigin(request));
  callback.searchParams.set("returnTo", safeReturnTo(returnTo));
  if (recovery) callback.searchParams.set("flow", "recovery");
  return callback.href;
}

export async function limitAuth(request: Request, action: string, email?: string) {
  const emailAction = ["sign-up", "resend-verification", "forgot-password"].includes(action);
  await consumeLimit(`auth:${action}:ip:${requestFingerprint(request)}`, emailAction ? 10 : 20, emailAction ? 3600 : 600);
  if (email) {
    const salt = process.env.RATE_LIMIT_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!salt) throw new ApiError(503, "Account services are waiting for secure storage setup.", "setup_required");
    const digest = createHmac("sha256", salt).update(email.trim().toLowerCase()).digest("hex");
    // All mail flows share this quota, so changing endpoints cannot bypass it.
    await consumeLimit(`auth:${emailAction ? "email" : action}:address:${digest}`, emailAction ? 3 : 10, emailAction ? 3600 : 600);
  }
  await consumeLimit(`auth:${emailAction ? "email" : "request"}:global`, emailAction ? 100 : 1000, 3600);
}

export function throwAuthError(error: { code?: string; status?: number } | null, action: string): void {
  if (!error) return;
  if (error.status === 429 || ["over_email_send_rate_limit", "over_request_rate_limit"].includes(error.code || "")) throw new ApiError(429, "Too many attempts. Please wait before trying again.", "rate_limited");
  if (error.code === "email_not_confirmed") throw new ApiError(403, "Check your email and confirm your address before signing in.", "email_verification_required");
  if (error.code === "invalid_credentials") throw new ApiError(401, "The email or password is incorrect.", "invalid_credentials");
  if (error.code === "weak_password") throw new ApiError(400, "Choose a stronger password with a mix of letters, numbers, and symbols.", "weak_password");
  if (error.code === "same_password") throw new ApiError(400, "Choose a different password from your current one.", "same_password");
  if (action === "sign-up" && ["user_already_exists", "email_exists"].includes(error.code || "")) return;
  if (["forgot-password", "resend-verification"].includes(action) && ["user_not_found", "email_not_found"].includes(error.code || "")) return;
  throw new ApiError(503, `Account services could not finish this request. Please try again soon or contact ${SUPPORT_EMAIL}.`, "auth_unavailable");
}
