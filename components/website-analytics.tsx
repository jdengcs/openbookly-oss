"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { sanitizePageUrl, sanitizeTrafficEvent } from "@/lib/traffic-privacy";

function optedOut() {
  return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function WebsiteAnalytics() {
  return <><Analytics beforeSend={event => {
    if (optedOut()) return null;
    return sanitizeTrafficEvent(event);
  }} /><SpeedInsights beforeSend={event => {
    if (optedOut()) return null;
    const url = sanitizePageUrl(event.url);
    return url ? { ...event, url, route: new URL(url).pathname } : null;
  }} /></>;
}
