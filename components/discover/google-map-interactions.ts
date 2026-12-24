import type { MapBounds, Place } from "@/lib/types";

type Point = { latitude: number; longitude: number };
type Listener = { remove: () => void };
type MovementMap = {
  addListener: (event: string, callback: () => void) => Listener;
  getCenter: () => { lat: () => number; lng: () => number } | undefined;
  getBounds: () => { toJSON: () => MapBounds } | undefined;
};

/** Google MVC events do not say whether a change came from code or a gesture. */
export function observeMapMovement(map: MovementMap, element: HTMLElement, onMove: (point: Point, userInitiated: boolean, bounds?: MapBounds) => void) {
  let userInitiated = false;
  const interaction = (event: Event) => {
    const target = event.target as HTMLElement | null;
    const control = typeof target?.closest === "function" && target.closest("button,[role=button]");
    const navigationKey = event.type === "keydown" && "key" in event && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-", "="].includes(String(event.key));
    if (event.type === "wheel" || event.type === "touchstart" || control || navigationKey) userInitiated = true;
  };
  const events = ["wheel", "click", "keydown", "touchstart"];
  for (const event of events) element.addEventListener(event, interaction, { capture: true, passive: true });
  const listeners = [
    map.addListener("dragstart", () => { userInitiated = true; }),
    map.addListener("idle", () => {
      const point = map.getCenter();
      const manual = userInitiated;
      userInitiated = false;
      if (point) onMove({ latitude: point.lat(), longitude: point.lng() }, manual, map.getBounds()?.toJSON());
    }),
  ];
  return {
    programmaticMove() { userInitiated = false; },
    dispose() {
      listeners.forEach(listener => listener.remove());
      for (const event of events) element.removeEventListener(event, interaction, true);
    },
  };
}

export type PoiSelectionState = { loading: boolean; error: string };

export function handleNativePlaceClick(event: { placeId?: string | null; stop: () => void }, selection: { select: (id: string) => Promise<void>; cancel: () => void }) {
  if (event.placeId) {
    event.stop();
    void selection.select(event.placeId);
  } else selection.cancel();
}

/** No place-detail cache: only coalesce the current request or reuse the place
 * already displayed. Native POI details never enter browser persistence. */
export function createPoiSelection({ currentPlace, onPlace, onState, fetcher = fetch }: {
  currentPlace: () => Place | null | undefined;
  onPlace: (place: Place) => void;
  onState: (state: PoiSelectionState) => void;
  fetcher?: typeof fetch;
}) {
  let generation = 0;
  let active = true;
  let pending: { id: string; controller: AbortController; operation: Promise<void> } | null = null;
  const state = (value: PoiSelectionState) => { if (active) onState(value); };
  const cancel = () => {
    generation++;
    pending?.controller.abort();
    pending = null;
    state({ loading: false, error: "" });
  };

  const select = (placeId: string): Promise<void> => {
    if (!active || !/^[A-Za-z0-9_-]{1,255}$/.test(placeId)) return Promise.resolve();
    const id = `google:${placeId}`;
    if (pending?.id === id) return pending.operation;
    cancel();
    const displayed = currentPlace();
    if (displayed?.id === id) { onPlace(displayed); return Promise.resolve(); }
    const version = generation;
    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    state({ loading: true, error: "" });
    const operation = (async () => {
      try {
        const response = await fetcher(`/api/places/${encodeURIComponent(id)}`, { signal: controller.signal, cache: "no-store" });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "We couldn’t open this place. Please try again.");
        const place = body?.place as Place | undefined;
        if (!place || place.id !== id || typeof place.name !== "string" || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error("This place’s details are unavailable. Please try another place.");
        if (active && generation === version) { pending = null; state({ loading: false, error: "" }); onPlace(place); }
      } catch (error) {
        if (active && generation === version) {
          pending = null;
          state({ loading: false, error: timedOut ? "This place is taking a moment. Click it again to retry." : error instanceof Error ? error.message : "We couldn’t open this place. Please try again." });
        }
      } finally { clearTimeout(timeout); }
    })();
    pending = { id, controller, operation };
    return operation;
  };
  return { select, cancel, dispose() { active = false; cancel(); } };
}

export function googleOverlayPlaces(places: Place[], selected?: Place | null): Place[] {
  const unique = new Map<string, Place>();
  const hasEntitlement = (place: Place | undefined) => typeof place?.claimed === "boolean" && typeof place.premium === "boolean";
  const add = (place: Place, selection = false) => {
    if (place.source !== "google" && place.source !== "openbookly") return;
    if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) return;
    const previous = unique.get(place.id);
    // Native SDK results have no entitlement fields. Keep current server state
    // through those updates and an older selection, including explicit removal.
    unique.set(place.id, previous && hasEntitlement(previous) && (selection || !hasEntitlement(place))
      ? { ...place, businessId: previous.businessId, claimed: previous.claimed, premium: previous.premium }
      : place);
  };
  places.forEach(place => add(place));
  if (selected) add(selected, true);
  return [...unique.values()];
}
