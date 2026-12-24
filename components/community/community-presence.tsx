"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { CommunityCounter } from "./community-counter";
import {
  communityWritesAllowed, createCommunityClient, INITIAL_COMMUNITY_STATE,
  type CommunityClientState, type CommunityLock,
} from "@/lib/community-client";

const CommunityContext = createContext<CommunityClientState>(INITIAL_COMMUNITY_STATE);

/** One website-wide controller survives navigation; counters only consume state. */
export function CommunityProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(INITIAL_COMMUNITY_STATE);
  useEffect(() => {
    let lock: CommunityLock | undefined;
    try {
      if (navigator.locks?.request) {
        lock = async callback => await navigator.locks.request("openbookly-community-presence-v1", { ifAvailable: true }, async acquired => {
          if (!acquired) return false;
          await callback();
          return true;
        });
      }
    } catch { /* Browsers without usable locks keep the public read-only view. */ }
    const client = createCommunityClient({
      fetch: window.fetch.bind(window), visible: () => document.visibilityState === "visible", lock,
      eligible: () => process.env.NODE_ENV === "production"
        && process.env.NEXT_PUBLIC_VERCEL_ENV !== "preview" && process.env.NEXT_PUBLIC_VERCEL_ENV !== "development"
        && communityWritesAllowed(navigator, (window as Window & { doNotTrack?: string }).doNotTrack),
      onChange: setState,
    });
    const visibility = () => client.visibilityChanged();
    const activity = (event: Event) => { if (event.isTrusted) client.activity(); };
    document.addEventListener("visibilitychange", visibility);
    const events = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart", "focus"] as const;
    for (const event of events) window.addEventListener(event, activity, { passive: true });
    client.start();
    return () => {
      client.stop();
      document.removeEventListener("visibilitychange", visibility);
      for (const event of events) window.removeEventListener(event, activity);
    };
  }, []);
  return <CommunityContext.Provider value={state}>{children}</CommunityContext.Provider>;
}

export function CommunityPresence() {
  const state = useContext(CommunityContext);
  return <CommunityCounter {...state} />;
}
