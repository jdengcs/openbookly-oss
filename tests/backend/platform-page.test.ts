import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/analytics", async importOriginal => ({ ...(await importOriginal<object>()), getAnalyticsReport: mocks.report }));
import PlatformPage from "../../app/platform/page";
import { summarizeEvents } from "../../lib/server/analytics";
import { ApiError } from "../../lib/server/security";

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("shows the sign-in gate without report contents when authorization fails", async () => {
  mocks.report.mockRejectedValue(new ApiError(401, "Sign in", "sign_in_required"));
  const html = renderToStaticMarkup(await PlatformPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("verified administrator account");
  expect(html).toContain("after_auth_return_to=%2Fplatform");
  expect(html).not.toContain("Daily totals");
  expect(html).not.toContain("Vercel runtime logs");
});

it("shows real zero-state totals rather than invented sample activity", async () => {
  mocks.report.mockResolvedValue(summarizeEvents([], 7, new Date("2026-09-13T00:00:00Z")));
  const html = renderToStaticMarkup(await PlatformPage({ searchParams: Promise.resolve({ days: "7" }) }));
  expect(mocks.report).toHaveBeenLastCalledWith(7);
  expect(html).toContain("No website activity has been recorded");
  expect(html).toContain("not unique people");
  expect(html).toContain("not conversion rates");
  expect(html).toContain("Daily totals");
});

it("renders accessible daily tables and exact project diagnostics links", async () => {
  const report = summarizeEvents(Array.from({ length: 30 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 7, 15 + index)).toISOString().slice(0, 10);
    return [
      { day, event: "page_view_map", count: 10 + index * 3 + index % 4 * 5 },
      { day, event: "search_submit", count: index + 8 },
      { day, event: "business_card_open", count: index + 5 },
      { day, event: "chat_open", count: index + 3 },
      { day, event: "chat_start", count: index + 1 },
    ];
  }).flat(), 30, new Date("2026-09-13T12:00:00Z"));
  mocks.report.mockResolvedValue(report);
  vi.stubEnv("VERCEL_PROJECT_DASHBOARD_URL", "https://vercel.com/example-team/openbookly");
  const html = renderToStaticMarkup(await PlatformPage({ searchParams: Promise.resolve({ days: "30" }) }));
  expect(html).toContain('scope="col"');
  expect(html).toContain('scope="row"');
  expect(html).toContain('https://vercel.com/example-team/openbookly/analytics');
  expect(html).toContain('https://vercel.com/example-team/openbookly/logs');
  expect(html).not.toContain("No website activity has been recorded");
  // Explicit opt-in fixture for visual QA only; never mounted on a product route.
  if (process.env.PLATFORM_VISUAL_QA === "1") {
    const css = await readFile(new URL("../../app/platform/platform.css", import.meta.url), "utf8");
    await writeFile("/tmp/openbookly-platform-visual.html", `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font-family:Arial,sans-serif}*{box-sizing:border-box}${css}</style></head><body><p style="margin:0;padding:8px;text-align:center;font:11px Arial;background:#ffebc7">Visual QA fixture — synthetic counts, not live traffic</p>${html}</body></html>`);
  }
});
