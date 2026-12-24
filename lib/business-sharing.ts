import { isPlaceId } from "./place-data";
import { SITE_URL } from "./site";

/** Build from public identity only: the current URL may contain private context. */
export function businessMapUrl(placeId: string): string | null {
  return isPlaceId(placeId) ? `${SITE_URL}/?place=${encodeURIComponent(placeId)}` : null;
}

export type BusinessShareResult = "shared" | "copied" | "cancelled" | "manual";

/** Call only from the visitor's explicit share action. */
export async function shareBusinessLink(placeId: string, businessName: string): Promise<BusinessShareResult> {
  const url = businessMapUrl(placeId);
  if (!url) throw new Error("This business does not have a map link.");
  const data = { title: `${businessName} on Openbookly`, url };
  if (typeof navigator.share === "function") {
    try {
      if (!navigator.canShare || navigator.canShare(data)) {
        await navigator.share(data);
        return "shared";
      }
    } catch (cause) {
      // Closing the native sheet is intentional; do not copy behind the visitor's back.
      if (cause instanceof Error && cause.name === "AbortError") return "cancelled";
    }
  }
  try {
    if (typeof navigator.clipboard?.writeText !== "function") return "manual";
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "manual";
  }
}
