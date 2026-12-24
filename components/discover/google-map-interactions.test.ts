import { afterEach, describe, expect, it, vi } from "vitest";
import type { Place } from "@/lib/types";
import { createPoiSelection, googleOverlayPlaces, handleNativePlaceClick, observeMapMovement } from "./google-map-interactions";

const place = (id: string, overrides: Partial<Place> = {}): Place => ({ id: `google:${id}`, name: id, address: "Test address", latitude: 40.7, longitude: -74, category: "Cafe", source: "google", ...overrides });
const response = (value: Place) => new Response(JSON.stringify({ place: value }), { headers: { "content-type": "application/json" } });
function deferred() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}
afterEach(() => vi.useRealTimers());

describe("native Google place selection", () => {
  it("suppresses Google's default information window and opens the native place ID", () => {
    const event = { placeId: "ChIJ_native-place", stop: vi.fn() };
    const selection = { select: vi.fn().mockResolvedValue(undefined), cancel: vi.fn() };
    handleNativePlaceClick(event, selection);
    expect(event.stop).toHaveBeenCalledOnce();
    expect(selection.select).toHaveBeenCalledExactlyOnceWith("ChIJ_native-place");
    expect(selection.cancel).not.toHaveBeenCalled();
  });

  it("cancels an in-flight place lookup when an ordinary map area is clicked", () => {
    const event = { stop: vi.fn() }; const selection = { select: vi.fn().mockResolvedValue(undefined), cancel: vi.fn() };
    handleNativePlaceClick(event, selection);
    expect(selection.cancel).toHaveBeenCalledOnce();
    expect(event.stop).not.toHaveBeenCalled(); expect(selection.select).not.toHaveBeenCalled();
  });

  it("coalesces only the current request, safely encodes its place ID, and retains no historical cache", async () => {
    const first = deferred();
    const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(first.promise).mockResolvedValueOnce(response(place("A")));
    const onPlace = vi.fn();
    const controller = createPoiSelection({ currentPlace: () => null, onPlace, onState: vi.fn(), fetcher });
    const opening = controller.select("A");
    expect(controller.select("A")).toBe(opening);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe("/api/places/google%3AA");
    expect(fetcher.mock.calls[0][1]?.cache).toBe("no-store");
    first.resolve(response(place("A")));
    await opening;
    await controller.select("A");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onPlace).toHaveBeenCalledTimes(2);
    controller.dispose();
  });

  it("ignores an older response even when cancellation does not stop the network", async () => {
    const a = deferred(); const b = deferred();
    const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    const onPlace = vi.fn(); const onState = vi.fn();
    const controller = createPoiSelection({ currentPlace: () => null, onPlace, onState, fetcher });
    const openingA = controller.select("A");
    const openingB = controller.select("B");
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    b.resolve(response(place("B"))); await openingB;
    a.resolve(response(place("A"))); await openingA;
    expect(onPlace.mock.calls).toEqual([[place("B")]]);
    expect(onState).toHaveBeenLastCalledWith({ loading: false, error: "" });
    controller.dispose();
  });

  it("can reuse only the currently displayed place and cancels pending native selection", async () => {
    const old = deferred(); const fetcher = vi.fn<typeof fetch>().mockReturnValue(old.promise);
    const displayed = place("Current"); const onPlace = vi.fn();
    const controller = createPoiSelection({ currentPlace: () => displayed, onPlace, onState: vi.fn(), fetcher });
    const opening = controller.select("Old");
    await controller.select("Current");
    old.resolve(response(place("Old"))); await opening;
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(onPlace.mock.calls).toEqual([[displayed]]);
    controller.dispose();
  });

  it("surfaces lookup failures and permits an explicit retry", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({ error: "Please try again soon." }), { status: 503 })).mockResolvedValueOnce(response(place("A")));
    const onState = vi.fn(); const onPlace = vi.fn();
    const controller = createPoiSelection({ currentPlace: () => null, onPlace, onState, fetcher });
    await controller.select("A");
    expect(onState).toHaveBeenLastCalledWith({ loading: false, error: "Please try again soon." });
    expect(onPlace).not.toHaveBeenCalled();
    await controller.select("A");
    expect(onPlace).toHaveBeenCalledWith(place("A"));
    controller.dispose();
  });

  it("rejects malformed native identifiers and mismatched responses", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response(place("Different")));
    const onPlace = vi.fn(); const onState = vi.fn();
    const controller = createPoiSelection({ currentPlace: () => null, onPlace, onState, fetcher });
    await controller.select("https://example.com");
    await controller.select("a".repeat(256));
    expect(fetcher).not.toHaveBeenCalled();
    await controller.select("A");
    expect(onPlace).not.toHaveBeenCalled();
    expect(onState.mock.lastCall?.[0].error).toContain("details are unavailable");
    controller.dispose();
  });

  it("cancels cleanly when details close or the map unmounts", async () => {
    const first = deferred(); const second = deferred();
    const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const onPlace = vi.fn(); const onState = vi.fn();
    const controller = createPoiSelection({ currentPlace: () => null, onPlace, onState, fetcher });
    const opening = controller.select("A"); controller.cancel();
    first.resolve(response(place("A"))); await opening;
    expect(onPlace).not.toHaveBeenCalled();
    const later = controller.select("B"); controller.dispose(); onState.mockClear();
    second.resolve(response(place("B"))); await later;
    expect(onState).not.toHaveBeenCalled(); expect(onPlace).not.toHaveBeenCalled();
  });

  it("explains timed out requests instead of leaving the loading indicator", async () => {
    vi.useFakeTimers();
    const fetcher: typeof fetch = (_url, options) => new Promise((_resolve, reject) => options?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
    const onState = vi.fn();
    const controller = createPoiSelection({ currentPlace: () => null, onPlace: vi.fn(), onState, fetcher });
    const opening = controller.select("A");
    await vi.advanceTimersByTimeAsync(15_000); await opening;
    expect(onState.mock.lastCall?.[0]).toEqual({ loading: false, error: "This place is taking a moment. Click it again to retry." });
    controller.dispose();
  });
});

describe("map gestures and overlays", () => {
  function movementFixture() {
    const events = new Map<string, () => void>(); const element = new EventTarget(); const onMove = vi.fn();
    const bounds = { north: 41, south: 40, east: -73, west: -75 };
    const observer = observeMapMovement({
      addListener: (name, callback) => { events.set(name, callback); return { remove: () => { events.delete(name); } }; },
      getCenter: () => ({ lat: () => 40.5, lng: () => -74 }), getBounds: () => ({ toJSON: () => bounds }),
    }, element as HTMLElement, onMove);
    return { events, element, onMove, bounds, observer };
  }

  it("reports drag/zoom bounds once as a user move, while programmed fits stay quiet", () => {
    const { events, onMove, bounds, observer } = movementFixture();
    events.get("idle")!();
    expect(onMove).toHaveBeenLastCalledWith({ latitude: 40.5, longitude: -74 }, false, bounds);
    events.get("dragstart")!(); events.get("idle")!();
    expect(onMove).toHaveBeenLastCalledWith(expect.anything(), true, bounds);
    events.get("idle")!(); expect(onMove).toHaveBeenLastCalledWith(expect.anything(), false, bounds);
    events.get("dragstart")!(); observer.programmaticMove(); events.get("idle")!();
    expect(onMove).toHaveBeenLastCalledWith(expect.anything(), false, bounds);
    observer.dispose(); expect(events.size).toBe(0);
  });

  it.each(["wheel", "touchstart", "keydown"])("recognizes %s navigation and removes DOM listeners on disposal", type => {
    const { events, element, onMove, observer } = movementFixture();
    const event = new Event(type); if (type === "keydown") Object.defineProperty(event, "key", { value: "ArrowRight" });
    element.dispatchEvent(event); events.get("idle")!();
    expect(onMove).toHaveBeenLastCalledWith(expect.anything(), true, expect.anything());
    observer.dispose(); onMove.mockClear(); element.dispatchEvent(new Event("wheel"));
    expect(onMove).not.toHaveBeenCalled();
  });

  it("keeps source order, excludes OSM overlays on Google, and adds a selected native place only once", () => {
    const a = place("A"); const b = place("B"); const selected = place("A", { premium: true, claimed: true });
    expect(googleOverlayPlaces([a, place("OSM", { source: "openstreetmap" }), b, place("Missing", { latitude: NaN })], selected)).toEqual([selected, b]);
    expect(googleOverlayPlaces([a], place("Owner", { source: "openbookly", premium: true, claimed: true }))).toHaveLength(2);
  });

  it("keeps a premium star when native Google search returns the same business without entitlement fields", () => {
    const premium = place("A", { source: "openbookly", businessId: "owned-business", claimed: true, premium: true });
    const googleResult = place("A", { name: "Native Google result" });
    expect(googleOverlayPlaces([premium, googleResult])).toEqual([
      { ...googleResult, businessId: "owned-business", claimed: true, premium: true },
    ]);
    expect(googleOverlayPlaces([premium], googleResult)[0]).toMatchObject({ businessId: "owned-business", claimed: true, premium: true });
  });

  it("accepts explicit entitlement removal and never restores it from a stale selected business", () => {
    const previousPremium = place("A", { businessId: "owned-business", claimed: true, premium: true });
    const current = place("A", { claimed: false, premium: false });
    const merged = googleOverlayPlaces([previousPremium, current], previousPremium);
    expect(merged[0]).toMatchObject({ claimed: false, premium: false });
    expect(merged[0].businessId).toBeUndefined();
  });

  it("retains current premium entitlement when an older selected place was free", () => {
    const currentPremium = place("A", { source: "openbookly", businessId: "owned-business", claimed: true, premium: true });
    const oldSelection = place("A", { claimed: false, premium: false, latitude: 40.75 });
    expect(googleOverlayPlaces([currentPremium, place("A")], oldSelection)).toEqual([
      { ...oldSelection, businessId: "owned-business", claimed: true, premium: true },
    ]);
  });
});
