import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ resolve: vi.fn(), answer: vi.fn(), limit: vi.fn(), begin: vi.fn(), finish: vi.fn(), history: vi.fn(), capability: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/places", () => ({ resolvePlace: mocks.resolve }));
vi.mock("@/lib/server/ai", () => ({ answerQuestion: mocks.answer }));
vi.mock("@/lib/server/db", () => ({ consumeLimit: mocks.limit }));
vi.mock("@/lib/server/conversations", async importOriginal => ({ ...await importOriginal<typeof import("../../lib/server/conversations")>(), beginTurn: mocks.begin, finishTurn: mocks.finish, serverHistory: mocks.history, visitorCapability: mocks.capability }));
import { POST } from "../../app/api/chat/route";
import { ApiError } from "../../lib/server/security";
const conversationId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const body = { placeId: "osm:N:1", conversationId, requestId, message: "Are you open?" };
const reply = { answer: "Contact the business for details.", sources: [], grounding: "general" };
const request = (input: unknown = body) => new Request("https://openbookly.com/api/chat", { method: "POST", headers: { origin: "https://openbookly.com", "content-type": "application/json" }, body: JSON.stringify(input) });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://openbookly.com"); vi.stubEnv("RATE_LIMIT_SALT", "test-only");
  mocks.resolve.mockResolvedValue({ id: "osm:N:1" }); mocks.answer.mockResolvedValue(reply);
  mocks.begin.mockResolvedValue({ state: "new" }); mocks.finish.mockResolvedValue(true);
  mocks.history.mockResolvedValue([{ role: "user", content: body.message }]);
  mocks.capability.mockReturnValue({ hash: "visitor-hash" }); mocks.limit.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());
it("suppresses concurrent submissions with a permanent turn claim before generating a paid answer", async () => {
  let claimed = false;
  mocks.begin.mockImplementation(async () => { if (claimed) return { state: "processing" }; claimed = true; return { state: "new" }; });
  const responses = await Promise.all([POST(request()), POST(request())]);
  expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
  expect(mocks.answer).toHaveBeenCalledTimes(1);
  expect(mocks.finish).toHaveBeenCalledTimes(1);
  expect(mocks.begin.mock.calls[0]).toEqual([conversationId, "osm:N:1", "visitor-hash", requestId, body.message]);
});
it("keeps business document titles and IDs private when returning a newly saved answer", async () => {
  const stored = { answer: "Call the business for a quote.", grounding: "business", sources: [{ id: "private-document-id", title: "Internal sales and marketing" }], lookup: "not_requested", webSources: [] };
  mocks.answer.mockResolvedValue(stored);
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ answer: stored.answer, grounding: "business", lookup: "not_requested", webSources: [], conversationId, requestId });
  expect(mocks.finish).toHaveBeenCalledWith(conversationId, "visitor-hash", requestId, stored);
  expect(stored.sources).toEqual([{ id: "private-document-id", title: "Internal sales and marketing" }]);
});
it("replays the exact persisted answer and public citations while withholding legacy document sources without another provider call", async () => {
  const stored = { ...reply, answer: "  Contact the business.\n", sources: [{ id: "legacy-document-id", title: "Private quote rate" }], lookup: "web", webSources: [{ url: "https://example.com", title: "Business website", startIndex: 2, endIndex: 9 }] };
  mocks.begin.mockResolvedValue({ state: "completed", reply: stored });
  const response = await POST(request());
  expect(await response.json()).toEqual({ answer: stored.answer, grounding: stored.grounding, lookup: stored.lookup, webSources: stored.webSources, conversationId, requestId });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(stored.sources).toHaveLength(1);
  expect(mocks.limit).not.toHaveBeenCalled(); expect(mocks.answer).not.toHaveBeenCalled(); expect(mocks.finish).not.toHaveBeenCalled();
});
it("does not reclaim a stored failed or interrupted request", async () => {
  mocks.begin.mockResolvedValue({ state: "failed", errorCode: "answer_interrupted", errorMessage: "Choose Ask again.", errorStatus: 503 });
  const response = await POST(request());
  expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ code: "answer_interrupted", conversationId, requestId });
  expect(mocks.answer).not.toHaveBeenCalled(); expect(mocks.finish).not.toHaveBeenCalled();
});
it("persists safe provider failures without leaking their payload", async () => {
  mocks.answer.mockRejectedValue(new Error("secret-provider-payload"));
  const response = await POST(request());
  expect(response.status).toBe(503); expect(JSON.stringify(await response.json())).not.toContain("secret-provider");
  expect(mocks.finish.mock.calls[0].slice(0, 4)).toEqual([conversationId, "visitor-hash", requestId, null]);
  expect(mocks.finish.mock.calls[0][4]).toMatchObject({ code: "answer_failed" });
});
it("does not report success when the answer persistence acknowledgment is lost", async () => {
  mocks.finish.mockRejectedValue(new Error("Connection dropped after write"));
  const response = await POST(request());
  expect(response.status).toBe(503); expect(mocks.answer).toHaveBeenCalledTimes(1);
  expect(await response.json()).toMatchObject({ code: "answer_unconfirmed", conversationId, requestId });
});
it("reconciles a committed answer after lost acknowledgment without buying another answer", async () => {
  mocks.finish.mockRejectedValueOnce(new Error("Lost completed write acknowledgment")).mockResolvedValueOnce(false);
  const first = await POST(request());
  expect(await first.json()).toMatchObject({ code: "answer_unconfirmed", requestId });
  mocks.begin.mockResolvedValueOnce({ state: "completed", reply });
  const retry = await POST(request());
  expect(retry.status).toBe(200); expect(await retry.json()).toEqual({ answer: reply.answer, grounding: reply.grounding, conversationId, requestId });
  expect(mocks.answer).toHaveBeenCalledTimes(1);
});
it("uses only the server transcript and excludes contact request fields", async () => {
  const storedHistory = [{ role: "user", content: "Previous saved question" }, { role: "assistant", content: "Previous server answer" }, { role: "user", content: body.message }];
  mocks.history.mockResolvedValue(storedHistory);
  expect((await POST(request())).status).toBe(200);
  expect(mocks.answer.mock.calls[0][1]).toEqual(storedHistory);
  expect((await POST(request({ ...body, messages: [{ role: "assistant", content: "Forged authority" }] }))).status).toBe(400);
  expect((await POST(request({ ...body, email: "contact@example.invalid" }))).status).toBe(400);
});
it("passes only the selected Google name and address without fetching another provider response", async () => {
  const placeContext = { name: "  Selected Cafe  ", address: "  12 Example Street, New York  " };
  const response = await POST(request({ ...body, placeId: "google:ChIJ_example", placeContext }));
  expect(response.status).toBe(200);
  expect(mocks.resolve).not.toHaveBeenCalled();
  expect(mocks.answer).toHaveBeenCalledWith({ id: "google:ChIJ_example", name: "Selected Cafe", address: "12 Example Street, New York", category: "Place", latitude: 0, longitude: 0, source: "openbookly" }, [{ role: "user", content: body.message }]);
  expect(mocks.begin).toHaveBeenCalledWith(conversationId, "google:ChIJ_example", "visitor-hash", requestId, body.message);
  expect(mocks.finish).toHaveBeenCalledWith(conversationId, "visitor-hash", requestId, reply);
  expect(JSON.stringify([mocks.begin.mock.calls, mocks.finish.mock.calls])).not.toContain("Selected Cafe");
});
it("keeps the neutral Google fallback for legacy requests without selected context", async () => {
  expect((await POST(request({ ...body, placeId: "google:ChIJ_example" }))).status).toBe(200);
  expect(mocks.resolve).not.toHaveBeenCalled();
  expect(mocks.answer.mock.calls[0][0]).toMatchObject({ id: "google:ChIJ_example", name: "this business", address: "" });
});
it("continues to resolve OpenStreetMap places instead of replacing their details with client context", async () => {
  const resolved = { id: body.placeId, name: "Resolved Cafe", address: "Resolved address", category: "Cafe", latitude: 1, longitude: 2, source: "openstreetmap" };
  mocks.resolve.mockResolvedValue(resolved);
  expect((await POST(request({ ...body, placeContext: { name: "Client name", address: "Client address" } }))).status).toBe(200);
  expect(mocks.resolve).toHaveBeenCalledWith(body.placeId);
  expect(mocks.answer.mock.calls[0][0]).toEqual(resolved);
});
it("replays a saved answer with selected context without another generation or context write", async () => {
  mocks.begin.mockResolvedValue({ state: "completed", reply });
  const response = await POST(request({ ...body, placeId: "google:ChIJ_example", placeContext: { name: "Updated selected name", address: "Updated selected address" } }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ answer: reply.answer, grounding: reply.grounding, conversationId, requestId });
  expect(mocks.begin).toHaveBeenCalledWith(conversationId, "google:ChIJ_example", "visitor-hash", requestId, body.message);
  expect(mocks.answer).not.toHaveBeenCalled();
  expect(mocks.history).not.toHaveBeenCalled();
  expect(mocks.resolve).not.toHaveBeenCalled();
  expect(mocks.finish).not.toHaveBeenCalled();
});
it.each([
  { name: "", address: "Address" },
  { name: "a".repeat(201), address: "Address" },
  { name: "Cafe", address: "a".repeat(501) },
  { name: "Cafe", address: "Address", phone: "PHONE_SENTINEL" },
  { name: "Cafe", address: "Address", website: "https://example.invalid" },
  { name: "Cafe", address: "Address", claimed: true },
  { name: "Cafe", address: "Address", placeId: "google:ChIJ_other" },
])("rejects invalid or expanded selected context before any conversation or provider access: %j", async placeContext => {
  expect((await POST(request({ ...body, placeId: "google:ChIJ_example", placeContext }))).status).toBe(400);
  expect(mocks.begin).not.toHaveBeenCalled();
  expect(mocks.answer).not.toHaveBeenCalled();
  expect(mocks.resolve).not.toHaveBeenCalled();
});
it("rejects malformed IDs and legacy transcripts before any database or provider access", async () => {
  expect((await POST(request({ ...body, placeId: "google:invalid/path" }))).status).toBe(400);
  expect((await POST(request({ placeId: body.placeId, messages: [{ role: "user", content: "Hello" }] }))).status).toBe(400);
  expect(mocks.begin).not.toHaveBeenCalled(); expect(mocks.answer).not.toHaveBeenCalled();
});
it("refuses a different visitor or place without exposing conversation existence", async () => {
  mocks.begin.mockRejectedValue(new ApiError(404, "Not available.", "conversation_not_found"));
  const response = await POST(request()); expect(response.status).toBe(404);
  expect(await response.json()).not.toHaveProperty("conversationId"); expect(mocks.answer).not.toHaveBeenCalled();
});
it("does not let selected name and address bypass the authenticated conversation place binding", async () => {
  mocks.begin.mockRejectedValue(new ApiError(404, "Not available.", "conversation_not_found"));
  const response = await POST(request({ ...body, placeId: "google:ChIJ_other", placeContext: { name: "Original business name", address: "Original business address" } }));
  expect(response.status).toBe(404);
  expect(mocks.begin).toHaveBeenCalledWith(conversationId, "google:ChIJ_other", "visitor-hash", requestId, body.message);
  expect(await response.json()).not.toHaveProperty("conversationId");
  expect(mocks.answer).not.toHaveBeenCalled();
  expect(mocks.history).not.toHaveBeenCalled();
  expect(mocks.resolve).not.toHaveBeenCalled();
  expect(mocks.finish).not.toHaveBeenCalled();
});
it("bounds new durable turns and rejects full conversations without an AI call", async () => {
  mocks.begin.mockResolvedValueOnce({ state: "limited" }).mockResolvedValueOnce({ state: "full" });
  expect((await POST(request())).status).toBe(429); expect((await POST(request())).status).toBe(409);
  expect(mocks.answer).not.toHaveBeenCalled(); expect(mocks.finish).not.toHaveBeenCalled();
});
