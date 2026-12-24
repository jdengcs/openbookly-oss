import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("shared Google Maps SDK loader", () => {
  type Script = { src: string; async: boolean; dataset: Record<string, string>; nonce?: string; onerror?: () => void; remove: ReturnType<typeof vi.fn> };
  let scripts: Script[];
  let browser: EventTarget & Record<string, unknown>;
  beforeEach(() => {
    vi.resetModules(); vi.useFakeTimers(); scripts = [];
    browser = Object.assign(new EventTarget(), { setTimeout, clearTimeout }) as unknown as EventTarget & Record<string, unknown>;
    vi.stubGlobal("window", browser);
    vi.stubGlobal("document", {
      createElement: () => ({ src: "", async: false, dataset: {}, remove: vi.fn() }),
      querySelector: () => ({ nonce: "page-nonce" }), head: { appendChild: (script: Script) => { scripts.push(script); } },
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const complete = (index: number) => {
    const maps = { Map: class {} }; browser.google = { maps };
    const callback = new URL(scripts[index].src).searchParams.get("callback")!;
    (browser[callback] as () => void)(); return maps;
  };

  it("loads once for the map and place card, preserving the page nonce", async () => {
    const { loadGoogleMaps } = await import("./google-maps-loader");
    const map = loadGoogleMaps("public-restricted-test-key"); const card = loadGoogleMaps("public-restricted-test-key");
    expect(map).toBe(card); expect(scripts).toHaveLength(1);
    expect(scripts[0].nonce).toBe("page-nonce"); expect(scripts[0].async).toBe(true);
    const url = new URL(scripts[0].src); expect(url.origin).toBe("https://maps.googleapis.com");
    expect(url.searchParams.get("loading")).toBe("async");
    expect(await (complete(0), map)).toBe((browser.google as { maps: unknown }).maps);
    expect(loadGoogleMaps("public-restricted-test-key")).toBe(map);
  });

  it("fails without configuration without inserting a remote script", async () => {
    const { loadGoogleMaps } = await import("./google-maps-loader");
    await expect(loadGoogleMaps("")).rejects.toThrow("not configured"); expect(scripts).toHaveLength(0);
  });

  it("allows a network retry and isolates the old script callback", async () => {
    const { loadGoogleMaps } = await import("./google-maps-loader");
    const first = loadGoogleMaps("key"); const rejection = expect(first).rejects.toThrow("couldn’t connect");
    await vi.advanceTimersByTimeAsync(20_000); await rejection;
    const retry = loadGoogleMaps("key");
    expect(scripts).toHaveLength(2); expect(scripts[0].remove).toHaveBeenCalledOnce();
    expect(new URL(scripts[0].src).searchParams.get("callback")).not.toBe(new URL(scripts[1].src).searchParams.get("callback"));
    let resolved = false; void retry.then(() => { resolved = true; });
    complete(0); await Promise.resolve(); expect(resolved).toBe(false);
    complete(1); await retry; expect(resolved).toBe(true);
  });

  it("signals an authentication failure only once even after a failed network attempt", async () => {
    const { loadGoogleMaps, GOOGLE_MAP_AUTH_FAILURE } = await import("./google-maps-loader");
    const failed = loadGoogleMaps("key"); const rejection = expect(failed).rejects.toThrow(); scripts[0].onerror!(); await rejection;
    const retry = loadGoogleMaps("key"); const onAuthFailure = vi.fn(); browser.addEventListener(GOOGLE_MAP_AUTH_FAILURE, onAuthFailure);
    (browser.gm_authFailure as () => void)(); expect(onAuthFailure).toHaveBeenCalledOnce();
    complete(1); await retry;
  });

  it("does not silently mix two browser projects in one document", async () => {
    const { loadGoogleMaps } = await import("./google-maps-loader");
    const pending = loadGoogleMaps("one");
    await expect(loadGoogleMaps("two")).rejects.toThrow("Reload"); complete(0); await pending;
  });
});
