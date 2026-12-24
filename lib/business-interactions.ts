import { isPlaceId } from "./place-data";

/** Only activity explicitly associated with the selected business. Contacts and
 * transcripts use separate, consent-aware endpoints; never add them here. */
export const BUSINESS_ACTIONS = ["business_card_open", "chat_open", "directions_click", "business_website_click"] as const;
export type BusinessAction = typeof BUSINESS_ACTIONS[number];

export function trackBusinessAction(placeId: string, event: BusinessAction): void {
  if (process.env.NODE_ENV !== "production" || typeof window === "undefined" || typeof navigator === "undefined") return;
  if (!isPlaceId(placeId) || !BUSINESS_ACTIONS.includes(event)) return;
  if (navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true) return;
  try {
    void fetch("/api/interactions", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ placeId, event }), credentials: "omit", referrerPolicy: "no-referrer",
      keepalive: true, signal: AbortSignal.timeout(3000),
    }).catch(() => { /* Activity logging must never block a business visit. */ });
  } catch { /* Unsupported browser APIs or blocked tracking are harmless. */ }
}
