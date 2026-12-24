import { describe, expect, it } from "vitest";
import { sanitizeTrafficEvent } from "./traffic-privacy";

describe("traffic privacy", () => {
  it("strips query and fragment data from allowed public pages", () => {
    expect(sanitizeTrafficEvent({ type: "pageview", url: "https://openbookly.com/dashboard?claim=osm%3AN%3A123#private" }))
      .toEqual({ type: "pageview", url: "https://openbookly.com/dashboard" });
  });
  it.each(["/api/auth/callback?code=private", "/handler/sign-in?email=private", "/platform", "/unknown"])("excludes %s", path => {
    expect(sanitizeTrafficEvent({ type: "pageview", url: `https://openbookly.com${path}` })).toBeNull();
  });
  it.each(["/how-it-works", "/for-businesses", "/faq"])("measures public information page %s without query data", path => {
    expect(sanitizeTrafficEvent({ type: "pageview", url: `https://openbookly.com${path}?email=private#contact` }))
      .toEqual({ type: "pageview", url: `https://openbookly.com${path}` });
  });
});
