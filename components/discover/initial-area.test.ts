import { describe, expect, it } from "vitest";
import { resolveInitialArea } from "./initial-area";

const cityHeaders = (city = "San%20Francisco", latitude = "37.7749", longitude = "-122.4194") => new Headers({
  "x-vercel-ip-city": city, "x-vercel-ip-latitude": latitude, "x-vercel-ip-longitude": longitude,
});

describe("request-specific approximate starting area", () => {
  it("decodes international city names and rounds to city-scale coordinates", () => {
    expect(resolveInitialArea(cityHeaders("S%C3%A3o%20Paulo", "-23.55052", "-46.633308"), true)).toEqual({ city: "São Paulo", latitude: -23.55, longitude: -46.63, source: "approximate" });
  });
  it("ignores untrusted local headers and never reads raw IP headers", () => {
    expect(resolveInitialArea(cityHeaders(), false).source).toBe("fallback");
    const read: string[] = [];
    resolveInitialArea({ get(name) { read.push(name); return cityHeaders().get(name); } }, true);
    expect(read).toEqual(["x-vercel-ip-city", "x-vercel-ip-latitude", "x-vercel-ip-longitude"]);
  });
  it("falls back for absent, malformed, and out-of-range hints", () => {
    for (const headers of [new Headers(), cityHeaders("%invalid"), cityHeaders("", "37", "-122"), cityHeaders("Paris", "NaN", "2"), cityHeaders("Paris", "91", "2"), cityHeaders("Paris", "48", "181"), cityHeaders("Paris", "", "2")]) {
      expect(resolveInitialArea(headers, true)).toEqual({ city: "New York", latitude: 40.73, longitude: -74, source: "fallback" });
    }
  });
  it("isolates successive visitors and does not reuse mutable fallback state", () => {
    const first = resolveInitialArea(cityHeaders(), true);
    const second = resolveInitialArea(cityHeaders("Paris", "48.8566", "2.3522"), true);
    const fallback = resolveInitialArea(new Headers(), true);
    fallback.city = "Changed locally";
    expect(first.city).toBe("San Francisco");
    expect(second).toEqual({ city: "Paris", latitude: 48.86, longitude: 2.35, source: "approximate" });
    expect(resolveInitialArea(new Headers(), true).city).toBe("New York");
  });
});
