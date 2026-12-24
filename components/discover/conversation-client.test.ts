import { afterEach, describe, expect, it, vi } from "vitest";
import { answerIsUnconfirmed, chatRequestBody, citedAnswer, ConversationError, conversationRequest, linkedText, prepareQuestion, safeWebSources, visibleMessages } from "./conversation-client";

afterEach(() => vi.unstubAllGlobals());

describe("consumer conversation boundaries", () => {
  it("discards internal document metadata from restored legacy answers while preserving public citations", () => {
    const webSources = [{ url: "https://example.com/", title: "Public website", startIndex: 0, endIndex: 6 }];
    const [message] = visibleMessages([{ id: "answer", role: "assistant", content: "Answer", createdAt: "", grounding: "business", sources: [{ id: "private-document", title: "INTERNAL_NOTE_SENTINEL" }], webSources }]);
    expect(message).not.toHaveProperty("sources");
    expect(message).toMatchObject({ content: "Answer", grounding: "business", webSources });
    expect(JSON.stringify(message)).not.toMatch(/private-document|INTERNAL_NOTE_SENTINEL/);
  });
  it("sends only one bounded question and stable request identity, without transcript or contacts", () => {
    const place = { id: "google:place", name: "Selected Cafe", address: "12 Main St", phone: "PHONE_SENTINEL", website: "https://private.example", isClaimed: true };
    const request = chatRequestBody(place, "conversation", "request", `  ${"a".repeat(2100)}  `);
    expect(request).toEqual({ placeId: "google:place", placeContext: { name: place.name, address: place.address }, conversationId: "conversation", requestId: "request", message: "a".repeat(2000) });
    expect(Object.keys(request).sort()).toEqual(["conversationId", "message", "placeContext", "placeId", "requestId"]);
  });
  it("keeps the generic question unchanged while using the current selection's identity", () => {
    const question = "What should I know before visiting?";
    const first = chatRequestBody({ id: "google:first", name: "First Cafe", address: "1 Main St" }, "first-conversation", "first-request", question);
    const second = chatRequestBody({ id: "google:second", name: "Second Cafe", address: "2 Main St" }, "second-conversation", "second-request", question);
    expect(first.message).toBe(question);
    expect(second).toEqual({ placeId: "google:second", placeContext: { name: "Second Cafe", address: "2 Main St" }, conversationId: "second-conversation", requestId: "second-request", message: question });
  });
  it("bounds selected identity before sending a request", () => {
    const request = chatRequestBody({ id: "google:place", name: ` ${"n".repeat(201)} `, address: ` ${"a".repeat(501)} ` }, "conversation", "request", "Hello");
    expect(request.placeContext).toEqual({ name: "n".repeat(200), address: "a".repeat(500) });
  });
  it("does not retry or convert a verified failure into a generated answer", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ error: "Still processing", code: "conversation_busy", requestId: "same-request" }, { status: 409 }));
    vi.stubGlobal("fetch", fetch);
    await expect(conversationRequest("/api/chat", new AbortController().signal, { requestId: "same-request" })).rejects.toMatchObject({ name: "Error", code: "conversation_busy", status: 409, requestId: "same-request" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: "same-origin", cache: "no-store" });
  });
  it("rejects stale completion even when a transport ignores cancellation", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async () => { controller.abort(); return Response.json({ followUp: { id: "saved" } }); }));
    await expect(conversationRequest("/api/conversations/id/follow-up", controller.signal, {})).rejects.toMatchObject({ name: "AbortError" });
  });
  it("keeps server failed and processing turns visible without treating them as answered", () => {
    expect(visibleMessages([
      { id: "1", requestId: "r1", role: "user", content: "First", createdAt: "", status: "failed" },
      { id: "2", requestId: "r2", role: "user", content: "Second", createdAt: "", status: "processing" },
      { id: "3", requestId: "r3", role: "user", content: "Third", createdAt: "", status: "completed" },
    ]).map(message => [message.content, message.answerStatus, message.requestId])).toEqual([["First", "failed", "r1"], ["Second", "pending", "r2"], ["Third", "received", "r3"]]);
  });
  it("checks an uncertain answer with the same request ID and no duplicate visible question", () => {
    const messages = [{ id: "visible", requestId: "original", role: "user" as const, content: "Are you open?", answerStatus: "pending" as const }];
    expect(prepareQuestion(messages, "Are you open?", "fresh", { requestId: "original", content: "Are you open?", uncertain: true })).toEqual({ requestId: "original", messages });
  });
  it("creates an explicit fresh attempt after confirmed failure while preserving the failed turn", () => {
    const failed = { id: "visible", requestId: "original", role: "user" as const, content: "Are you open?", answerStatus: "failed" as const };
    const next = prepareQuestion([failed], failed.content, "fresh", { requestId: "original", content: failed.content, uncertain: false });
    expect(next.requestId).toBe("fresh");
    expect(next.messages).toHaveLength(2);
    expect(next.messages[0]).toEqual(failed);
    expect(next.messages[1]).toMatchObject({ requestId: "fresh", answerStatus: "pending" });
  });
  it("reuses the original request when the server cannot confirm a database completion", () => {
    for (const cause of [new TypeError("Network failed"), new ConversationError("Preparing", "conversation_busy", 409), new ConversationError("Uncertain write", "answer_unconfirmed", 503)]) {
      const uncertain = answerIsUnconfirmed(cause);
      expect(uncertain).toBe(true);
      const attempt = prepareQuestion([], "Hours?", "new-id", { requestId: "original", content: "Hours?", uncertain });
      expect(attempt.requestId).toBe("original");
    }
    expect(answerIsUnconfirmed(new ConversationError("Failed", "answer_failed", 503))).toBe(false);
  });
  it("preserves a machine-readable confirmed failure for explicit fresh attempts", () => {
    const error = new ConversationError("Unavailable", "answer_unavailable", 503, "request");
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe("answer_unavailable");
  });
});

describe("online source citations", () => {
  it("rejects executable and credential-bearing links", () => {
    expect(safeWebSources([{ url: "javascript:alert(1)", title: "Bad" }, { url: "https://name:secret@example.com", title: "Bad" }, { url: "https://example.com/info", title: "Business info", startIndex: 0, endIndex: 5 }])).toEqual([{ url: "https://example.com/info", title: "Business info", startIndex: 0, endIndex: 5 }]);
  });
  it("adds sorted inline citation boundaries without modifying answer text", () => {
    const answer = "Open weekdays. Call ahead.";
    const sources = [{ url: "https://example.com/contact", title: "Contact", startIndex: 15, endIndex: answer.length }, { url: "https://example.com/hours", title: "Hours", startIndex: 0, endIndex: 14 }, { url: "https://example.com/invalid", title: "Invalid", startIndex: 0, endIndex: answer.length + 1 }];
    const parts = citedAnswer(answer, sources);
    expect(parts.map(part => part.text).join("")).toBe(answer);
    expect(parts[0].citations[0].title).toBe("Hours");
    expect(parts.flatMap(part => part.citations).map(source => source.title)).toEqual(["Hours", "Contact"]);
    // The out-of-bounds annotation is not attached to an unrelated sentence.
  });
  it("supports overlapping annotations while preserving literal untrusted text", () => {
    const answer = "<script>not HTML</script>";
    const source = { url: "https://example.com", title: "Source", startIndex: 0, endIndex: answer.length };
    const parts = citedAnswer(answer, [source, { ...source, startIndex: 5 }]);
    expect(parts).toHaveLength(1);
    expect(parts[0].text).toBe(answer);
    expect(parts[0].citations).toHaveLength(2);
  });
  it("renders observed Markdown web links without parsing untrusted HTML", () => {
    expect(linkedText("Check [Maps](https://www.google.com/maps?place_id=123). <script>plain text</script>")).toEqual([{ text: "Check " }, { text: "Maps", url: "https://www.google.com/maps?place_id=123" }, { text: ". <script>plain text</script>" }]);
    const unsafe = "[bad](javascript:alert(1)) [bad](https://name:secret@example.com/)";
    expect(linkedText(unsafe)).toEqual([{ text: unsafe }]);
  });
});
