import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackBusinessAction, type BusinessAction } from "./business-interactions";

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("business activity privacy", () => {
  it("associates the action only with a canonical place, without consumer identity", () => {
    const request = vi.fn(async () => new Response());
    vi.stubGlobal("fetch", request);
    trackBusinessAction("google:place_123", "business_card_open");
    const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/interactions");
    expect(JSON.parse(String(init.body))).toEqual({ placeId: "google:place_123", event: "business_card_open" });
    expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", keepalive: true });
  });
  it("excludes local activity, arbitrary payloads and privacy opt-outs", () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    trackBusinessAction("customer@example.com", "business_card_open");
    trackBusinessAction("google:place", "private_question" as BusinessAction);
    vi.stubGlobal("navigator", { doNotTrack: "1" });
    trackBusinessAction("google:place", "chat_open");
    vi.stubGlobal("navigator", { globalPrivacyControl: true });
    trackBusinessAction("google:place", "chat_open");
    vi.stubGlobal("navigator", {});
    vi.stubEnv("NODE_ENV", "development");
    trackBusinessAction("google:place", "chat_open");
    expect(request).not.toHaveBeenCalled();
  });
  it("never interrupts or retries the consumer action when storage is unavailable", async () => {
    const request = vi.fn(async () => { throw new Error("Offline"); });
    vi.stubGlobal("fetch", request);
    expect(() => trackBusinessAction("osm:N:123", "directions_click")).not.toThrow();
    await Promise.resolve();
    expect(request).toHaveBeenCalledOnce();
  });
});
