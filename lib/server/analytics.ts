import "server-only";
import { EVENT_NAMES, type ActionEvent } from "@/lib/analytics";
import { createAuthClient, verifiedAuthUser } from "./auth";
import { getDb } from "./db";
import { ApiError } from "./security";

export const REPORT_DAYS = [7, 30, 90] as const;
export type ReportDays = typeof REPORT_DAYS[number];
type EventCounts = Record<ActionEvent, number>;
export type DailyEvents = { day: string; counts: EventCounts };
export type AnalyticsReport = { days: ReportDays; start: string; end: string; daily: DailyEvents[]; totals: EventCounts };

export async function requirePlatformAdmin() {
  const user = await verifiedAuthUser(await createAuthClient(true));
  if (!user) throw new ApiError(401, "Sign in to view platform reports.", "sign_in_required");
  const allowed = (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",").map(email => email.trim().toLowerCase()).filter(Boolean);
  if (!user.emailVerified || !allowed.includes(user.email.trim().toLowerCase())) {
    throw new ApiError(403, "Platform reports are available only to verified administrators.", "admin_required");
  }
  return user;
}

export async function recordWebsiteEvent(event: ActionEvent) {
  const { error } = await getDb().rpc("record_website_event", { p_event: event });
  if (error) throw new ApiError(503, "Website diagnostics are temporarily unavailable.", "analytics_unavailable");
}

const emptyCounts = () => Object.fromEntries(EVENT_NAMES.map(event => [event, 0])) as EventCounts;

export function summarizeEvents(rows: { day: string; event: string; count: number | string }[], days: ReportDays, now = new Date()): AnalyticsReport {
  const end = now.toISOString().slice(0, 10);
  const midnight = Date.parse(`${end}T00:00:00Z`);
  const daily = Array.from({ length: days }, (_, index) => ({ day: new Date(midnight - (days - index - 1) * 86_400_000).toISOString().slice(0, 10), counts: emptyCounts() }));
  const byDay = new Map(daily.map(day => [day.day, day]));
  const totals = emptyCounts();
  for (const row of rows) {
    const day = byDay.get(row.day);
    const count = Number(row.count);
    if (!day || !EVENT_NAMES.includes(row.event as ActionEvent) || !Number.isSafeInteger(count) || count < 0) continue;
    const event = row.event as ActionEvent;
    day.counts[event] += count;
    totals[event] += count;
  }
  return { days, start: daily[0].day, end, daily, totals };
}

/** Authorization is inside the data accessor, including non-page callers. */
export async function getAnalyticsReport(days: ReportDays): Promise<AnalyticsReport> {
  await requirePlatformAdmin();
  if (!REPORT_DAYS.includes(days)) throw new ApiError(400, "Choose a 7, 30, or 90 day report.", "invalid_input");
  const now = new Date();
  const window = summarizeEvents([], days, now);
  const db = getDb();
  const rows: { day: string; event: string; count: number | string }[] = [];
  // The 90-day window can exceed PostgREST's default 1,000-row response cap.
  for (let offset = 0; offset < days * EVENT_NAMES.length; offset += 500) {
    const { data, error } = await db.from("website_event_daily").select("day,event,count")
      .gte("day", window.start).lte("day", window.end).order("day").order("event").range(offset, offset + 499);
    if (error) throw new ApiError(503, "Reports are temporarily unavailable. Please try again.", "analytics_unavailable");
    rows.push(...(data || []));
    if (!data || data.length < 500) break;
  }
  return summarizeEvents(rows, days, now);
}
