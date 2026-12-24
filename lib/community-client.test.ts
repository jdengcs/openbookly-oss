import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  communityWritesAllowed, createCommunityClient, parseCommunitySnapshot,
  type CommunityClientState, type CommunityLock,
} from "./community-client";
import type { CommunitySnapshot } from "./community-types";

const START = Date.parse("2026-09-13T18:00:00Z");
const stats = (total = 12, active = 2, asOf = Date.now()): CommunitySnapshot => ({
  uniqueVisitors: total, hereNow: active, goal: 10_000,
  startedAt: new Date(START - 60_000).toISOString(), asOf: new Date(asOf).toISOString(),
});
const json = (body: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(body), { status, headers });
const accepted = (value = stats()) => json({ status: "accepted", snapshot: value });
const pending = () => json({ status: "pending", retryAfterSeconds: 10 }, 202);

function harness(config: {
  visible?: boolean;
  eligible?: boolean;
  lock?: CommunityLock | null;
  get?: () => Promise<Response>;
  post?: () => Promise<Response>;
} = {}) {
  let visible = config.visible ?? true;
  let eligible = config.eligible ?? true;
  const states: CommunityClientState[] = [];
  const request = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => init?.method === "POST"
    ? config.post ? config.post() : accepted()
    : config.get ? config.get() : json(stats()));
  const lock = config.lock === null ? undefined : config.lock ?? (async callback => { await callback(); return true; });
  const controller = createCommunityClient({
    fetch: request, visible: () => visible, eligible: () => eligible, lock,
    onChange: state => states.push(state),
  });
  controller.start();
  return {
    controller, request, states,
    latest: () => states.at(-1),
    posts: () => request.mock.calls.filter(([, init]) => init?.method === "POST"),
    gets: () => request.mock.calls.filter(([, init]) => init?.method === "GET"),
    visibility(value: boolean) { visible = value; controller.visibilityChanged(); },
    eligibility(value: boolean) { eligible = value; },
  };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(START); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe("community public data", () => {
  it("accepts genuine zero and strips unexpected data without repairing invalid counts", () => {
    expect(parseCommunitySnapshot({ ...stats(0, 0), identity: "must not leave the server" })).toEqual(stats(0, 0));
    for (const value of [null, {}, stats(-1, 0), stats(0, 1), stats(1.1, 0), stats(Number.MAX_SAFE_INTEGER + 1, 0),
      { ...stats(), uniqueVisitors: "12" }, { ...stats(), goal: 20_000 }, { ...stats(), asOf: "bad" },
      { ...stats(), startedAt: "2027-01-01T00:00:00Z" }]) expect(parseCommunitySnapshot(value)).toBeNull();
  });

  it("reads without cookies while visible, even when counting is excluded", async () => {
    const h = harness({ eligible: false });
    await vi.advanceTimersByTimeAsync(130_000);
    expect(h.gets()).toHaveLength(3);
    expect(h.posts()).toHaveLength(0);
    expect(h.gets()[0][1]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
    h.visibility(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.gets()).toHaveLength(3);
    h.visibility(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.gets()).toHaveLength(4);
  });

  it("keeps previous data stale on failure, rejects older snapshots and recovers honestly", async () => {
    let response = () => Promise.resolve(json(stats()));
    const h = harness({ eligible: false, get: () => response() });
    await vi.advanceTimersByTimeAsync(0);
    const original = h.latest()!.stats;
    response = async () => { throw new Error("Database unavailable"); };
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.latest()).toMatchObject({ stats: original, status: "ready", stale: true });
    response = async () => json(stats(9, 1, START - 1));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.latest()).toMatchObject({ stats: original, stale: true });
    response = async () => json(stats(13, 3));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.latest()).toMatchObject({ status: "ready", stale: false, stats: { uniqueVisitors: 13 } });
  });

  it("does not invent zero when the initial request fails or returns invalid data", async () => {
    const h = harness({ eligible: false, get: async () => json({ error: "Unavailable" }, 503) });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.latest()).toMatchObject({ stats: null, status: "unavailable", stale: true, counted: false });
  });

  it("ignores a delayed cached GET that arrives after a newer accepted snapshot", async () => {
    let finishRead!: (response: Response) => void;
    const h = harness({ get: () => new Promise(resolve => { finishRead = resolve; }), post: async () => accepted(stats(13, 3)) });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.latest()).toMatchObject({ counted: true, stats: { uniqueVisitors: 13 } });
    finishRead(json(stats(12, 2, START)));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.latest()).toMatchObject({ counted: true, stale: false, stats: { uniqueVisitors: 13 } });
  });
});

describe("qualification and privacy", () => {
  it("excludes privacy choices and known automation; QA must explicitly send DNT, not assume webdriver", () => {
    const browser = { doNotTrack: "", userAgent: "Mozilla/5.0 Chrome/120", webdriver: false };
    expect(communityWritesAllowed(browser)).toBe(true);
    expect(communityWritesAllowed(browser, "1")).toBe(false);
    for (const change of [{ doNotTrack: "1" }, { globalPrivacyControl: true }, { webdriver: true },
      { userAgent: "Googlebot" }, { userAgent: "HeadlessChrome/120" }, { userAgent: "Lighthouse" }]) {
      expect(communityWritesAllowed({ ...browser, ...change })).toBe(false);
    }
    // Browser automation can hide webdriver: the explicit privacy signal remains decisive.
    expect(communityWritesAllowed({ ...browser, webdriver: false, doNotTrack: "1" })).toBe(false);
  });

  it("stays read-only when Web Locks are unsupported or privacy changes", async () => {
    const unsupported = harness({ lock: null });
    const optedOut = harness();
    await vi.advanceTimersByTimeAsync(9000);
    optedOut.eligibility(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(unsupported.posts()).toHaveLength(0);
    expect(optedOut.posts()).toHaveLength(0);
    expect(unsupported.latest()?.status).toBe("ready");
  });

  it("requires uninterrupted visible dwell and requalifies after hiding", async () => {
    const h = harness();
    await vi.advanceTimersByTimeAsync(9000);
    expect(h.posts()).toHaveLength(0);
    h.visibility(false);
    await vi.advanceTimersByTimeAsync(30_000);
    h.visibility(true);
    await vi.advanceTimersByTimeAsync(9000);
    expect(h.posts()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.posts()).toHaveLength(1);
  });

  it("does not count suspended time as dwell or replay missed heartbeats", async () => {
    const h = harness();
    await vi.advanceTimersByTimeAsync(5000);
    vi.setSystemTime(START + 120_000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.posts()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(9000);
    expect(h.posts()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.posts()).toHaveLength(1);
  });

  it("stops heartbeats after five idle minutes and requires dwell after activity resumes", async () => {
    const h = harness();
    await vi.advanceTimersByTimeAsync(360_000);
    expect(h.posts()).toHaveLength(5); // 10,70,130,190,250 seconds, never an idle catch-up burst.
    h.controller.activity();
    await vi.advanceTimersByTimeAsync(9000);
    expect(h.posts()).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.posts()).toHaveLength(6);
  });
});

describe("cookie confirmation, locks and retries", () => {
  it("confirms a pending cookie before displaying counted and never increments locally", async () => {
    let writes = 0;
    const h = harness({ post: async () => ++writes === 1 ? pending() : accepted(stats(12, 2)) });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.posts()).toHaveLength(1);
    expect(h.latest()).toMatchObject({ counted: false, stats: { uniqueVisitors: 12 } });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.latest()).toMatchObject({ counted: true, stats: { uniqueVisitors: 12 } });
    expect(h.posts()[0][1]).toMatchObject({ credentials: "same-origin", body: "{}", headers: { "Content-Type": "application/json" } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.posts()).toHaveLength(3);
    expect(h.latest()?.stats?.uniqueVisitors).toBe(12);
  });

  it("bounds unconfirmed cookie bootstraps to three attempts per visible session", async () => {
    const h = harness({ post: async () => pending() });
    await vi.advanceTimersByTimeAsync(180_000);
    expect(h.posts()).toHaveLength(3);
    expect(h.latest()?.counted).toBe(false);
    h.visibility(false);
    h.visibility(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.posts()).toHaveLength(4);
  });

  it("retries an uncertain response using only the existing cookie and the exact empty payload", async () => {
    let attempts = 0;
    const h = harness({
      post: async () => {
        if (++attempts === 1) throw new Error("Acceptance committed but the response was lost");
        return accepted(stats(12, 2));
      },
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.latest()?.counted).toBe(false);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(h.posts()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.posts()).toHaveLength(2);
    expect(h.latest()).toMatchObject({ counted: true, stats: { uniqueVisitors: 12 } });
    expect(h.posts().map(([, init]) => [init?.body, init?.credentials])).toEqual([["{}", "same-origin"], ["{}", "same-origin"]]);
  });

  it("stops writes after server exclusion and backs off rate limits without clearing identity", async () => {
    const ignored = harness({ post: async () => new Response(null, { status: 204 }) });
    const limited = harness({ post: async () => json({ error: "Limited" }, 429, { "Retry-After": "180" }) });
    await vi.advanceTimersByTimeAsync(180_000);
    expect(ignored.posts()).toHaveLength(1);
    expect(limited.posts()).toHaveLength(1);
    limited.controller.activity();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(limited.posts()).toHaveLength(2);
    expect(limited.posts().every(([, init]) => init?.body === "{}")).toBe(true);
  });

  it("keeps a settling request locked after cleanup and ignores its late UI result", async () => {
    let release!: (response: Response) => void;
    let locked = false;
    const lock: CommunityLock = async callback => {
      if (locked) return false;
      locked = true;
      try { await callback(); return true; } finally { locked = false; }
    };
    const h = harness({ lock, post: () => new Promise(resolve => { release = resolve; }) });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(locked).toBe(true);
    const updates = h.states.length;
    h.controller.stop();
    expect(locked).toBe(true);
    release(pending());
    await vi.advanceTimersByTimeAsync(0);
    expect(locked).toBe(false);
    expect(h.states).toHaveLength(updates);
  });

  it("serializes fresh tabs so the next request confirms the cookie actually installed by the first", async () => {
    let locked = false;
    let cookieIssued = false;
    let enrollments = 0;
    const lock: CommunityLock = async callback => {
      if (locked) return false;
      locked = true;
      try { await callback(); return true; } finally { locked = false; }
    };
    const server = async () => {
      if (!cookieIssued) { cookieIssued = true; return pending(); }
      enrollments = 1; // The fake server models the SQL unique-key/replay contract, not fabricated production data.
      return accepted(stats(1, 1));
    };
    const get = async () => json(stats(enrollments, enrollments));
    const first = harness({ lock, post: server, get });
    const second = harness({ lock, post: server, get });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(enrollments).toBe(1);
    expect(first.latest()?.stats?.uniqueVisitors).toBe(1);
    expect(second.latest()?.stats?.uniqueVisitors).toBe(1);
  });

  it("rechecks eligibility inside the acquired lock and never dispatches after a delayed hide", async () => {
    let enter!: () => Promise<void>;
    const h = harness({ lock: callback => new Promise(resolve => {
      enter = async () => { await callback(); resolve(true); };
    }) });
    await vi.advanceTimersByTimeAsync(10_000);
    h.visibility(false);
    await enter();
    expect(h.posts()).toHaveLength(0);
  });
});
