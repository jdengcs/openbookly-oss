import "server-only";
import { SUPPORT_EMAIL } from "@/lib/site";
import { createClient } from "@supabase/supabase-js";
import { ApiError } from "./security";

export function databaseConfigured(): boolean {
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function getDb() {
  if (!databaseConfigured()) {
    throw new ApiError(503, `Business services are waiting for database setup. Contact ${SUPPORT_EMAIL}.`, "setup_required");
  }
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(12_000), cache: "no-store" }) },
  });
}

export async function consumeLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
  const { data, error, status } = await getDb().rpc("consume_rate_limit", { p_key: key, p_limit: limit, p_window_seconds: windowSeconds });
  if (error) {
    // Classify connectivity without logging keys, fingerprints, bodies, SQL,
    // provider messages or stack traces, any of which can contain user data.
    console.error("Secure request limit check failed", {
      status: Number.isInteger(status) ? status : 0,
      code: /^[A-Z0-9_]{1,30}$/.test(error.code || "") ? error.code : "unknown",
      timeout: /TimeoutError|AbortError|timed out/i.test(error.message || ""),
    });
    throw new ApiError(503, "Secure request limits are temporarily unavailable. Please try again.", "service_unavailable");
  }
  if (data !== true) throw new ApiError(429, "This service has reached its request limit. Please try again later.", "rate_limited");
}
