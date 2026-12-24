import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { BusinessActivity, ChatMessage, ChatReply, ConversationMessage, ConversationSummary, FollowUp, FollowUpStatus, PublicChatReply } from "@/lib/types";
import { isPlaceId } from "@/lib/place-data";
import { followUpDetailsError, normalizeFollowUpDetails } from "@/lib/follow-up";
import { getDb, consumeLimit } from "./db";
import { ApiError, idSchema, placeIdSchema, requestFingerprint } from "./security";
import { ownedBusiness, requireUser } from "./businesses";
import { createAuthClient, verifiedAuthUser } from "./auth";

export const RETENTION_DAYS = 90;
export const conversationSchema = z.object({ placeId: placeIdSchema.refine(isPlaceId, "Choose a valid place.") }).strict();
export const activitySchema = conversationSchema.extend({ event: z.enum(["business_card_open", "chat_open", "directions_click", "business_website_click"]) }).strict();
const optionalContact = (max: number) => z.string().trim().max(max).refine(value => !/[\u0000-\u001f\u007f]/.test(value), "Remove unsupported characters.").optional();
const detailsSchema = z.string().transform(normalizeFollowUpDetails).superRefine((value, context) => {
  const message = followUpDetailsError(value);
  if (message) context.addIssue({ code: "custom", message });
}).optional();
const contactFields = { name: optionalContact(120), phone: optionalContact(50), details: detailsSchema, consent: z.literal(true), consentVersion: z.literal("2026-09-13") };
export const followUpSchema = z.discriminatedUnion("source", [
  z.object({ ...contactFields, source: z.literal("manual"), email: z.union([z.email().max(254), z.literal("")]).optional() }).strict(),
  z.object({ ...contactFields, source: z.literal("profile"), expectedEmail: z.email().max(254) }).strict(),
]).refine(value => value.source === "profile" || !!value.email || !!value.phone?.trim(), "Add an email address or phone number.");
export const followUpStatusSchema = z.object({ status: z.enum(["requested", "contacted", "closed"]) }).strict();
export type FollowUpInput = z.infer<typeof followUpSchema>;

type ConversationRow = { id: string; place_id: string; created_at: string; updated_at: string; message_count: number; last_message_preview: string; follow_up_status: FollowUpStatus | null };
type TurnRow = { id: string; request_id: string; user_message: string; status: "processing" | "completed" | "failed"; reply: ChatReply | null; error_code: string | null; created_at: string; completed_at: string | null };
type FollowUpRow = { id: string; conversation_id: string; status: FollowUpStatus; name: string; email: string | null; phone: string | null; details?: string; source: "manual" | "profile"; consent_version: "2026-09-13"; consent_at: string; created_at: string; updated_at: string };
export type BeginTurnResult = { state: "new" | "processing" | "completed" | "failed" | "full" | "limited"; reply?: ChatReply; errorCode?: string; errorMessage?: string; errorStatus?: number };
const conversationColumns = "id,place_id,created_at,updated_at,message_count,last_message_preview,follow_up_status";
const turnColumns = "id,request_id,user_message,status,reply,error_code,created_at,completed_at";
const followUpColumns = "id,conversation_id,status,name,email,phone,details,source,consent_version,consent_at,created_at,updated_at";
const cutoff = () => new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();

function signingKey() {
  const key = process.env.RATE_LIMIT_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new ApiError(503, "Conversations are waiting for secure storage setup.", "setup_required");
  return key;
}
function digest(purpose: string, value: string) { return createHmac("sha256", signingKey()).update(`${purpose}:${value}`).digest("hex"); }
export function visitorCookieName() { return process.env.NODE_ENV === "production" ? "__Host-openbookly-visitor" : "openbookly-visitor"; }
export function visitorCapability(request: Request, create = false): { hash: string; setCookie?: string } {
  const name = visitorCookieName();
  const matches = (request.headers.get("cookie") || "").split(";").map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
  // Reject duplicate cookies instead of letting path/domain ordering select an identity.
  const existing = matches.length === 1 ? matches[0].slice(name.length + 1) : "";
  if (/^[A-Za-z0-9_-]{43}$/.test(existing)) return { hash: digest("visitor", existing) };
  if (!create) throw new ApiError(404, "This conversation is no longer available in this browser. Start a new conversation.", "conversation_not_found");
  const token = randomBytes(32).toString("base64url");
  return { hash: digest("visitor", token), setCookie: `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${RETENTION_DAYS * 86400}${process.env.NODE_ENV === "production" ? "; Secure" : ""}` };
}
function databaseError(error: { code?: string } | null) {
  if (!error) return;
  if (error.code === "P0002") throw new ApiError(404, "This conversation is no longer available.", "conversation_not_found");
  if (error.code === "22023") throw new ApiError(409, "This request changed. Send a new question to continue.", "request_conflict");
  throw error;
}
export function conversationDto(row: ConversationRow): ConversationSummary {
  return { id: row.id, placeId: row.place_id, createdAt: row.created_at, updatedAt: row.updated_at, messageCount: row.message_count, lastMessagePreview: row.last_message_preview, followUpStatus: row.follow_up_status };
}
export function followUpDto(row: FollowUpRow): FollowUp {
  return { id: row.id, conversationId: row.conversation_id, status: row.status, name: row.name, email: row.email, phone: row.phone, details: row.details || "", source: row.source, consentVersion: row.consent_version, consentAt: row.consent_at, createdAt: row.created_at, updatedAt: row.updated_at };
}

export async function createConversation(request: Request, placeId: string) {
  const capability = visitorCapability(request, true);
  const fingerprint = requestFingerprint(request);
  await consumeLimit(`conversation-create-minute:${fingerprint}`, 5, 60);
  await consumeLimit(`conversation-create-day:${fingerprint}`, 20, 86400);
  await consumeLimit("conversation-create-global-day", 200, 86400);
  const { data, error } = await getDb().from("conversations").insert({ place_id: placeId, visitor_hash: capability.hash }).select("id").single();
  databaseError(error);
  if (!data) throw new ApiError(503, "We couldn’t start a conversation. Please try again.", "service_unavailable");
  return { conversationId: data.id as string, setCookie: capability.setCookie };
}
export async function visitorConversation(id: string, hash: string, placeId?: string): Promise<ConversationRow> {
  idSchema.parse(id);
  let query = getDb().from("conversations").select(conversationColumns).eq("id", id).eq("visitor_hash", hash).gt("created_at", cutoff());
  if (placeId) query = query.eq("place_id", placeId);
  const { data, error } = await query.maybeSingle();
  databaseError(error);
  if (!data) throw new ApiError(404, "This conversation is no longer available in this browser. Start a new conversation.", "conversation_not_found");
  return data as ConversationRow;
}
export async function beginTurn(conversationId: string, placeId: string, hash: string, requestId: string, message: string): Promise<BeginTurnResult> {
  const { data, error } = await getDb().rpc("begin_conversation_turn", { p_conversation_id: conversationId, p_place_id: placeId, p_visitor_hash: hash, p_request_id: requestId, p_message: message });
  databaseError(error);
  if (!data || !["new", "processing", "completed", "failed", "full", "limited"].includes(data.state)) throw new ApiError(503, "We couldn’t save this question. Please try again.", "service_unavailable");
  return data as BeginTurnResult;
}
export async function finishTurn(conversationId: string, hash: string, requestId: string, reply: ChatReply | null, error?: ApiError): Promise<boolean> {
  const result = await getDb().rpc("finish_conversation_turn", { p_conversation_id: conversationId, p_visitor_hash: hash, p_request_id: requestId, p_reply: reply,
    p_error_code: error?.code ?? null, p_error_message: error?.message ?? null, p_error_status: error?.status ?? null });
  databaseError(result.error);
  return result.data === true;
}
const webSourceSchema = z.object({ url: z.url().max(2048).refine(value => { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; }), title: z.string().max(300), startIndex: z.number().int().min(0).max(8000), endIndex: z.number().int().min(0).max(8000) }).strict();
const replySchema = z.object({
  answer: z.string().min(1).max(8000), grounding: z.enum(["business", "general"]),
  sources: z.array(z.object({ id: z.string().max(100), title: z.string().max(160) }).strict()).max(12),
  webSources: z.array(webSourceSchema).max(12).optional(), lookup: z.enum(["web", "unavailable", "not_requested"]).optional(),
}).strict();
export function safeStoredReply(value: unknown): ChatReply {
  const parsed = replySchema.parse(value);
  // Leave room for PostgreSQL JSONB whitespace expansion, not just wire bytes.
  if (Buffer.byteLength(JSON.stringify(parsed), "utf8") > 15_000) throw new ApiError(503, "This answer was too large to save. Please ask a shorter question.", "answer_too_large");
  return parsed;
}
/** Document titles and IDs belong to private storage and the owner inbox.
 * Select public fields explicitly so future internal metadata stays private. */
export function publicReply(reply: ChatReply): PublicChatReply {
  return { answer: reply.answer, grounding: reply.grounding,
    ...(reply.lookup !== undefined ? { lookup: reply.lookup } : {}),
    ...(reply.webSources !== undefined ? { webSources: reply.webSources } : {}),
  };
}
async function conversationTurns(id: string): Promise<TurnRow[]> {
  const { data, error } = await getDb().from("conversation_turns").select(turnColumns).eq("conversation_id", id).order("created_at").order("id").limit(30);
  databaseError(error);
  return (data ?? []) as TurnRow[];
}
export function messagesDto(turns: TurnRow[], audience: "visitor" | "owner" = "visitor"): ConversationMessage[] {
  return turns.flatMap(turn => {
    const stale = turn.status === "processing" && Date.now() - new Date(turn.created_at).getTime() >= 90_000;
    const user: ConversationMessage = { id: `${turn.request_id}:user`, requestId: turn.request_id, role: "user", content: turn.user_message, createdAt: turn.created_at, status: stale ? "failed" : turn.status, ...(stale || turn.error_code ? { errorCode: stale ? "answer_interrupted" : turn.error_code! } : {}) };
    if (turn.status !== "completed" || !turn.reply) return [user];
    const reply = safeStoredReply(turn.reply);
    return [user, { id: `${turn.request_id}:assistant`, requestId: turn.request_id, role: "assistant" as const, content: reply.answer, createdAt: turn.completed_at || turn.created_at, status: "completed" as const, ...replyMetadata(audience === "owner" ? reply : publicReply(reply)) }];
  });
}
function replyMetadata(reply: PublicChatReply | ChatReply) { const { answer: _answer, conversationId: _conversationId, requestId: _requestId, ...metadata } = reply; void _answer; void _conversationId; void _requestId; return metadata; }
export async function serverHistory(conversationId: string, currentRequestId: string): Promise<ChatMessage[]> {
  const turns = await conversationTurns(conversationId);
  const current = turns.find(turn => turn.request_id === currentRequestId && turn.status === "processing");
  if (!current) throw new ApiError(503, "This answer was interrupted. Choose Ask again to send a new request.", "answer_interrupted");
  const history: ChatMessage[] = [{ role: "user", content: current.user_message }];
  let size = current.user_message.length;
  // Only server-created completed pairs enter context. Follow-up contacts and
  // failed/moderated turns are never fetched into the model transcript.
  for (const turn of turns.filter(turn => turn.status === "completed" && turn.reply).reverse()) {
    const answer = turn.reply!.answer;
    if (history.length + 2 > 11 || size + turn.user_message.length + answer.length > 8000) break;
    history.unshift({ role: "user", content: turn.user_message }, { role: "assistant", content: answer });
    size += turn.user_message.length + answer.length;
  }
  return history;
}
async function followUpFor(id: string): Promise<FollowUp | null> {
  const { data, error } = await getDb().from("conversation_followups").select(followUpColumns).eq("conversation_id", id).maybeSingle();
  databaseError(error);
  return data ? followUpDto(data as FollowUpRow) : null;
}
export async function visitorConversationDetail(request: Request, id: string) {
  const { hash } = visitorCapability(request);
  await consumeLimit(`conversation-read:${hash}`, 60, 60);
  const conversation = await visitorConversation(id, hash);
  const [turns, followUp] = await Promise.all([conversationTurns(id), followUpFor(id)]);
  return { conversationId: id, placeId: conversation.place_id, messages: messagesDto(turns), followUp };
}
export async function contactFor(input: FollowUpInput): Promise<{ name: string; email: string | null; phone: string | null; source: "manual" | "profile" }> {
  let email: string | null = input.source === "manual" ? input.email || null : null;
  if (input.source === "profile") {
    const user = await verifiedAuthUser(await createAuthClient());
    if (!user?.email || !user.emailVerified) throw new ApiError(403, "Sign in with a verified email or enter your contact details.", "verified_profile_required");
    if (user.email.toLowerCase() !== input.expectedEmail.toLowerCase()) throw new ApiError(409, "Your signed-in account changed. Review your contact details before sending.", "profile_changed");
    email = user.email;
  }
  return { name: input.name || "", email, phone: input.phone || null, source: input.source };
}
export async function saveFollowUp(request: Request, id: string, input: FollowUpInput) {
  const { hash } = visitorCapability(request);
  const conversation = await visitorConversation(id, hash);
  const contact = await contactFor(input);
  await consumeLimit(`followup-minute:${requestFingerprint(request)}`, 5, 60);
  await consumeLimit(`followup-day:${hash}`, 5, 86400);
  await consumeLimit("followup-global-day", 200, 86400);
  // Check claim status before the write so a post-write lookup outage cannot
  // make a successfully stored request appear unsuccessful.
  const claim = await getDb().from("businesses").select("id").eq("place_id", conversation.place_id).maybeSingle();
  databaseError(claim.error);
  const { data, error } = await getDb().rpc("save_conversation_followup_details", { p_conversation_id: id, p_visitor_hash: hash, p_name: contact.name, p_email: contact.email, p_phone: contact.phone, p_source: contact.source, p_consent_version: input.consentVersion, p_details: input.details ?? null });
  databaseError(error);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new ApiError(503, "We couldn’t save your request. Please try again.", "service_unavailable");
  return { followUp: followUpDto(row as FollowUpRow), claimed: !!claim.data };
}

const cursorSchema = z.object({ placeId: z.string(), kind: z.enum(["conversations", "followup", "activity"]), date: z.iso.datetime({ offset: true }), id: z.string().uuid() }).strict();
type Cursor = z.infer<typeof cursorSchema>;
export function encodeInboxCursor(value: Cursor) { const payload = Buffer.from(JSON.stringify(value)).toString("base64url"); return `${payload}.${digest("inbox-cursor", payload)}`; }
export function decodeInboxCursor(value: string | null, placeId: string, kind: Cursor["kind"]): Cursor | null {
  if (!value) return null;
  if (value.length > 1000) throw new ApiError(400, "Choose a valid inbox page.", "invalid_cursor");
  const [payload, signature, extra] = value.split(".");
  if (!payload || !/^[a-f0-9]{64}$/.test(signature || "") || extra || !timingSafeEqual(Buffer.from(signature), Buffer.from(digest("inbox-cursor", payload)))) throw new ApiError(400, "Choose a valid inbox page.", "invalid_cursor");
  let parsed: Cursor;
  try { parsed = cursorSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))); }
  catch { throw new ApiError(400, "Choose a valid inbox page.", "invalid_cursor"); }
  if (parsed.placeId !== placeId || parsed.kind !== kind) throw new ApiError(400, "Choose a valid inbox page.", "invalid_cursor");
  // Zod's strict ISO grammar excludes filter syntax. Preserve PostgreSQL's
  // microseconds: converting through Date would truncate the page boundary
  // and silently omit records created within that same millisecond.
  return parsed;
}
async function ownerPlace(businessId: string) { const user = await requireUser(true); return { user, business: await ownedBusiness(businessId, user.id) }; }
async function ownerConversation(businessId: string, conversationId: string) {
  idSchema.parse(conversationId);
  const { user, business } = await ownerPlace(businessId);
  const { data, error } = await getDb().from("conversations").select(conversationColumns).eq("id", conversationId).eq("place_id", business.place_id).gt("created_at", cutoff()).maybeSingle();
  databaseError(error);
  if (!data) throw new ApiError(404, "This conversation was not found for your business.", "conversation_not_found");
  return { user, conversation: data as ConversationRow };
}
export async function ownerConversations(businessId: string, url: URL) {
  const { business } = await ownerPlace(businessId);
  const filter = z.enum(["all", "followup"]).parse(url.searchParams.get("filter") || "all");
  const kind = filter === "followup" ? "followup" : "conversations";
  const cursor = decodeInboxCursor(url.searchParams.get("cursor"), business.place_id, kind);
  let query = getDb().from("conversations").select(conversationColumns).eq("place_id", business.place_id).gt("created_at", cutoff());
  if (filter === "followup") query = query.not("follow_up_status", "is", null);
  else query = query.or("message_count.gt.0,follow_up_status.not.is.null");
  if (cursor) query = query.or(`created_at.lt.${cursor.date},and(created_at.eq.${cursor.date},id.lt.${cursor.id})`);
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(26);
  databaseError(error);
  const rows = (data || []) as ConversationRow[];
  const page = rows.slice(0, 25);
  const last = page.at(-1);
  return { conversations: page.map(conversationDto), nextCursor: rows.length > 25 && last ? encodeInboxCursor({ placeId: business.place_id, kind, date: last.created_at, id: last.id }) : null };
}
export async function ownerConversationDetail(businessId: string, conversationId: string) {
  const { conversation } = await ownerConversation(businessId, conversationId);
  const [turns, followUp] = await Promise.all([conversationTurns(conversationId), followUpFor(conversationId)]);
  return { conversation: conversationDto(conversation), messages: messagesDto(turns, "owner"), followUp };
}
export async function ownerFollowUpStatus(businessId: string, conversationId: string, status: FollowUpStatus) {
  const { user } = await ownerConversation(businessId, conversationId);
  const { data, error } = await getDb().rpc("update_followup_status", { p_business_id: businessId, p_owner_id: user.id, p_conversation_id: conversationId, p_status: status });
  databaseError(error);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new ApiError(404, "No contact request exists for this conversation.", "followup_not_found");
  return { followUp: followUpDto(row as FollowUpRow) };
}
export async function recordActivity(request: Request, input: z.infer<typeof activitySchema>) {
  const fingerprint = requestFingerprint(request);
  await consumeLimit(`business-activity-minute:${fingerprint}`, 60, 60);
  await consumeLimit(`business-activity-day:${fingerprint}`, 500, 86400);
  await consumeLimit("business-activity-global-day", 5000, 86400);
  const { error } = await getDb().from("business_activity").insert({ place_id: input.placeId, event: input.event });
  databaseError(error);
}
export async function ownerActivity(businessId: string, url: URL) {
  const { business } = await ownerPlace(businessId);
  const cursor = decodeInboxCursor(url.searchParams.get("cursor"), business.place_id, "activity");
  let query = getDb().from("business_activity").select("id,event,created_at").eq("place_id", business.place_id).gt("created_at", cutoff());
  if (cursor) query = query.or(`created_at.lt.${cursor.date},and(created_at.eq.${cursor.date},id.lt.${cursor.id})`);
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(26);
  databaseError(error);
  const rows = (data || []) as { id: string; event: BusinessActivity["event"]; created_at: string }[];
  const page = rows.slice(0, 25);
  const last = page.at(-1);
  return { events: page.map(row => ({ id: row.id, event: row.event, createdAt: row.created_at })), nextCursor: rows.length > 25 && last ? encodeInboxCursor({ placeId: business.place_id, kind: "activity", date: last.created_at, id: last.id }) : null };
}
