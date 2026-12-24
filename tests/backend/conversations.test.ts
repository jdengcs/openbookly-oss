import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ db: vi.fn(), limit: vi.fn(), user: vi.fn(), client: vi.fn(), owner: vi.fn(), requireUser: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({ getDb: mocks.db, consumeLimit: mocks.limit }));
vi.mock("@/lib/server/auth", () => ({ createAuthClient: mocks.client, verifiedAuthUser: mocks.user }));
vi.mock("@/lib/server/businesses", () => ({ ownedBusiness: mocks.owner, requireUser: mocks.requireUser }));
import { activitySchema, contactFor, conversationDto, decodeInboxCursor, encodeInboxCursor, followUpSchema, messagesDto, ownerConversationDetail, ownerFollowUpStatus, recordActivity, safeStoredReply, saveFollowUp, serverHistory, visitorCapability, visitorConversation, visitorConversationDetail } from "../../lib/server/conversations";
import { POST as followUpPost } from "../../app/api/conversations/[id]/follow-up/route";
const id = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const cookieToken = "a".repeat(43);
function chain(data: unknown) {
  const value = { data, error: null };
  const query = { select: vi.fn(), eq: vi.fn(), gt: vi.fn(), order: vi.fn(), limit: vi.fn(), insert: vi.fn(), maybeSingle: vi.fn().mockResolvedValue(value), then: (resolve: (value: unknown) => unknown) => Promise.resolve(value).then(resolve) };
  for (const fn of [query.select, query.eq, query.gt, query.order, query.limit, query.insert]) fn.mockReturnValue(query);
  return query;
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("RATE_LIMIT_SALT", "test-only-key");
  mocks.limit.mockResolvedValue(undefined); mocks.client.mockResolvedValue({});
  mocks.requireUser.mockResolvedValue({ id: "owner" }); mocks.owner.mockResolvedValue({ id, place_id: "google:business" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("private anonymous capability", () => {
  it("creates an HttpOnly host-only production cookie and hashes the random token", () => {
    vi.stubEnv("NODE_ENV", "production");
    const first = visitorCapability(new Request("https://openbookly.com"), true);
    const second = visitorCapability(new Request("https://openbookly.com"), true);
    expect(first.setCookie).toMatch(/^__Host-openbookly-visitor=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000; Secure$/);
    expect(first.setCookie).not.toContain("Domain="); expect(first.hash).toMatch(/^[a-f0-9]{64}$/); expect(first.hash).not.toEqual(second.hash);
    const request = new Request("https://openbookly.com", { headers: { cookie: first.setCookie!.split(";")[0] } });
    expect(visitorCapability(request)).toEqual({ hash: first.hash }); expect(first.setCookie).not.toContain(first.hash);
  });
  it("rejects absent, short and duplicate capabilities instead of trusting cookie ordering", () => {
    for (const cookie of ["", "openbookly-visitor=attacker", `openbookly-visitor=${cookieToken}; openbookly-visitor=${cookieToken}`]) {
      expect(() => visitorCapability(new Request("http://localhost", { headers: { cookie } }))).toThrow(expect.objectContaining({ code: "conversation_not_found" }));
    }
  });
  it("requires conversation ID, visitor hash, canonical place and retention cutoff in public reads", async () => {
    const query = chain(null); mocks.db.mockReturnValue({ from: vi.fn().mockReturnValue(query) });
    await expect(visitorConversation(id, "hash", "google:business")).rejects.toMatchObject({ status: 404 });
    expect(query.eq.mock.calls).toEqual([["id", id], ["visitor_hash", "hash"], ["place_id", "google:business"]]);
    expect(query.gt.mock.calls[0][0]).toBe("created_at");
    expect(query.select.mock.calls[0][0]).not.toContain("visitor_hash");
  });
});

describe("explicit separate contact consent", () => {
  it("accepts bounded multiline plain-text details while rejecting controls and non-text values", () => {
    const base = { source: "manual", email: "person@example.invalid", consent: true, consentVersion: "2026-09-13" };
    expect(followUpSchema.parse({ ...base, details: "  Call after 5.\r\nTwo rooms.\tThanks. " }).details).toBe("Call after 5.\nTwo rooms.\tThanks.");
    expect(followUpSchema.safeParse({ ...base, details: "x".repeat(2000) }).success).toBe(true);
    for (const details of ["x".repeat(2001), "hidden\u0000", "hidden\u0007", "hidden\u007f", {}, 5]) {
      expect(followUpSchema.safeParse({ ...base, details }).success).toBe(false);
    }
  });
  it("requires affirmative versioned consent and at least one bounded contact", () => {
    const base = { source: "manual", email: "person@example.invalid", consent: true, consentVersion: "2026-09-13" };
    expect(followUpSchema.safeParse(base).success).toBe(true);
    for (const patch of [{ consent: false }, { consentVersion: "old" }, { email: "" }, { email: "not-email" }, { name: "a".repeat(121) }, { phone: "a".repeat(51) }, { name: "test\nInjected" }, { ownerId: "other" }]) expect(followUpSchema.safeParse({ ...base, ...patch }).success).toBe(false);
    expect(followUpSchema.safeParse({ source: "manual", phone: "+1 415 555 0100", consent: true, consentVersion: "2026-09-13" }).success).toBe(true);
  });
  it("manual contact does not read or silently adopt the signed-in account", async () => {
    const input = followUpSchema.parse({ source: "manual", name: "Visitor", email: "manual@example.invalid", consent: true, consentVersion: "2026-09-13" });
    expect(await contactFor(input)).toEqual({ name: "Visitor", email: "manual@example.invalid", phone: null, source: "manual" });
    expect(mocks.client).not.toHaveBeenCalled(); expect(mocks.user).not.toHaveBeenCalled();
  });
  it("reverifies the selected profile, rejects swapped/unconfirmed identities and never accepts a supplied email override", async () => {
    const body = { source: "profile", expectedEmail: "selected@example.invalid", consent: true, consentVersion: "2026-09-13" };
    const input = followUpSchema.parse(body);
    expect(followUpSchema.safeParse({ ...body, email: "forged@example.invalid" }).success).toBe(false);
    mocks.user.mockResolvedValueOnce({ email: "selected@example.invalid", emailVerified: false });
    await expect(contactFor(input)).rejects.toMatchObject({ code: "verified_profile_required" });
    mocks.user.mockResolvedValueOnce({ email: "changed@example.invalid", emailVerified: true });
    await expect(contactFor(input)).rejects.toMatchObject({ code: "profile_changed" });
    mocks.user.mockResolvedValueOnce({ email: "Selected@example.invalid", emailVerified: true });
    expect(await contactFor(input)).toMatchObject({ email: "Selected@example.invalid", source: "profile" });
    expect(mocks.user).toHaveBeenCalledTimes(3);
  });
});

describe("private follow-up details persistence", () => {
  const row = { id, conversation_id: id, status: "requested", name: "Visitor", email: "person@example.invalid", phone: null, details: "Call after 5.\nTwo rooms.", source: "manual", consent_version: "2026-09-13", consent_at: "2026-09-13T18:00:00Z", created_at: "2026-09-13T18:00:00Z", updated_at: "2026-09-13T18:00:00Z" };
  const body = { source: "manual", email: "person@example.invalid", consent: true, consentVersion: "2026-09-13" };
  const request = () => new Request("http://localhost:3000", { headers: { cookie: `openbookly-visitor=${cookieToken}` } });
  it("passes explicit details, preserves legacy omission, and supports deliberate clearing", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: row, error: null });
    mocks.db.mockReturnValue({ from: vi.fn().mockReturnValue(chain({ id, place_id: "google:business" })), rpc });
    for (const [patch, expected] of [[{ details: " Call after 5.\r\nTwo rooms. " }, row.details], [{}, null], [{ details: " " }, ""]] as const) {
      const result = await saveFollowUp(request(), id, followUpSchema.parse({ ...body, ...patch }));
      expect(rpc).toHaveBeenLastCalledWith("save_conversation_followup_details", expect.objectContaining({ p_conversation_id: id, p_visitor_hash: visitorCapability(request()).hash, p_details: expected }));
      expect(result.followUp.details).toBe(row.details);
    }
    expect(mocks.user).not.toHaveBeenCalled();
  });
  it("returns details to the matching visitor and owner, with authorization checked before private reads", async () => {
    const queries = { conversations: chain({ id, place_id: "google:business" }), conversation_turns: chain([]), conversation_followups: chain({ ...row, private_extra: "not public" }) };
    const from = vi.fn((table: keyof typeof queries) => queries[table]); mocks.db.mockReturnValue({ from });
    expect((await visitorConversationDetail(request(), id)).followUp?.details).toBe(row.details);
    expect(queries.conversations.eq).toHaveBeenCalledWith("visitor_hash", visitorCapability(request()).hash);
    expect((await ownerConversationDetail(id, id)).followUp?.details).toBe(row.details);
    expect(mocks.owner).toHaveBeenCalledWith(id, "owner");
    expect(JSON.stringify((await ownerConversationDetail(id, id)).followUp)).not.toContain("private_extra");
    from.mockClear(); queries.conversations.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(visitorConversationDetail(request(), id)).rejects.toMatchObject({ status: 404 });
    expect(from.mock.calls).toEqual([["conversations"]]);
  });
  it("does not report a save when private storage fails", async () => {
    mocks.db.mockReturnValue({ from: vi.fn().mockReturnValue(chain({ id, place_id: "google:business" })), rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "storage_failed" } }) });
    await expect(saveFollowUp(request(), id, followUpSchema.parse({ ...body, details: row.details }))).rejects.toMatchObject({ code: "storage_failed" });
  });
  it("accepts a full Unicode request above the previous body limit and blocks oversized or unconsented input before storage", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    const rpc = vi.fn().mockResolvedValue({ data: row, error: null });
    mocks.db.mockReturnValue({ from: vi.fn().mockReturnValue(chain({ id, place_id: "google:business" })), rpc });
    const post = (patch: object) => followUpPost(new Request(`http://localhost:3000/api/conversations/${id}/follow-up`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie: `openbookly-visitor=${cookieToken}` }, body: JSON.stringify({ ...body, ...patch }) }), { params: Promise.resolve({ id }) });
    expect((await post({ details: "好".repeat(2000) })).status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect((await post({ details: "x".repeat(2001) })).status).toBe(400);
    expect((await post({ details: row.details, consent: false })).status).toBe(400);
    expect((await post({ details: "x".repeat(17000) })).status).toBe(413);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe("server transcript and safe projections", () => {
  it("restores legacy answers without document sources for visitors and retains those sources for the authorized owner", async () => {
    const reply = { answer: "  Contact the business.\n", grounding: "business" as const, sources: [{ id: "private-document-id", title: "Internal quote rate" }], lookup: "web" as const, webSources: [{ url: "https://example.com", title: "Business website", startIndex: 2, endIndex: 9 }] };
    const turn = { id, request_id: requestId, user_message: "How can I get in touch?", status: "completed" as const, reply, error_code: null, created_at: "2026-09-13T18:00:00Z", completed_at: "2026-09-13T18:00:01Z" };
    const queries = { conversations: chain({ id, place_id: "google:business" }), conversation_turns: chain([turn]), conversation_followups: chain(null) };
    mocks.db.mockReturnValue({ from: vi.fn((table: keyof typeof queries) => queries[table]) });
    const request = new Request("http://localhost:3000", { headers: { cookie: `openbookly-visitor=${cookieToken}` } });
    const visitor = await visitorConversationDetail(request, id);
    const expectedAnswer = { id: `${requestId}:assistant`, requestId, role: "assistant", content: reply.answer, createdAt: turn.completed_at, status: "completed", grounding: "business", lookup: "web", webSources: reply.webSources };
    expect(visitor.messages[1]).toEqual(expectedAnswer);
    expect(JSON.stringify(visitor)).not.toContain("private-document-id");
    expect(JSON.stringify(visitor)).not.toContain("Internal quote rate");
    const owner = await ownerConversationDetail(id, id);
    expect(owner.messages[1]).toEqual({ ...expectedAnswer, sources: reply.sources });
    expect(mocks.owner).toHaveBeenCalledWith(id, "owner");
    expect(reply.sources).toEqual([{ id: "private-document-id", title: "Internal quote rate" }]);
  });
  it("keeps failed turns visible without fabricating an assistant response or exposing private row fields", () => {
    const rows = [{ id, request_id: requestId, user_message: "Question", status: "failed" as const, reply: null, error_code: "moderation_blocked", created_at: new Date().toISOString(), completed_at: null, visitor_hash: "private", email: "contact@example.invalid" }];
    const messages = messagesDto(rows);
    expect(messages).toHaveLength(1); expect(messages[0]).toMatchObject({ role: "user", status: "failed", errorCode: "moderation_blocked", requestId });
    expect(JSON.stringify(messages)).not.toMatch(/private|contact@example/);
  });
  it("marks a timed out processing attempt failed for consumer and owner resume", () => {
    expect(messagesDto([{ id, request_id: requestId, user_message: "Question", status: "processing", reply: null, error_code: null, created_at: new Date(Date.now() - 91_000).toISOString(), completed_at: null }])[0]).toMatchObject({ status: "failed", errorCode: "answer_interrupted" });
  });
  it("retains safe web provenance in saved replies while rejecting executable URLs and oversized data", () => {
    const reply = { answer: "A sourced answer", grounding: "general", sources: [], lookup: "web", webSources: [{ url: "https://example.com", title: "Website", startIndex: 0, endIndex: 4 }] };
    expect(safeStoredReply(reply)).toEqual(reply);
    expect(() => safeStoredReply({ ...reply, webSources: [{ ...reply.webSources[0], url: "javascript:alert(1)" }] })).toThrow();
    expect(() => safeStoredReply({ ...reply, answer: "a".repeat(8001) })).toThrow();
    expect(() => safeStoredReply({ ...reply, contact: "private@example.invalid" })).toThrow();
  });
  it("uses only completed saved pairs plus the current question and never loads the contact table for AI", async () => {
    const base = { id, created_at: new Date().toISOString(), completed_at: new Date().toISOString(), error_code: null };
    const rows = [
      { ...base, request_id: "previous", user_message: "Previous", status: "completed", reply: { answer: "Saved answer", grounding: "general", sources: [] } },
      { ...base, request_id: "failed", user_message: "Blocked instruction", status: "failed", reply: null },
      { ...base, request_id: requestId, user_message: "Current", status: "processing", reply: null },
    ];
    const from = vi.fn().mockReturnValue(chain(rows)); mocks.db.mockReturnValue({ from });
    expect(await serverHistory(id, requestId)).toEqual([{ role: "user", content: "Previous" }, { role: "assistant", content: "Saved answer" }, { role: "user", content: "Current" }]);
    expect(from.mock.calls).toEqual([["conversation_turns"]]);
  });
  it("does not project capability hashes or arbitrary row fields into an owner summary", () => {
    const row = { id, place_id: "google:business", created_at: "now", updated_at: "now", message_count: 1, last_message_preview: "Question", follow_up_status: null, visitor_hash: "secret" };
    expect(JSON.stringify(conversationDto(row))).not.toContain("secret");
  });
});

describe("owner inbox and activity boundaries", () => {
  it("signs pagination and rejects tampering or cross-business/cross-filter cursors", () => {
    const value = { placeId: "google:business", kind: "conversations" as const, date: new Date().toISOString(), id };
    const cursor = encodeInboxCursor(value);
    expect(decodeInboxCursor(cursor, value.placeId, value.kind)).toEqual(value);
    const precise = { ...value, date: "2026-09-13T17:00:00.123456+00:00" };
    expect(decodeInboxCursor(encodeInboxCursor(precise), value.placeId, value.kind)?.date).toBe(precise.date);
    expect(() => decodeInboxCursor(`${cursor.slice(0, -1)}x`, value.placeId, value.kind)).toThrow();
    expect(() => decodeInboxCursor(cursor, "google:other", value.kind)).toThrow();
    expect(() => decodeInboxCursor(cursor, value.placeId, "activity")).toThrow();
    const injected = encodeInboxCursor({ ...value, date: "2026-01-01),id.neq.0" });
    expect(() => decodeInboxCursor(injected, value.placeId, value.kind)).toThrow();
  });
  it("refuses another business's conversation before loading transcript or contacts", async () => {
    const from = vi.fn().mockReturnValue(chain(null)); mocks.db.mockReturnValue({ from });
    await expect(ownerConversationDetail(id, requestId)).rejects.toMatchObject({ status: 404 });
    expect(mocks.requireUser).toHaveBeenCalledWith(true); expect(mocks.owner).toHaveBeenCalledWith(id, "owner");
    expect(from.mock.calls).toEqual([["conversations"]]);
    expect(from.mock.results[0].value.eq.mock.calls).toEqual([["id", requestId], ["place_id", "google:business"]]);
  });
  it("rechecks both owner and canonical conversation when changing status", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { id, conversation_id: requestId, status: "closed" }, error: null });
    mocks.db.mockReturnValue({ from: vi.fn().mockReturnValue(chain({ id: requestId, place_id: "google:business" })), rpc });
    await ownerFollowUpStatus(id, requestId, "closed");
    expect(rpc).toHaveBeenCalledWith("update_followup_status", { p_business_id: id, p_owner_id: "owner", p_conversation_id: requestId, p_status: "closed" });
  });
  it("records only the allowlisted action and canonical place, ignoring tracking flags without storing identity", async () => {
    const query = chain(null); mocks.db.mockReturnValue({ from: vi.fn().mockReturnValue(query) });
    const request = new Request("https://openbookly.com", { headers: { cookie: `openbookly-visitor=${cookieToken}`, dnt: "1", "sec-gpc": "1" } });
    await recordActivity(request, activitySchema.parse({ placeId: "google:business", event: "directions_click" }));
    expect(query.insert).toHaveBeenCalledWith({ place_id: "google:business", event: "directions_click" });
    expect(mocks.limit).toHaveBeenCalledTimes(3); expect(mocks.user).not.toHaveBeenCalled();
    expect(activitySchema.safeParse({ placeId: "google:business", event: "private text" }).success).toBe(false);
    expect(activitySchema.safeParse({ placeId: "google:business", event: "chat_open", userId: "account" }).success).toBe(false);
  });
});
