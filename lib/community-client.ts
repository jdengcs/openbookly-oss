import { COMMUNITY_GOAL, type CommunitySnapshot } from "./community-types";

export type CommunityClientState = {
  stats: CommunitySnapshot | null;
  status: "loading" | "ready" | "unavailable";
  stale: boolean;
  counted: boolean;
};
export const INITIAL_COMMUNITY_STATE: CommunityClientState = {
  stats: null, status: "loading", stale: false, counted: false,
};

const MINUTE = 60_000;
const DWELL = 10_000;
const IDLE = 5 * MINUTE;
const MAX_PENDING = 3;
const AUTOMATION = /bot\b|crawler|spider|headless|webdriver|playwright|puppeteer|selenium|lighthouse|pagespeed|phantomjs|bingpreview|facebookexternalhit/i;

type PrivacyNavigator = Pick<Navigator, "doNotTrack" | "userAgent" | "webdriver"> & { globalPrivacyControl?: boolean };
export function communityWritesAllowed(browser: PrivacyNavigator, windowDnt?: string | null): boolean {
  return browser.doNotTrack !== "1" && windowDnt !== "1" && browser.globalPrivacyControl !== true
    && browser.webdriver !== true && !AUTOMATION.test(browser.userAgent || "");
}

/** Validate and project public fields only. A failed read is never converted to zero. */
export function parseCommunitySnapshot(value: unknown): CommunitySnapshot | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (!Number.isSafeInteger(item.uniqueVisitors) || (item.uniqueVisitors as number) < 0
    || !Number.isSafeInteger(item.hereNow) || (item.hereNow as number) < 0
    || (item.hereNow as number) > (item.uniqueVisitors as number) || item.goal !== COMMUNITY_GOAL
    || typeof item.startedAt !== "string" || typeof item.asOf !== "string"
    || !Number.isFinite(Date.parse(item.startedAt)) || !Number.isFinite(Date.parse(item.asOf))
    || Date.parse(item.startedAt) > Date.parse(item.asOf)) return null;
  return {
    uniqueVisitors: item.uniqueVisitors as number, hereNow: item.hereNow as number,
    goal: COMMUNITY_GOAL, startedAt: item.startedAt, asOf: item.asOf,
  };
}

/** The callback promise must remain inside the lock until its fetch settles.
 * false means another tab owns the lock; no queued enrollment is necessary. */
export type CommunityLock = (callback: () => Promise<void>) => Promise<boolean>;
export type CommunityClientOptions = {
  fetch: typeof fetch;
  now?: () => number;
  visible: () => boolean;
  eligible: () => boolean;
  lock?: CommunityLock;
  onChange: (state: CommunityClientState) => void;
};

/** No browser identity, contact, URL, or local-storage value enters this controller.
 * The server confirms its own HttpOnly cookie and owns every count. */
export function createCommunityClient(options: CommunityClientOptions) {
  const now = options.now ?? Date.now;
  let state = INITIAL_COMMUNITY_STATE;
  let running = false;
  let visible = false;
  let visibleSince = 0;
  let lastActivity = 0;
  let lastTick = 0;
  let nextRead = 0;
  let nextWrite = 0;
  let pendingReplies = 0;
  let writesStopped = false;
  let reading = false;
  let writing = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  function publish(update: Partial<CommunityClientState>) {
    if (!running) return;
    state = { ...state, ...update };
    options.onChange(state);
  }

  function snapshot(value: unknown) {
    const parsed = parseCommunitySnapshot(value);
    if (!parsed) throw new Error("Invalid community snapshot");
    if (state.stats && Date.parse(parsed.asOf) < Date.parse(state.stats.asOf)) return;
    if (state.stats && parsed.uniqueVisitors < state.stats.uniqueVisitors) throw new Error("Community total decreased");
    publish({ stats: parsed, status: "ready", stale: now() - Date.parse(parsed.asOf) > 90_000 });
  }

  function failed() {
    publish({ status: state.stats ? "ready" : "unavailable", stale: true });
  }

  async function request(method: "GET" | "POST") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await options.fetch("/api/community", {
        method, credentials: method === "GET" ? "omit" : "same-origin", cache: method === "GET" ? "default" : "no-store",
        referrerPolicy: "no-referrer", signal: controller.signal,
        ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: "{}" } : {}),
      });
      // Keep the lock through response consumption, including cookie processing.
      const body: unknown = response.status === 204 ? null : await response.json();
      return { response, body };
    } finally { clearTimeout(timeout); }
  }

  async function read() {
    reading = true;
    nextRead = now() + MINUTE;
    try {
      const { response, body } = await request("GET");
      if (!running) return;
      if (!response.ok) throw new Error("Community read unavailable");
      snapshot(body);
    } catch { if (running) failed(); }
    finally { reading = false; }
  }

  function mayWrite(time: number) {
    return running && visible && options.visible() && options.eligible() && !!options.lock && !writesStopped
      && pendingReplies < MAX_PENDING && time - visibleSince >= DWELL && time - lastActivity < IDLE;
  }

  async function write() {
    writing = true;
    // Lock contention or any unspecified failure has a bounded retry cadence.
    nextWrite = now() + MINUTE;
    try {
      const acquired = await options.lock!(async () => {
        if (!mayWrite(now())) return;
        const { response, body } = await request("POST");
        if (!running) return;
        if (response.status === 204) { writesStopped = true; return; }
        if (response.status === 429) {
          const seconds = Number(response.headers.get("Retry-After"));
          nextWrite = now() + (Number.isFinite(seconds) ? Math.max(60, Math.min(3600, seconds)) : 60) * 1000;
          return;
        }
        if (response.status === 202 && body && typeof body === "object") {
          const pending = body as Record<string, unknown>;
          if (pending.status !== "pending" || !Number.isInteger(pending.retryAfterSeconds)
            || (pending.retryAfterSeconds as number) < 1 || (pending.retryAfterSeconds as number) > 300) throw new Error("Invalid pending reply");
          pendingReplies += 1;
          nextWrite = now() + Math.max(10, pending.retryAfterSeconds as number) * 1000;
          return;
        }
        if (response.status !== 200 || !body || typeof body !== "object"
          || (body as Record<string, unknown>).status !== "accepted") throw new Error("Community update unavailable");
        snapshot((body as Record<string, unknown>).snapshot);
        pendingReplies = 0;
        nextWrite = now() + MINUTE;
        publish({ counted: true });
      });
      if (!acquired) nextWrite = now() + DWELL;
    } catch { if (running) failed(); }
    finally { writing = false; }
  }

  function syncVisibility(time: number) {
    const current = options.visible();
    if (current === visible) return;
    visible = current;
    visibleSince = time;
    pendingReplies = 0;
    if (visible) {
      lastActivity = time;
      // A previous failure's backoff survives tab switching.
      nextWrite = Math.max(nextWrite, time + DWELL);
    }
  }

  function tick() {
    if (!running) return;
    const time = now();
    syncVisibility(time);
    // A delayed interval is not evidence of time spent viewing the page.
    if (time - lastTick > 5_000 || time < lastTick) visibleSince = time;
    lastTick = time;
    if (!visible) return;
    if (state.stats && !state.stale && time - Date.parse(state.stats.asOf) > 90_000) publish({ stale: true });
    if (!reading && time >= nextRead) void read();
    if (!writing && time >= nextWrite && mayWrite(time)) void write();
  }

  return {
    start() {
      if (running) return;
      running = true;
      const time = now();
      visible = options.visible();
      visibleSince = lastActivity = lastTick = time;
      nextWrite = time + DWELL;
      tick();
      timer = setInterval(tick, 1000);
    },
    stop() {
      running = false;
      clearInterval(timer);
      // Do not release an in-flight POST lock early: a bootstrap cookie may
      // still be arriving. Settlement is bounded by the request timeout.
    },
    visibilityChanged() { if (running) { syncVisibility(now()); tick(); } },
    activity() {
      if (!running || !options.visible()) return;
      const time = now();
      if (time - lastActivity >= IDLE) visibleSince = time;
      lastActivity = time;
    },
  };
}
