import Link from "next/link";
import { OpenbooklyBrand } from "@/components/brand";
import type { Metadata } from "next";
import { ArrowLeft, ArrowUpRight, BarChart3, ChartNoAxesCombined, LockKeyhole, MessageSquare, Search, Store } from "lucide-react";
import { EVENT_NAMES, type ActionEvent } from "@/lib/analytics";
import { getAnalyticsReport, REPORT_DAYS, type AnalyticsReport, type ReportDays } from "@/lib/server/analytics";
import { ApiError } from "@/lib/server/security";
import "./platform.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata: Metadata = { title: "Platform reports", robots: { index: false, follow: false } };

const labels: Record<ActionEvent, string> = {
  page_view_map: "Map page views", page_view_dashboard: "Business dashboard page views", page_view_sign_in: "Sign-in page views",
  search_submit: "Searches submitted", category_select: "Category selections", search_area: "Search this area", location_request: "Location requests",
  business_card_open: "Business cards opened", chat_open: "Conversations opened", chat_start: "Conversations started",
  directions_click: "Directions clicked", business_website_click: "Business websites clicked", claim_start: "Claims started", claim_complete: "Claims completed",
  knowledge_upload: "Knowledge added", knowledge_delete: "Knowledge deleted", billing_checkout_start: "Premium checkouts opened", billing_portal_open: "Billing portals opened",
};
const number = (value: number) => new Intl.NumberFormat("en-US").format(value);
const date = (value: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

function vercelLink(section: string) {
  try {
    const url = new URL(process.env.VERCEL_PROJECT_DASHBOARD_URL || "https://vercel.com/dashboard");
    if (url.origin !== "https://vercel.com" || url.username || url.password) return "https://vercel.com/dashboard";
    url.search = ""; url.hash = "";
    if (url.pathname !== "/dashboard") url.pathname = `${url.pathname.replace(/\/$/, "")}/${section}`;
    return url.href;
  } catch { return "https://vercel.com/dashboard"; }
}

export default async function PlatformPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const value = Number((await searchParams).days || 30);
  const days = REPORT_DAYS.includes(value as ReportDays) ? value as ReportDays : 30;
  let report: AnalyticsReport;
  try { report = await getAnalyticsReport(days); }
  catch (error) {
    const signIn = error instanceof ApiError && error.status === 401;
    const forbidden = error instanceof ApiError && error.status === 403;
    return <main className="op-platform op-access"><Link href="/" className="op-home"><ArrowLeft size={16} />Back to the map</Link><div className="op-access-card"><span className="op-access-icon"><LockKeyhole size={25} /></span><p className="op-eyebrow">OPENBOOKLY PLATFORM</p><h1>{signIn ? "A private view of your website." : forbidden ? "This report is private." : "Reports are taking a moment."}</h1><p>{signIn ? "Sign in with a verified administrator account to view traffic and activity." : forbidden ? "Your account doesn’t have access to platform reports." : "We couldn’t load the report. Please try again in a moment."}</p><Link className="op-button" href={signIn || forbidden ? "/handler/sign-in?after_auth_return_to=%2Fplatform" : `/platform?days=${days}`}>{signIn || forbidden ? "Sign in" : "Try again"}<ArrowUpRight size={16} /></Link></div></main>;
  }
  const totals = report.totals;
  const pageViews = totals.page_view_map + totals.page_view_dashboard + totals.page_view_sign_in;
  const actions = EVENT_NAMES.filter(event => !event.startsWith("page_view_")).reduce((sum, event) => sum + totals[event], 0);
  const maxViews = Math.max(1, ...report.daily.map(day => day.counts.page_view_map));
  const steps: ActionEvent[] = ["page_view_map", "business_card_open", "chat_open", "chat_start"];
  const maxStep = Math.max(1, ...steps.map(event => totals[event]));
  const cards = [
    { title: "Map page views", value: totals.page_view_map, hint: "Includes repeat visits", Icon: ChartNoAxesCombined },
    { title: "Searches submitted", value: totals.search_submit, hint: "Visitor-submitted searches", Icon: Search },
    { title: "Business cards opened", value: totals.business_card_open, hint: "From the map or results", Icon: Store },
    { title: "Conversations started", value: totals.chat_start, hint: "First question in a conversation", Icon: MessageSquare },
  ];

  return <main className="op-platform">
    <header className="op-header"><OpenbooklyBrand className="op-wordmark" /><span className="op-private"><LockKeyhole size={13} />Private platform reports</span><nav className="op-admin-links" aria-label="Platform navigation"><Link href="/platform/testing">Testing controls<ArrowUpRight size={14} /></Link><Link href="/dashboard">Business dashboard<ArrowUpRight size={14} /></Link></nav></header>
    <div className="op-content">
      <div className="op-title-row"><div><p className="op-eyebrow">WEBSITE ACTIVITY</p><h1>A clearer picture<br className="op-mobile-break" /> of Openbookly.</h1><p>Traffic and actions, counted without visitor profiles.</p></div><nav className="op-period" aria-label="Report period">{REPORT_DAYS.map(period => <Link key={period} href={`/platform?days=${period}`} aria-current={days === period ? "page" : undefined}>{period} days</Link>)}</nav></div>
      <div className="op-range"><span>{date(report.start)} – {date(report.end)}, {report.end.slice(0, 4)}</span><span>UTC · Today is still in progress</span></div>
      {!pageViews && !actions && <p className="op-empty" role="status">No website activity has been recorded in this period yet. Counts appear as visitors use the website after diagnostics are enabled.</p>}
      <section className="op-cards" aria-label="Activity totals">{cards.map(({ title, value, hint, Icon }) => <article className="op-stat" key={title}><div><span>{title}</span><Icon size={17} /></div><strong>{number(value)}</strong><p>{hint}</p></article>)}</section>
      <section className="op-panel op-traffic"><div className="op-panel-heading"><div><p className="op-eyebrow">DAY BY DAY</p><h2>Map traffic</h2><p>Page views each day. This counts visits to the map, not unique people.</p></div><span className="op-panel-icon"><BarChart3 size={22} /></span></div><div className="op-chart" role="img" aria-label={`Daily map page views from ${date(report.start)} to ${date(report.end)}. Exact counts are in the daily totals table below.`}>{report.daily.map(day => <div key={day.day} className="op-chart-column"><span style={{ height: `${day.counts.page_view_map / maxViews * 100}%` }} title={`${date(day.day)}: ${number(day.counts.page_view_map)} map page views`} /></div>)}</div><div className="op-chart-dates"><span>{date(report.start)}</span><span>{date(report.daily[Math.floor(days / 2)].day)}</span><span>{date(report.end)}</span></div></section>
      <div className="op-two-column"><section className="op-panel"><div className="op-panel-heading"><div><p className="op-eyebrow">FROM DISCOVERY TO CONVERSATION</p><h2>Activity steps</h2><p>Repeat actions and different visitors are included. These totals are not conversion rates.</p></div></div><ol className="op-steps">{steps.map((event, index) => <li key={event}><span className="op-step-number">{index + 1}</span><div><div><span>{labels[event]}</span><strong>{number(totals[event])}</strong></div><span className="op-step-track"><span style={{ width: `${totals[event] / maxStep * 100}%` }} /></span></div></li>)}</ol></section>
      <section className="op-panel"><div className="op-panel-heading"><div><p className="op-eyebrow">THE REST OF THE PICTURE</p><h2>Traffic &amp; diagnostics</h2><p>Use Vercel for visitor trends, referrers, devices, and operational errors.</p></div></div><div className="op-extra-total"><span>All recorded page views</span><strong>{number(pageViews)}</strong></div><div className="op-extra-total"><span>All recorded actions</span><strong>{number(actions)}</strong></div><div className="op-provider-links"><a href={vercelLink("analytics")} target="_blank" rel="noopener noreferrer">Vercel Web Analytics<ArrowUpRight size={16} /></a><a href={vercelLink("logs")} target="_blank" rel="noopener noreferrer">Vercel runtime logs<ArrowUpRight size={16} /></a></div><p className="op-small-note">Ad blockers, privacy settings, failed requests, and repeat visits can make counts differ between reports.</p></section></div>
      <section className="op-panel"><div className="op-panel-heading"><div><p className="op-eyebrow">EVERY ACTION, TOGETHER</p><h2>Action totals</h2><p>No search text, questions, business identifiers, or personal details are stored in these counts.</p></div></div><div className="op-table-wrap"><table className="op-table"><caption className="op-sr-only">Aggregate event counts for the selected period</caption><thead><tr><th scope="col">Activity</th><th scope="col">Count</th></tr></thead><tbody>{EVENT_NAMES.map(event => <tr key={event}><th scope="row">{labels[event]}</th><td>{number(totals[event])}</td></tr>)}</tbody></table></div></section>
      <section className="op-panel"><div className="op-panel-heading"><div><p className="op-eyebrow">THE NUMBERS BEHIND THE CHART</p><h2>Daily totals</h2><p>Calendar days in UTC, including days with no recorded activity.</p></div></div><div className="op-table-wrap op-daily-table" tabIndex={0} aria-label="Scrollable daily activity table"><table className="op-table"><caption className="op-sr-only">Daily map views and activity counts</caption><thead><tr><th scope="col">Date</th><th scope="col">Map views</th><th scope="col">Searches</th><th scope="col">Cards opened</th><th scope="col">Chats started</th></tr></thead><tbody>{report.daily.slice().reverse().map(day => <tr key={day.day}><th scope="row"><time dateTime={day.day}>{date(day.day)}</time></th><td>{number(day.counts.page_view_map)}</td><td>{number(day.counts.search_submit)}</td><td>{number(day.counts.business_card_open)}</td><td>{number(day.counts.chat_start)}</td></tr>)}</tbody></table></div></section>
      <footer className="op-footer"><p>Daily aggregate counts are retained for 365 days. No visitor profiles or conversation transcripts are collected for these reports.</p><Link href="/privacy">Privacy<ArrowUpRight size={12} /></Link></footer>
    </div>
  </main>;
}
