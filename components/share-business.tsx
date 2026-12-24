"use client";

import { useId, useRef, useState } from "react";
import { Check, Share2 } from "lucide-react";
import { businessMapUrl, shareBusinessLink, type BusinessShareResult } from "@/lib/business-sharing";
import "./share-business.css";

type ShareBusinessProps = { placeId: string; businessName: string; buttonLabel?: string };

export function ShareBusiness({ placeId, businessName, buttonLabel = "Share business" }: ShareBusinessProps) {
  const url = businessMapUrl(placeId);
  if (!url) return null;
  return <BusinessShareControl key={placeId} placeId={placeId} businessName={businessName} buttonLabel={buttonLabel} url={url} />;
}

function BusinessShareControl({ placeId, businessName, buttonLabel, url }: ShareBusinessProps & { url: string }) {
  const feedbackId = useId();
  const [state, setState] = useState<BusinessShareResult | "idle" | "sharing">("idle");
  const busy = useRef(false);

  async function share() {
    if (busy.current) return;
    busy.current = true;
    setState("sharing");
    try { setState(await shareBusinessLink(placeId, businessName)); }
    catch { setState("manual"); }
    finally { busy.current = false; }
  }

  const complete = state === "copied" || state === "shared";
  return <div className="ob-business-share">
    <button type="button" className="ob-share-business-button" onClick={share} disabled={state === "sharing"} aria-label={`Share ${businessName}`} aria-describedby={feedbackId}>
      {complete ? <Check size={16} aria-hidden="true" /> : <Share2 size={16} aria-hidden="true" />}
      {state === "sharing" ? "Sharing…" : buttonLabel}
    </button>
    <div className="ob-share-feedback" id={feedbackId} role="status" aria-live="polite">
      {state === "copied" && "Business link copied. Paste it wherever you’d like to share."}
      {state === "shared" && "Business link shared."}
      {state === "cancelled" && "Sharing cancelled."}
      {state === "manual" && "Copy this link to share this business:"}
    </div>
    {state === "manual" && <label className="ob-share-manual"><span>Openbookly business link</span><textarea value={url} readOnly rows={3} onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()} /></label>}
  </div>;
}
