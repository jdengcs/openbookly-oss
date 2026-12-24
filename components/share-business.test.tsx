import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareBusiness } from "./share-business";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

describe("business share control", () => {
  it("names the business accessibly even when the visible label is compact", () => {
    const html = renderToStaticMarkup(<ShareBusiness placeId="google:canonical" businessName="Neighborhood Cafe" buttonLabel="Share" />);
    expect(html).toContain('aria-label="Share Neighborhood Cafe"');
    expect(html).toContain('type="button"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Share</button>");
  });

  it("does not share, copy, or announce success until the visitor acts", () => {
    const share = vi.fn();
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    const html = renderToStaticMarkup(<ShareBusiness placeId="google:canonical" businessName="Neighborhood Cafe" />);
    expect(html).toContain("Share business");
    expect(html).not.toContain("Business link copied");
    expect(html).not.toContain("Business link shared");
    expect(share).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("withholds a share control when a business has no canonical map identity", () => {
    expect(renderToStaticMarkup(<ShareBusiness placeId="legacy-profile" businessName="Neighborhood Cafe" />)).toBe("");
  });
});
