"use client";

import { useId, useState } from "react";
import { SITE_URL } from "@/lib/site";
import { Check, ChevronDown, Copy, Link2 } from "lucide-react";
import { COMMUNITY_GOAL, type CommunitySnapshot } from "@/lib/community-types";
import "./community-counter.css";

export type CommunityCounterProps = {
  stats: CommunitySnapshot | null;
  status: "loading" | "ready" | "unavailable";
  stale?: boolean;
  counted?: boolean;
};

const COMMUNITY_LINK = `${SITE_URL}/`;
const number = new Intl.NumberFormat("en-US");

function usableSnapshot(stats: CommunitySnapshot | null): stats is CommunitySnapshot {
  return !!stats && [stats.uniqueVisitors, stats.hereNow].every(value => Number.isSafeInteger(value) && value >= 0)
    && stats.goal === COMMUNITY_GOAL && Number.isFinite(Date.parse(stats.startedAt)) && Number.isFinite(Date.parse(stats.asOf));
}

function displayDate(value: string, includeTime = false) {
  return new Intl.DateTimeFormat("en-US", {
    month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
    ...(includeTime ? { hour: "numeric", minute: "2-digit", timeZoneName: "short" as const } : {}),
  }).format(new Date(value));
}

/** Clipboard access is limited to an explicit invitation click. Never copy
 * the current URL: it may contain a selected place or other private context. */
export async function copyCommunityLink() {
  if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
  await navigator.clipboard.writeText(COMMUNITY_LINK);
}

export function CommunityCounter({ stats, status, stale = false, counted = false }: CommunityCounterProps) {
  const descriptionId = useId();
  const copyMessageId = useId();
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "manual">("idle");
  const snapshot = status === "ready" && usableSnapshot(stats) ? stats : null;
  const live = !!snapshot && !stale;
  const reachedGoal = !!snapshot && snapshot.uniqueVisitors >= snapshot.goal;
  const availability = status === "loading" ? "Loading visitor counts…" : !snapshot ? "Visitor counts are unavailable right now." : stale ? "Showing the last update." : "";

  async function invite() {
    if (copyState === "copying") return;
    setCopyState("copying");
    try { await copyCommunityLink(); setCopyState("copied"); }
    catch { setCopyState("manual"); }
  }

  return <section className={`ob-community-counter${live ? " is-current" : ""}`} aria-label="Openbookly website community" aria-busy={status === "loading"}>
    <div className="ob-community-band">
      <div className="ob-community-presence">
        <span className={`ob-community-dot${live && snapshot.hereNow > 0 ? " is-active" : ""}`} aria-hidden="true" />
        <div><span className="ob-community-presence-label">{stale && snapshot ? "At last update" : "Here now"}</span><div className="ob-community-presence-number"><strong>{snapshot ? number.format(snapshot.hereNow) : "—"}</strong><span>on this website</span></div></div>
      </div>
      <div className="ob-community-goal">
        <div className="ob-community-goal-label"><span><strong>{snapshot ? number.format(snapshot.uniqueVisitors) : "—"}</strong><span className="ob-community-goal-target"> / 10,000</span></span><span>visitors · by browser</span></div>
        {snapshot ? <progress className="ob-community-progress" value={Math.min(snapshot.uniqueVisitors, snapshot.goal)} max={snapshot.goal} aria-label="Unique website visitors toward our community goal" aria-valuetext={`${number.format(snapshot.uniqueVisitors)} unique website visitors; goal ${number.format(snapshot.goal)}${stale ? "; last recorded update" : ""}`} aria-describedby={descriptionId} /> : <span className="ob-community-progress-placeholder" aria-hidden="true" />}
      </div>
      <div className="ob-community-invite"><p>{reachedGoal ? "10,000 reached. Let’s keep growing." : counted && snapshot ? "Thanks for being part of the start." : "Let’s grow local knowledge together."}</p><button type="button" className="ob-community-copy" onClick={invite} disabled={copyState === "copying"} aria-describedby={copyState === "copied" || copyState === "manual" ? copyMessageId : undefined}>{copyState === "copied" ? <Check size={13} /> : <Copy size={13} />}<span>{copyState === "copied" ? "Link copied" : copyState === "copying" ? "Copying…" : "Invite a friend"}</span></button></div>
    </div>
    <details className="ob-community-disclosure">
      <summary><span>How we count <ChevronDown size={12} aria-hidden="true" /></span><span className="ob-community-availability">{availability || (reachedGoal ? "A shared milestone." : "Every small beginning counts.")}</span></summary>
      <div className="ob-community-explanation" id={descriptionId} role="region" aria-label="How Openbookly counts website visitors" tabIndex={0}>
        <p>We count <strong>visitors to the Openbookly website by browser</strong>. “Here now” counts browsers active on Openbookly in the past 5 minutes{stale && snapshot ? ", as of the last update" : ""}.</p>
        <p>Each browser counts once toward 10,000. Repeat visits and extra tabs don’t advance the goal. Different devices or cleared cookies may count again, so the total is an approximate measure of our community. Known bots and our QA visits are excluded.</p>
        <p>{snapshot ? <>Counting began <time dateTime={snapshot.startedAt}>{displayDate(snapshot.startedAt)}</time>.</> : "Counting begins with this feature’s launch."} Earlier visits are not added. Everyone is welcome to explore, ask questions, and share a useful place.</p>
        {snapshot && <p className="ob-community-updated">{stale ? "Last recorded update" : "Updated"}: <time dateTime={snapshot.asOf}>{displayDate(snapshot.asOf, true)}</time>.</p>}
      </div>
    </details>
    <div className="ob-community-copy-feedback" id={copyMessageId} role="status" aria-live="polite">{copyState === "copied" && <span><Check size={13} aria-hidden="true" />Openbookly’s link is copied. Share it whenever you like.</span>}{copyState === "manual" && <label><span><Link2 size={13} aria-hidden="true" />Copy this link to invite someone:</span><input aria-label="Openbookly invitation link" value={COMMUNITY_LINK} readOnly onFocus={event => event.currentTarget.select()} /></label>}</div>
  </section>;
}
