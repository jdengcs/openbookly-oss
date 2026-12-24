import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BusinessWelcome } from "./dashboard";

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => { vi.unstubAllGlobals(); });

it.each([
  ["osm:N:123", "/dashboard?claim=osm%3AN%3A123"],
  ["https://evil.example", "/dashboard"],
])("every business welcome auth link carries the safe claim handoff for %s", (claimId, expectedReturn) => {
  const html = renderToStaticMarkup(React.createElement(BusinessWelcome, { claimId }));
  const links = [...html.matchAll(/href="([^\"]*\/handler\/sign-(?:in|up)[^\"]*)"/g)].map(match => new URL(match[1], "https://openbookly.com"));
  expect(links).toHaveLength(4);
  for (const link of links) expect(link.searchParams.get("returnTo")).toBe(expectedReturn);
});
