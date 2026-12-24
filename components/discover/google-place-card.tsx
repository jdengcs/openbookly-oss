"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, RotateCcw } from "lucide-react";
import { GOOGLE_MAP_AUTH_FAILURE, loadGoogleMaps } from "./google-maps-loader";

/** Google owns the card rendering, data, and attribution inside this component. */
export function GooglePlaceCard({ placeId }: { placeId: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let element: HTMLElement | undefined;
    setStatus("loading");
    const failed = () => { if (!cancelled) setStatus("error"); };
    const loaded = () => { window.clearTimeout(timeout); if (!cancelled) setStatus("ready"); };
    const timeout = window.setTimeout(failed, 20_000);
    window.addEventListener(GOOGLE_MAP_AUTH_FAILURE, failed);
    void loadGoogleMaps(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").then(async maps => {
      await maps.importLibrary("places");
      if (cancelled || !container.current) return;
      element = document.createElement("gmp-place-details");
      element.className = "ob-google-native-details";
      const request = document.createElement("gmp-place-details-place-request");
      request.setAttribute("place", placeId.slice(7));
      element.append(request, document.createElement("gmp-place-standard-content"));
      element.addEventListener("gmp-load", loaded);
      element.addEventListener("gmp-error", failed);
      container.current.replaceChildren(element);
    }).catch(failed);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      window.removeEventListener(GOOGLE_MAP_AUTH_FAILURE, failed);
      element?.removeEventListener("gmp-load", loaded);
      element?.removeEventListener("gmp-error", failed);
      element?.remove();
    };
  }, [placeId, attempt]);

  return <div className="ob-google-place-card">
    {status === "loading" && <p className="ob-google-card-status" role="status"><LoaderCircle size={17} className="ob-spin" />Loading Google place details…</p>}
    {status === "error" && <div className="ob-google-card-status" role="alert"><p>Google’s place details are temporarily unavailable.</p><button type="button" className="ob-text-button" onClick={() => setAttempt(value => value + 1)}><RotateCcw size={14} />Try again</button></div>}
    <div ref={container} className="ob-google-card-mount" hidden={status === "error"} />
  </div>;
}
