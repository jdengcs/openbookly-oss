import type { BeforeSendEvent } from "@vercel/analytics/next";

const TRAFFIC_PATHS = new Set(["/", "/dashboard", "/privacy", "/terms", "/how-it-works", "/for-businesses", "/faq"]);

/** Auth redirects, credentials in query strings, and private reporting routes
 * never enter page analytics. Actions use our separate aggregate-only endpoint. */
export function sanitizeTrafficEvent(event: BeforeSendEvent): BeforeSendEvent | null {
  if (event.type !== "pageview") return null;
  const url = sanitizePageUrl(event.url);
  return url ? { ...event, url } : null;
}

export function sanitizePageUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (!TRAFFIC_PATHS.has(url.pathname)) return null;
    url.search = "";
    url.hash = "";
    return url.href;
  } catch { return null; }
}
