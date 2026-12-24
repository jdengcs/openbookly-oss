import { describe, expect, it } from "vitest";
import { authPageHref, businessAuthReturnTo, safeAuthReturnTo } from "./navigation";

describe("account return navigation", () => {
  it("preserves canonical Google claim handoffs and rejects URL-like identifiers", () => {
    expect(businessAuthReturnTo("google:ChIJ_example-1")).toBe("/dashboard?claim=google%3AChIJ_example-1");
    expect(businessAuthReturnTo("google:bad/path")).toBe("/dashboard");
    expect(businessAuthReturnTo(`google:${"a".repeat(256)}`)).toBe("/dashboard");
  });
  it("preserves the map selection and business claim across account forms", () => {
    const claim = "/dashboard?claim=osm%3AN%3A123";
    expect(safeAuthReturnTo(claim)).toBe(claim);
    expect(authPageHref("sign-in", "/?place=osm%3Anode%3A123")).toBe("/handler/sign-in?returnTo=%2F%3Fplace%3Dosm%253Anode%253A123");
  });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/%2fexample.com", "/%5cexample.com", "/%252fexample.com", "/%250aexample.com", "/\nevil.example", "/handler/sign-in", "/api/auth/sign-out", "/%68andler/sign-in", "/%zz"])("rejects external destinations and account redirect loops: %s", value => {
    expect(safeAuthReturnTo(value)).toBe("/dashboard");
  });

  it("defaults business accounts to the dashboard", () => {
    expect(safeAuthReturnTo(undefined)).toBe("/dashboard");
    expect(safeAuthReturnTo("")).toBe("/dashboard");
  });

  it.each(["osm:N:123", "osm:W:234", "osm:R:345"])("keeps canonical claim %s in the email return URL without browser storage", claimId => {
    const signUp = new URL(authPageHref("sign-up", businessAuthReturnTo(claimId)), "https://openbookly.com");
    const signIn = new URL(authPageHref("sign-in", signUp.searchParams.get("returnTo")!), signUp.origin);
    const callbackTarget = new URL(safeAuthReturnTo(signIn.searchParams.get("returnTo")), signIn.origin);
    expect(callbackTarget.pathname).toBe("/dashboard");
    expect(callbackTarget.searchParams.get("claim")).toBe(claimId);
  });

  it.each(["https://evil.example", "//evil.example", "osm:N:123&returnTo=//evil.example", "osm:node:123", "osm:N:12345678901234567", ""]) ("drops a malformed claim from auth handoff: %s", claim => {
    expect(businessAuthReturnTo(claim)).toBe("/dashboard");
  });
});
