import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ upsert: vi.fn(), select: vi.fn(), in: vi.fn(), gt: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../lib/server/db", () => ({ getDb: () => ({ from: () => mocks }) }));
import { cacheGoogleLocation, getGoogleLocations } from "../../lib/server/google-locations";
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-13T08:00:00Z"));
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.select.mockReturnValue(mocks); mocks.in.mockReturnValue(mocks);
  mocks.gt.mockResolvedValue({ data: [{ place_id: "google:one", latitude: 40, longitude: -74 }], error: null });
});
afterEach(() => vi.useRealTimers());

it("stores only ID and fresh coordinates with a 28-day deadline", async () => {
  await cacheGoogleLocation("google:one", 40, -74);
  expect(mocks.upsert).toHaveBeenCalledWith({ place_id: "google:one", latitude: 40, longitude: -74, expires_at: "2026-10-11T07:59:00.000Z" }, { onConflict: "place_id" });
});
it("rejects malformed IDs and non-finite or out-of-range coordinates", async () => {
  for (const args of [["osm:N:1", 40, -74], ["google:one", Infinity, -74], ["google:one", 40, NaN], ["google:one", 91, 0]] as const) {
    await expect(cacheGoogleLocation(args[0], args[1], args[2])).rejects.toThrow("Invalid Google location");
  }
  expect(mocks.upsert).not.toHaveBeenCalled();
});
it("excludes expired locations at read time and bounds/deduplicates IDs", async () => {
  expect(await getGoogleLocations(["google:one", "google:one", "invalid"])).toEqual([{ placeId: "google:one", latitude: 40, longitude: -74 }]);
  expect(mocks.select).toHaveBeenCalledWith("place_id,latitude,longitude");
  expect(mocks.in).toHaveBeenCalledWith("place_id", ["google:one"]);
  expect(mocks.gt).toHaveBeenCalledWith("expires_at", "2026-09-13T08:00:00.000Z");
});
