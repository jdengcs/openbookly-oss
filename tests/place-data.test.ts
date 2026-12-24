import { describe, expect, it } from "vitest";
import { cachedPlace, parseSearch, photonPlace, safePublicUrl } from "../lib/place-data";

describe("public place input boundary", () => {
  it("projects only public fields from persisted JSON and rejects a mismatched business", () => {
    const cached = { id:"osm:N:12",name:"Place",address:"A street",category:"cafe",latitude:40,longitude:-73,owner_email:"private@example.com",premium:true,website:"javascript:alert(1)" };
    expect(cachedPlace(cached,"osm:N:13")).toBeNull();
    const place = cachedPlace(cached,"osm:N:12");
    expect(place).not.toHaveProperty("owner_email");
    expect(place).not.toHaveProperty("premium");
    expect(place?.website).toBeUndefined();
  });
  it("does not turn provider text or a malicious website into executable markup", () => {
    const place = photonPlace({ properties: { name: '<script>alert(1)</script>', osm_id: 12, osm_type: "N", extra: { website: "javascript:alert(1)" } }, geometry: { coordinates: [-73,40] } });
    expect(place?.name).toBe('<script>alert(1)</script>');
    expect(place?.website).toBeUndefined();
    expect(place?.id).toBe("osm:N:12");
  });
  it("rejects invalid coordinates and provider identifiers", () => {
    for (const coordinates of [[181,0],[0,91],[NaN,0],["12",2]]) expect(photonPlace({ properties: { osm_type: "N", osm_id: 1 }, geometry: { coordinates } })).toBeNull();
    expect(photonPlace({ properties: { osm_type:"N", osm_id:"1);DROP TABLE businesses" }, geometry:{ coordinates:[0,0] } })).toBeNull();
  });
  it("keeps broad address search while recognizing category-with-city queries", () => {
    expect(parseSearch("coffee in Paris")).toEqual({query:"",category:"coffee",location:"Paris"});
    expect(parseSearch("hotels near me")).toEqual({query:"",category:"stays",location:undefined});
    expect(parseSearch("1600 Pennsylvania Avenue")).toEqual({query:"1600 Pennsylvania Avenue",category:undefined});
    expect(parseSearch("", "restaurants")).toEqual({query:"",category:"restaurants"});
  });
  it("allows normal public websites while rejecting credential-bearing links", () => {
    expect(safePublicUrl("https://example.com/menu")).toBe("https://example.com/menu");
    expect(safePublicUrl("https://name:password@example.com")).toBeUndefined();
    expect(safePublicUrl("data:text/html,hello")).toBeUndefined();
  });
});
