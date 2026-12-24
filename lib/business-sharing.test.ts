import { afterEach, describe, expect, it, vi } from "vitest";
import { businessMapUrl, shareBusinessLink } from "./business-sharing";
import { SITE_URL } from "./site";

const placeId = "google:ChIJexampleExamplePlaceId0001";
const businessName = "Example Moving Company";
const url = `${SITE_URL}/?place=google%3AChIJexampleExamplePlaceId0001`;

afterEach(() => vi.unstubAllGlobals());

describe("public business sharing", () => {
  it("uses the configured site origin and encoded provider identity only", () => {
    vi.stubGlobal("location", { href: "https://preview.example/dashboard?conversation=private&email=private@example.com#message" });
    expect(businessMapUrl(placeId)).toBe(url);
    expect(businessMapUrl("osm:N:123456789")).toBe(`${SITE_URL}/?place=osm%3AN%3A123456789`);
    expect([...new URL(url).searchParams.keys()]).toEqual(["place"]);
  });

  it.each(["", "ChIJexampleExamplePlaceId0001", "https://elsewhere.example", "google:valid&email=private", "google:valid#private", "google:valid?conversation=private", "osm:Z:123", "google:has spaces", `google:${"a".repeat(256)}`])("does not share invalid or contextual identity %s", async invalid => {
    const share = vi.fn();
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(businessMapUrl(invalid)).toBeNull();
    await expect(shareBusinessLink(invalid, businessName)).rejects.toThrow("map link");
    expect(share).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("opens native sharing with only the public business name and map link", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await shareBusinessLink(placeId, businessName)).toBe("shared");
    expect(share).toHaveBeenCalledExactlyOnceWith({ title: `${businessName} on Openbookly`, url });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("waits for native sharing to finish before reporting completion", async () => {
    let finish!: () => void;
    const share = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    vi.stubGlobal("navigator", { share });
    const completed = vi.fn();
    const pending = shareBusinessLink(placeId, businessName).then(completed);
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    finish(); await pending;
    expect(completed).toHaveBeenCalledExactlyOnceWith("shared");
  });

  it("treats a dismissed native sheet as cancellation without silently copying", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("User cancelled", "AbortError"));
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await shareBusinessLink(placeId, businessName)).toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
  });

  it.each(["missing", "unsupported", "rejected"])("copies the public map link when native sharing is %s", async mode => {
    const share = vi.fn().mockRejectedValue(new DOMException("Not permitted", "NotAllowedError"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...(mode !== "missing" && { share }), ...(mode === "unsupported" && { canShare: () => false }), clipboard: { writeText } });
    expect(await shareBusinessLink(placeId, businessName)).toBe("copied");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
    if (mode === "unsupported") expect(share).not.toHaveBeenCalled();
  });

  it("waits for the clipboard write before reporting a copied link", async () => {
    let finish!: () => void;
    const writeText = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const completed = vi.fn();
    const pending = shareBusinessLink(placeId, businessName).then(completed);
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    finish(); await pending;
    expect(completed).toHaveBeenCalledExactlyOnceWith("copied");
  });

  it.each(["missing", "denied"])("offers manual copying when the clipboard is %s", async mode => {
    const writeText = vi.fn().mockRejectedValue(new Error("Permission denied"));
    vi.stubGlobal("navigator", mode === "missing" ? {} : { clipboard: { writeText } });
    expect(await shareBusinessLink(placeId, businessName)).toBe("manual");
  });
});
