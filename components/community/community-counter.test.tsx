import React from "react";
import { SITE_URL } from "@/lib/site";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMUNITY_GOAL, type CommunitySnapshot } from "@/lib/community-types";
import { CommunityCounter, copyCommunityLink, type CommunityCounterProps } from "./community-counter";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

const stats: CommunitySnapshot = { uniqueVisitors: 1234, hereNow: 7, goal: COMMUNITY_GOAL, startedAt: "2026-09-13T20:00:00Z", asOf: "2026-09-13T20:02:00Z" };
const render = (props: Partial<CommunityCounterProps> = {}) => renderToStaticMarkup(<CommunityCounter stats={stats} status="ready" {...props} />);

describe("honest website community counts", () => {
  it("renders genuine zero without an invented first visitor or active indicator", () => {
    const html = render({ stats: { ...stats, uniqueVisitors: 0, hereNow: 0 } });
    expect(html.match(/<strong>0<\/strong>/g)).toHaveLength(2);
    expect(html).toContain('<progress class="ob-community-progress" value="0" max="10000"');
    expect(html).not.toContain("ob-community-dot is-active");
    expect(html).not.toContain("1,234");
    expect(html).not.toContain("reached");
  });
  it("shows only supplied counts and semantic goal progress", () => {
    const html = render();
    expect(html).toContain("<strong>7</strong>");
    expect(html).toContain("<strong>1,234</strong>");
    expect(html).toContain('value="1234" max="10000"');
    expect(html).toContain('aria-valuetext="1,234 unique website visitors; goal 10,000"');
    expect(html).toContain("ob-community-dot is-active");
    expect(html).toContain("on this website");
    expect(html).toContain("visitors · by browser");
  });
  it.each(["loading", "unavailable"] as const)("ignores old counts and uses placeholders while %s", status => {
    const html = render({ status });
    expect(html.match(/<strong>—<\/strong>/g)).toHaveLength(2);
    expect(html).not.toContain("1,234");
    expect(html).not.toContain("<strong>7</strong>");
    expect(html).not.toContain("<progress");
    expect(html).not.toContain("ob-community-dot is-active");
    expect(html).toContain(status === "loading" ? "Loading visitor counts" : "Visitor counts are unavailable");
  });
  it("treats a missing ready snapshot as unavailable rather than zero", () => {
    const html = render({ stats: null });
    expect(html).toContain("Visitor counts are unavailable");
    expect(html).not.toContain("<strong>0</strong>");
    expect(html).not.toContain("<progress");
  });
  it.each([-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])("withholds invalid counts (%s)", uniqueVisitors => {
    const html = render({ stats: { ...stats, uniqueVisitors } });
    expect(html).toContain("Visitor counts are unavailable");
    expect(html).not.toContain("<progress");
    expect(html).not.toContain("<strong>7</strong>");
  });
  it("withholds invalid activity or timestamps", () => {
    expect(render({ stats: { ...stats, hereNow: -1 } })).toContain("Visitor counts are unavailable");
    expect(render({ stats: { ...stats, startedAt: "invalid" } })).toContain("Visitor counts are unavailable");
    expect(render({ stats: { ...stats, asOf: "invalid" } })).toContain("Visitor counts are unavailable");
  });
  it("labels stale data as a last update and removes the live indicator", () => {
    const html = render({ stale: true });
    expect(html).toContain("At last update");
    expect(html).toContain("Showing the last update");
    expect(html).toContain("Last recorded update");
    expect(html).toContain("<strong>1,234</strong>");
    expect(html).not.toContain("ob-community-dot is-active");
    expect(html).not.toContain("community-counter is-current");
  });
  it("preserves the actual total beyond the goal while keeping progress valid", () => {
    const html = render({ stats: { ...stats, uniqueVisitors: 12001 } });
    expect(html).toContain("<strong>12,001</strong>");
    expect(html).toContain('value="10000" max="10000"');
    expect(html).toContain("12,001 unique website visitors; goal 10,000");
    expect(html).toContain("10,000 reached. Let’s keep growing.");
  });
  it("never advances a count because this browser was accepted", () => {
    const html = render({ counted: true });
    expect(html).toContain("Thanks for being part of the start");
    expect(html).toContain("<strong>1,234</strong>");
    expect(html).not.toContain("1,235");
    expect(html).not.toContain("<strong>8</strong>");
  });
});

describe("transparent counting and voluntary sharing", () => {
  it("offers a native keyboard-accessible disclosure with the counting limitations", () => {
    const html = render();
    expect(html).toContain('<details class="ob-community-disclosure"><summary>');
    expect(html).toContain("How we count");
    expect(html).toContain('role="region" aria-label="How Openbookly counts website visitors" tabindex="0"');
    expect(html).toContain("past 5 minutes");
    expect(html).toContain("Each browser counts once");
    expect(html).toContain("Repeat visits and extra tabs don’t advance the goal");
    expect(html).toContain("Different devices or cleared cookies may count again");
    expect(html).toContain("Known bots and our QA visits are excluded");
    expect(html).toContain("Earlier visits are not added");
    expect(html).not.toContain("verified people");
    expect(html).not.toContain("foot traffic");
  });
  it("uses supplied launch and update timestamps rather than implying historical totals", () => {
    const html = render();
    expect(html).toContain(`dateTime="${stats.startedAt}"`);
    expect(html).toContain(`dateTime="${stats.asOf}"`);
    expect(html).toContain("September 13, 2026");
    expect(html).toContain("Counting began");
    expect(html).not.toContain("all-time");
  });
  it("does not access the clipboard, make requests, or show success on render", () => {
    const writeText = vi.fn();
    const fetcher = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("fetch", fetcher);
    const html = render();
    expect(html).toContain("Invite a friend");
    expect(html).not.toContain("Link copied");
    expect(writeText).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("copies only the canonical home URL after an explicit action", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("location", { href: "https://openbookly.com/?place=private-context" });
    await copyCommunityLink();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(`${SITE_URL}/`);
  });
  it("waits for the clipboard write before resolving success", async () => {
    let finish!: () => void;
    vi.stubGlobal("navigator", { clipboard: { writeText: () => new Promise<void>(resolve => { finish = resolve; }) } });
    const completed = vi.fn();
    const pending = copyCommunityLink().then(completed);
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    finish(); await pending;
    expect(completed).toHaveBeenCalledOnce();
  });
  it("does not report success when clipboard access is absent or rejected", async () => {
    vi.stubGlobal("navigator", {});
    await expect(copyCommunityLink()).rejects.toThrow("Clipboard unavailable");
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("Permission denied")) } });
    await expect(copyCommunityLink()).rejects.toThrow("Permission denied");
  });
});
