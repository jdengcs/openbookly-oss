export const GOOGLE_MAP_AUTH_FAILURE = "openbookly:google-map-auth-failure";

type MapsWindow = Window & {
  google?: typeof google;
  __openbooklyMapsAuthHook?: boolean;
  gm_authFailure?: () => void;
};

let pending: Promise<typeof google.maps> | undefined;
let loadedKey: string | undefined;
let attempt = 0;

/** One SDK load per page. API keys are public, restricted browser credentials. */
export function loadGoogleMaps(apiKey: string): Promise<typeof google.maps> {
  if (typeof window === "undefined" || !apiKey) return Promise.reject(new Error("Google Maps is not configured."));
  const target = window as MapsWindow;
  if (loadedKey && loadedKey !== apiKey) return Promise.reject(new Error("Reload the page to reconnect the map."));
  if (pending) return pending;
  if (target.google?.maps?.Map) return Promise.resolve(target.google.maps);
  loadedKey = apiKey;
  pending = new Promise((resolve, reject) => {
    let settled = false;
    const script = document.createElement("script");
    const callbackName = `__openbooklyGoogleMapsReady${++attempt}`;
    const callbacks = target as unknown as Record<string, unknown>;
    const url = new URL("https://maps.googleapis.com/maps/api/js");
    url.search = new URLSearchParams({ key: apiKey, loading: "async", callback: callbackName, v: "quarterly", auth_referrer_policy: "origin" }).toString();
    script.src = url.href;
    script.async = true;
    script.dataset.openbooklyGoogleMaps = "true";
    const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
    if (nonce) script.nonce = nonce;
    const fail = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      script.remove();
      pending = undefined;
      loadedKey = undefined;
      // A late SDK response may still invoke its callback after a network timeout.
      callbacks[callbackName] = () => {};
      reject(new Error("The map couldn’t connect. Please try again."));
    };
    const timeout = window.setTimeout(fail, 20_000);
    callbacks[callbackName] = () => {
      if (settled) return;
      if (!target.google?.maps?.Map) { fail(); return; }
      settled = true;
      clearTimeout(timeout);
      resolve(target.google.maps);
    };
    if (!target.__openbooklyMapsAuthHook) {
      const previousAuthFailure = target.gm_authFailure;
      target.gm_authFailure = () => {
        window.dispatchEvent(new Event(GOOGLE_MAP_AUTH_FAILURE));
        previousAuthFailure?.();
      };
      target.__openbooklyMapsAuthHook = true;
    }
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return pending;
}
