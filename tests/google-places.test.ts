import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../lib/server/db", () => ({ databaseConfigured: vi.fn(() => true), consumeLimit: vi.fn() }));
vi.mock("../lib/server/google-locations", () => ({ cacheGoogleLocation: vi.fn() }));
import { geocodedArea, googlePlace } from "../lib/google-place-data";
import { isPlaceId, parseSearch, validBounds } from "../lib/place-data";
import { resolveGooglePlace, searchGooglePlaces } from "../lib/google-places";
import { consumeLimit, databaseConfigured } from "../lib/server/db";

const bounds = { north: 37.83, south: 37.7, west: -122.52, east: -122.35 };
const rawPlace = { id: "ChIJ_test", displayName: { text: "Example Tea" }, formattedAddress: "1 Example St", location: { latitude: 37.77, longitude: -122.42 }, primaryType: "cafe" };
const geocode = { status: "OK", results: [{ types: ["locality", "political"], formatted_address: "San Francisco, CA, USA", geometry: { location: { lat: 37.77, lng: -122.42 }, viewport: { southwest: { lat: 37.7, lng: -122.52 }, northeast: { lat: 37.83, lng: -122.35 } } } }] };
beforeEach(() => { vi.clearAllMocks(); vi.mocked(databaseConfigured).mockReturnValue(true); vi.mocked(consumeLimit).mockResolvedValue(undefined); vi.stubEnv("NEXT_PUBLIC_GOOGLE_MAPS_ENABLED", "true"); vi.stubEnv("GOOGLE_MAPS_API_KEY", "test-private-key"); vi.stubEnv("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY", "test-browser-key"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("Google provider boundary", () => {
  it("keeps boba local, uses an explicit categorical restriction, and requests no reviews or enterprise contact fields", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ places: [rawPlace] }));
    vi.stubGlobal("fetch", fetcher);
    const result = await searchGooglePlaces("boba", 37.77, -122.42, undefined, bounds);
    expect(result.places[0].id).toBe("google:ChIJ_test");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const init = fetcher.mock.calls[0][1];
    expect(JSON.parse(init.body)).toMatchObject({ textQuery: "bubble tea", locationRestriction: { rectangle: { low: { latitude: 37.7, longitude: -122.52 } } } });
    expect(init.cache).toBe("no-store");
    expect(init.headers["X-Goog-FieldMask"]).not.toMatch(/reviews|websiteUri|Phone|rating/);
  });
  it("uses the city viewport instead of spreading a city across multiple similarly named results", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(geocode)).mockResolvedValueOnce(Response.json({ places: [rawPlace] }));
    vi.stubGlobal("fetch", fetcher);
    const result = await searchGooglePlaces("SF", 41, -73);
    expect(result.viewport).toMatchObject({ center: { latitude: 37.77, longitude: -122.42 }, bounds });
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.get("address")).toBe("San Francisco, CA, USA");
    expect(result.intent).toBe("area");
    expect(result.places).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("geocodes ZIP codes using country and postal code components, including ZIP+4", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(geocode)).mockResolvedValueOnce(Response.json({ places: [] }));
    vi.stubGlobal("fetch", fetcher);
    await searchGooglePlaces("94103-1234", 41, -73);
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.get("components")).toBe("postal_code:94103|country:US");
  });
  it("does not reinterpret a partial geocoder match as the requested city", async () => {
    expect(geocodedArea({ ...geocode.results[0], partial_match: true })).toBeNull();
    expect(geocodedArea({ ...geocode.results[0], types: ["establishment"] })).toBeNull();
  });
  it("starts an overbroad postal viewport near its own center rather than a distant delivery location", () => {
    const area = geocodedArea({ types: ["postal_code"], geometry: { location: { lat: 40.753, lng: -73.999 }, viewport: { southwest: { lat: 40.743, lng: -74.008 }, northeast: { lat: 40.828, lng: -73.932 } } } });
    expect(area?.center).toEqual({ latitude: 40.753, longitude: -73.999 });
    expect(area?.bounds?.north).toBeCloseTo(40.773);
    expect(area?.bounds?.south).toBe(40.743);
    expect(area?.zoom).toBe(14);
  });
  it("never copies arbitrary provider fields, unsafe links, or mismatched detail IDs", async () => {
    const place = googlePlace({ ...rawPlace, owner_email: "private@example.com", premium: true, websiteUri: "javascript:alert(1)", attributions: [{ provider: "Data source", providerUri: "https://example.com" }] });
    expect(place).not.toHaveProperty("owner_email");
    expect(place).not.toHaveProperty("premium");
    expect(place?.website).toBeUndefined();
    expect(place?.attributions).toEqual([{ name: "Data source", uri: "https://example.com/" }]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(rawPlace)));
    expect(await resolveGooglePlace("google:another_id")).toBeNull();
  });
  it("keeps provider failures actionable without leaking raw response or key", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("test-private-key + internal billing details", { status: 403 })));
    await expect(searchGooglePlaces("boba", 37, -122)).rejects.toThrow("Map search is not ready yet");
  });
  it("validates provider IDs, viewport pairs and geographic boba intent", () => {
    expect(isPlaceId("google:ChIJ_12-abc")).toBe(true);
    expect(isPlaceId("google:../places/other")).toBe(false);
    expect(isPlaceId(`google:${"x".repeat(256)}`)).toBe(false);
    expect(validBounds({ ...bounds, south: 45 })).toBeUndefined();
    expect(validBounds({ ...bounds, west: 179, east: -179 })).toBeDefined();
    expect(parseSearch("boba in San Francisco")).toEqual({ query: "bubble tea", category: "coffee", location: "San Francisco" });
  });
  it("reserves every provider call against a durable shared cap before any fetch and clamps unsafe configuration", async () => {
    vi.stubEnv("GOOGLE_MAPS_DAILY_REQUESTS", "999999");
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(geocode)).mockResolvedValueOnce(Response.json({ places: [] }));
    vi.stubGlobal("fetch", fetcher);
    await searchGooglePlaces("coffee in SF", 41, -73);
    expect(consumeLimit).toHaveBeenCalledTimes(2);
    expect(consumeLimit).toHaveBeenCalledWith(expect.stringMatching(/^provider:google:requests:\d{4}-\d{2}-\d{2}$/), 150, 86400);
    expect(vi.mocked(consumeLimit).mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]);
  });
  it("makes zero Google requests when the durable cap is unavailable or exhausted", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    vi.mocked(databaseConfigured).mockReturnValue(false);
    await expect(searchGooglePlaces("boba", 37, -122)).rejects.toThrow("Secure map request limits");
    expect(fetcher).not.toHaveBeenCalled();
    vi.mocked(databaseConfigured).mockReturnValue(true);
    vi.mocked(consumeLimit).mockRejectedValue(new Error("Daily allowance reached"));
    await expect(searchGooglePlaces("boba", 37, -122)).rejects.toThrow("Daily allowance reached");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("keeps billing behind explicit activation even when API keys already exist", async () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_MAPS_ENABLED", "false");
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(searchGooglePlaces("boba", 37, -122)).rejects.toThrow("Google Maps is not ready yet");
    expect(fetcher).not.toHaveBeenCalled();
    expect(consumeLimit).not.toHaveBeenCalled();
  });
});
