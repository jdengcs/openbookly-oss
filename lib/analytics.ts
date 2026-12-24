/** Event names are the entire action payload. Never add search text, business
 * identifiers, locations, messages, files, URLs, or identity properties. */
export const EVENT_NAMES = [
  "page_view_map", "page_view_dashboard", "page_view_sign_in",
  "search_submit", "category_select", "search_area", "location_request",
  "business_card_open", "chat_open", "chat_start", "directions_click", "business_website_click",
  "claim_start", "claim_complete", "knowledge_upload", "knowledge_delete",
  "billing_checkout_start", "billing_portal_open",
] as const;

export type ActionEvent = typeof EVENT_NAMES[number];

/** Best-effort aggregate diagnostics must never interrupt a visitor's action. */
export function trackAction(event: ActionEvent): void {
  if (process.env.NODE_ENV !== "production") return;
  if (typeof window === "undefined" || typeof navigator === "undefined" || !EVENT_NAMES.includes(event)) return;
  if (navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true) return;
  try {
    void fetch("/api/analytics/events", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event }), credentials: "omit", referrerPolicy: "no-referrer",
      keepalive: true, signal: AbortSignal.timeout(3000),
    }).catch(() => { /* Diagnostics never block the product or retry. */ });
  } catch { /* Unsupported browser APIs or blocked requests are harmless. */ }
}
