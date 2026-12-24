import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("../lib/server/db", () => ({ databaseConfigured: () => false }));
vi.mock("../lib/server/businesses", () => ({ enrichPlaces: (places: unknown) => places }));
import { resolvePlace, searchPlaces } from "../lib/places";

const feature = (id: number) => ({ properties: { osm_type: "N", osm_id: id, name: "Example Cafe", street: "Main Street", city: "Example Town" }, geometry: { coordinates: [1, 1] } });
afterEach(() => vi.unstubAllGlobals());

describe("supplemental business contacts", () => {
  it("adds canonical contact tags without discarding the fuller search address", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ features: [feature(991)] }))
      .mockResolvedValueOnce(Response.json({ elements: [{ lat: 1, lon: 1, tags: { name: "Example Cafe", website: "https://example.com", "contact:phone": "+1 555 0100" } }] }));
    vi.stubGlobal("fetch", fetcher);
    const [search] = await searchPlaces("Example Cafe", 1, 1);
    expect(search.website).toBeUndefined();
    const detail = await resolvePlace(search.id, true);
    expect(detail).toMatchObject({ id: search.id, address: search.address, website: "https://example.com/", phone: "+1 555 0100" });
    expect(String(fetcher.mock.calls[1][1].body)).toContain("node%28991%29");
  });

  it("preserves a usable search result when the contact provider fails", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ features: [feature(992)] }))
      .mockRejectedValueOnce(new Error("provider timeout"));
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [search] = await searchPlaces("Example Cafe", 1, 1);
    expect(await resolvePlace(search.id, true)).toEqual(search);
  });
});
