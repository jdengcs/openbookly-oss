/** Public aggregates only. Browser identifiers never enter this DTO. */
export const COMMUNITY_GOAL = 10_000 as const;
export const WINDOW_SECONDS = 300;
export type CommunitySnapshot = {
  uniqueVisitors: number;
  hereNow: number;
  goal: typeof COMMUNITY_GOAL;
  startedAt: string;
  asOf: string;
};
export type CommunityPresenceReply =
  | { status: "pending"; retryAfterSeconds: number }
  | { status: "accepted"; snapshot: CommunitySnapshot };
