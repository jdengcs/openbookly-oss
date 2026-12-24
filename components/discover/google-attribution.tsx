import type { Place } from "@/lib/types";
import { safePublicUrl } from "@/lib/place-data";

/** Compact attribution: Google's spelling, size, color, and no-translation rules. */
export function GoogleAttribution({ attributions = [] }: { attributions?: Place["attributions"] }) {
  return <div style={{ fontFamily: "Roboto, Arial, sans-serif", fontSize: 12, fontWeight: 400, fontStyle: "normal", letterSpacing: "normal", color: "#5e5e5e", lineHeight: 1.5, padding: "8px 0" }}>
    <span translate="no" style={{ whiteSpace: "nowrap" }}>Google Maps</span>
    {attributions.map((attribution, index) => {
      const href = safePublicUrl(attribution.uri);
      return <span key={`${attribution.name}-${index}`}> · {href ? <a href={href} target="_blank" rel="noopener noreferrer">{attribution.name}</a> : attribution.name}</span>;
    })}
  </div>;
}
