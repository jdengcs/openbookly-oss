import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { COMMUNITY_GOAL, type CommunityPresenceReply, type CommunitySnapshot } from "@/lib/community-types";
import { getDb, consumeLimit } from "./db";
import { ApiError } from "./security";

export const COMMUNITY_COOKIE = "__Host-openbookly-community";
export const QUALIFY_MILLISECONDS = 10_000;
export const COOKIE_LIFETIME_SECONDS = 365 * 86400;
const REFRESH_MILLISECONDS = 7 * 86400_000;
const BOT = /bot\b|crawler|spider|HeadlessChrome|Playwright|Puppeteer|Selenium|Lighthouse|PageSpeed|facebookexternalhit|Slackbot|Discordbot|Twitterbot|WhatsApp|TelegramBot|ChatGPT-User|Claude-Web|GPTBot|curl\b|wget\b|python-requests|python-httpx|Go-http-client|undici|node-fetch|axios|PostmanRuntime|vercel-screenshot|Prerender/i;

export function excludedCommunityRequest(request: Request): boolean {
  if (process.env.NODE_ENV !== "production" || process.env.VERCEL_ENV !== "production" || process.env.VERCEL !== "1") return true;
  const agent = request.headers.get("user-agent") || "";
  return request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1" || !agent || agent.length > 1024 || BOT.test(agent);
}
function secret() {
  const value = process.env.COMMUNITY_COOKIE_SECRET;
  if (!value || Buffer.byteLength(value, "utf8") < 32) throw new ApiError(503, "Community counting is being connected. Please try again later.", "community_unavailable");
  return value;
}
function sign(purpose: string, value: string) { return createHmac("sha256", secret()).update(`${purpose}:${value}`).digest(); }
export function communityVisitorHash(identity: string): string { return sign("community-identity-v1", identity).toString("hex"); }
export type CommunityIdentity = { identity: string; issuedAt: number };
export function signedCommunityCookie(value: CommunityIdentity): string {
  const payload = `v1.${value.identity}.${value.issuedAt}`;
  return `${payload}.${sign("community-cookie-v1", payload).toString("base64url")}`;
}
export function parseCommunityCookie(request: Request, now = Date.now()): CommunityIdentity | null {
  const entries = (request.headers.get("cookie") || "").split(";").map(value => value.trim()).filter(value => value.startsWith(`${COMMUNITY_COOKIE}=`));
  if (entries.length !== 1) return null;
  const token = entries[0].slice(COMMUNITY_COOKIE.length + 1);
  if (token.length > 160) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1" || !/^[A-Za-z0-9_-]{43}$/.test(parts[1]) || !/^\d{13}$/.test(parts[2]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[3])) return null;
  const signature = Buffer.from(parts[3], "base64url");
  if (signature.length !== 32 || !timingSafeEqual(signature, sign("community-cookie-v1", parts.slice(0, 3).join(".")))) return null;
  const issuedAt = Number(parts[2]);
  if (!Number.isSafeInteger(issuedAt) || issuedAt > now + 1000 || now - issuedAt > COOKIE_LIFETIME_SECONDS * 1000) return null;
  return { identity: parts[1], issuedAt };
}
function cookieHeader(value: CommunityIdentity) {
  return `${COMMUNITY_COOKIE}=${signedCommunityCookie(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${COOKIE_LIFETIME_SECONDS}`;
}
/** Normalize only the trusted Vercel header. IPv6 address rotation within /64
 * shares an enrollment budget; mapped IPv4 is equivalent to ordinary IPv4. */
export function communityNetwork(address: string): string | null {
  if (isIP(address) === 4) return `v4:${address}`;
  if (isIP(address) !== 6 || address.includes("%")) return null;
  let expanded = address.toLowerCase();
  const v4 = expanded.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (v4) {
    const bytes = v4.split(".").map(Number);
    expanded = expanded.slice(0, -v4.length) + ((bytes[0] << 8) + bytes[1]).toString(16) + ":" + ((bytes[2] << 8) + bytes[3]).toString(16);
  }
  const [left, right] = expanded.split("::");
  const first = left ? left.split(":") : [];
  const last = right ? right.split(":") : [];
  const groups = right !== undefined ? [...first, ...Array(8 - first.length - last.length).fill("0"), ...last] : first;
  const words = groups.map(value => parseInt(value, 16));
  if (words.slice(0, 5).every(value => value === 0) && words[5] === 65535) return `v4:${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
  return `v6:${words.slice(0, 4).map(value => value.toString(16).padStart(4, "0")).join(":")}::/64`;
}
export function communityNetworkHash(request: Request): string {
  const address = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "";
  const network = process.env.VERCEL === "1" ? communityNetwork(address) : null;
  if (!network) throw new ApiError(503, "Community counting is temporarily unavailable.", "community_unavailable");
  return sign("community-network-v1", network).toString("hex");
}
const snapshotSchema = z.object({ uniqueVisitors: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), hereNow: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), goal: z.literal(COMMUNITY_GOAL), startedAt: z.iso.datetime({ offset: true }), asOf: z.iso.datetime({ offset: true }) }).strict().refine(value => value.hereNow <= value.uniqueVisitors && Date.parse(value.startedAt) <= Date.parse(value.asOf));
export function communitySnapshotDto(value: unknown): CommunitySnapshot {
  const parsed = snapshotSchema.safeParse(value);
  if (!parsed.success) throw new ApiError(503, "Community totals are temporarily unavailable.", "community_unavailable");
  return parsed.data;
}
export async function readCommunitySnapshot(): Promise<CommunitySnapshot> {
  const { data, error } = await getDb().rpc("community_snapshot");
  if (error) throw new ApiError(503, "Community totals are temporarily unavailable.", "community_unavailable");
  return communitySnapshotDto(data);
}
export async function registerCommunityPresence(request: Request): Promise<{ status: 200 | 202; body: CommunityPresenceReply; setCookie?: string }> {
  const now = Date.now();
  const networkHash = communityNetworkHash(request);
  const visitor = parseCommunityCookie(request, now);
  if (!visitor) {
    await consumeLimit(`community-issue-minute:${networkHash}`, 5, 60);
    await consumeLimit(`community-issue-hour:${networkHash}`, 10, 3600);
    await consumeLimit(`community-issue-day:${networkHash}`, 50, 86400);
    await consumeLimit("community-issue-global-day", 2000, 86400);
    // Start the delay after enrollment-throttle requests finish. Slow storage
    // must not make a newly delivered cookie immediately countable.
    const identity = { identity: randomBytes(32).toString("base64url"), issuedAt: Date.now() };
    return { status: 202, body: { status: "pending", retryAfterSeconds: 10 }, setCookie: cookieHeader(identity) };
  }
  if (now - visitor.issuedAt < QUALIFY_MILLISECONDS) return { status: 202, body: { status: "pending", retryAfterSeconds: Math.max(1, Math.ceil((QUALIFY_MILLISECONDS - (now - visitor.issuedAt)) / 1000)) } };
  await consumeLimit(`community-presence-minute:${networkHash}`, 120, 60);
  const { data, error } = await getDb().rpc("record_community_presence", { p_visitor_hash: communityVisitorHash(visitor.identity), p_network_hash: networkHash });
  if (error) throw new ApiError(503, "Community counting is temporarily unavailable.", "community_unavailable");
  if (data?.status === "limited") throw new ApiError(429, "Community counting has reached its request limit. Please try again later.", "rate_limited");
  if (data?.status !== "accepted") throw new ApiError(503, "Community counting is temporarily unavailable.", "community_unavailable");
  const snapshot = communitySnapshotDto(data.snapshot);
  return { status: 200, body: { status: "accepted", snapshot }, ...(now - visitor.issuedAt >= REFRESH_MILLISECONDS ? { setCookie: cookieHeader({ ...visitor, issuedAt: now }) } : {}) };
}
