import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../lib/places", () => ({ searchPlacesWithViewport: vi.fn().mockResolvedValue({ places: [], source: "Test provider" }) }));
vi.mock("../lib/server/db", () => ({ databaseConfigured: () => false, consumeLimit: vi.fn() }));
import { searchPlacesWithViewport } from "../lib/places";
import { GET } from "../app/api/places/route";

beforeEach(() => vi.clearAllMocks());
describe("map search request geometry", () => {
  it("forwards complete viewport geometry and does not cache per-visitor responses", async () => {
    const response = await GET(new Request("https://openbookly.com/api/places?q=boba&lat=37.77&lng=-122.42&north=37.83&south=37.7&east=-122.35&west=-122.52"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(searchPlacesWithViewport).toHaveBeenCalledWith("boba", 37.77, -122.42, undefined, { north: 37.83, south: 37.7, east: -122.35, west: -122.52 });
  });
  it.each(["north=37", "north=37&south=40&east=0&west=1", "north=37&south=30&east=400&west=1", "north=Infinity&south=30&east=2&west=1"])("rejects malformed viewport without contacting any provider: %s", async query => {
    const response = await GET(new Request(`https://openbookly.com/api/places?q=boba&${query}`));
    expect(response.status).toBe(400);
    expect(searchPlacesWithViewport).not.toHaveBeenCalled();
  });
});
