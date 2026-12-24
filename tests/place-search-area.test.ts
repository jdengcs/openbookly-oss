import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("../lib/server/db", () => ({ databaseConfigured: () => false }));
vi.mock("../lib/server/businesses", () => ({ enrichPlaces: (places: unknown) => places }));
import { searchPlacesWithViewport } from "../lib/places";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const feature = (id: number, name: string, coordinates: number[], extra = {}) => ({ properties: { osm_type: "N", osm_id: id, name, ...extra }, geometry: { coordinates } });

describe("OSM fallback local discovery", () => {
  it("does not return a same-name town in Russia for a local boba search", async () => {
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "");
    const fetcher = vi.fn().mockResolvedValue(Response.json({ features: [feature(991, "Boba", [37, 55]), feature(992, "Tea", [-122.42, 37.77])] }));
    vi.stubGlobal("fetch", fetcher);
    const result = await searchPlacesWithViewport("boba", 37.77, -122.42);
    expect(result.places.map(place => place.name)).toEqual(["Tea"]);
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.get("q")).toBe("bubble tea");
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.has("bbox")).toBe(true);
  });
  it("preserves the provider city boundary and ignores faraway namesakes", async () => {
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ features: [feature(993, "San Francisco", [-122.42, 37.77], { osm_value: "city", extent: [-122.52, 37.83, -122.35, 37.7] }), feature(994, "San Francisco", [-58, -34], { osm_value: "town" })] })).mockResolvedValueOnce(Response.json({ features: [feature(995, "Local business", [-122.42, 37.77])] })));
    const result = await searchPlacesWithViewport("SF", 41, -73);
    expect(result.places).toHaveLength(0);
    expect(result.intent).toBe("area");
    expect(result.viewport?.bounds).toEqual({ north: 37.83, south: 37.7, east: -122.35, west: -122.52 });
  });
  it("uses ZIP geography without inventing an OSM business ID and ignores matching foreign postcodes", async () => {
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "");
    const postcode = (countrycode: string, coordinates: number[]) => ({ properties: { osm_value: "postcode", name: "94103", countrycode }, geometry: { coordinates } });
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ features: [postcode("LT", [21, 55]), postcode("US", [-122.411, 37.774])] })).mockResolvedValueOnce(Response.json({ features: [] }));
    vi.stubGlobal("fetch", fetcher);
    const result = await searchPlacesWithViewport("94103", 41, -73);
    expect(result.viewport?.center).toEqual({ latitude: 37.774, longitude: -122.411 });
    expect(result.places).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
