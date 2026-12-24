import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackAction, type ActionEvent } from "./analytics";

beforeEach(() => { vi.stubEnv("NODE_ENV", "production"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("aggregate action privacy boundary", () => {
  it("does not count local development or unit-test activity", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", {});
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    trackAction("page_view_map");
    expect(request).not.toHaveBeenCalled();
  });
  it("sends only an allowlisted event, without cookies or a referrer", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", {});
    const request = vi.fn(async () => new Response());
    vi.stubGlobal("fetch", request);
    trackAction("chat_start");
    expect(request).toHaveBeenCalledOnce();
    const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/analytics/events");
    expect(JSON.parse(String(init.body))).toEqual({ event: "chat_start" });
    expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", keepalive: true });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  it("rejects arbitrary runtime event names and respects privacy preferences", () => {
    vi.stubGlobal("window", {});
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    vi.stubGlobal("navigator", {});
    trackAction("search_private_customer_question" as ActionEvent);
    vi.stubGlobal("navigator", { doNotTrack: "1" });
    trackAction("search_submit");
    vi.stubGlobal("navigator", { globalPrivacyControl: true });
    trackAction("chat_start");
    expect(request).not.toHaveBeenCalled();
  });
  it("ignores network failures without retrying or throwing", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", {});
    const request = vi.fn(async () => { throw new Error("Offline"); });
    vi.stubGlobal("fetch", request);
    expect(() => trackAction("business_card_open")).not.toThrow();
    await Promise.resolve();
    expect(request).toHaveBeenCalledOnce();
  });
});
