import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationMessage, ConversationSummary, FollowUp } from "@/lib/types";
import { FollowUpCard, TranscriptMessage } from "./conversation-detail";
import { ActivityItem, ConversationListItem, InboxEmpty } from "./inbox-panel";
import { appendInboxPage, contactHref, getConversation, hasContactConsent, inboxDate, inboxEndpoint, saveFollowUpStatus } from "./inbox-data";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

const conversation: ConversationSummary = { id: "conversation-a", placeId: "test:synthetic", createdAt: "2026-09-13T16:00:00Z", updatedAt: "2026-09-13T16:02:00Z", messageCount: 2, lastMessagePreview: "Do you offer an early appointment?", followUpStatus: "requested" };
const followUp: FollowUp = { id: "follow-up-a", conversationId: conversation.id, name: "Synthetic customer", email: "customer+qa@example.invalid", phone: "+1 (202) 555-0123", details: "Please call after 5.", source: "manual", consentAt: "2026-09-13T16:02:00Z", consentVersion: "2026-09-13", status: "requested", createdAt: "2026-09-13T16:02:00Z", updatedAt: "2026-09-13T16:02:00Z" };
const message: ConversationMessage = { id: "message-a", role: "assistant", content: "Please contact the business to confirm an appointment.", createdAt: "2026-09-13T16:01:00Z", grounding: "business", sources: [{ id: "note-a", title: "Appointments" }] };
const card = (value: FollowUp | null, saving: "requested" | "contacted" | "closed" | null = null) => renderToStaticMarkup(<FollowUpCard followUp={value} saving={saving} onStatusChange={() => {}} />);

describe("consented follow-up details", () => {
  it("shows supplied contact channels and timestamp only with valid explicit consent", () => {
    const html = card(followUp);
    expect(html).toContain("Synthetic customer");
    expect(html).toContain("mailto:customer%2Bqa@example.invalid");
    expect(html).toContain("tel:+12025550123");
    expect(html).toContain(`dateTime="${followUp.consentAt}"`);
    expect(html).toContain("This customer agreed to share these details");
    expect(html).toContain("Openbookly does not send a message to the customer");
  });
  it.each([null, { ...followUp, consentAt: "" }, { ...followUp, consentAt: "invalid" }, { ...followUp, consentVersion: "unsupported" as FollowUp["consentVersion"] }])("withholds all identity and contact controls without recognized consent: %j", value => {
    const html = card(value);
    expect(html).toContain("No consented contact details shared");
    expect(html).not.toContain("Synthetic customer");
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("tel:");
    expect(html).not.toContain("Mark contacted");
    expect(html).not.toContain("Please call after 5.");
  });
  it("shows request details as inert multiline text and omits empty details", () => {
    const html = card({ ...followUp, details: 'Call after 5.\n<script>alert("x")</script>\n[link](https://example.invalid)' });
    expect(html).toContain("Follow-up details");
    expect(html).toContain("Call after 5.\n&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="https://example.invalid"');
    expect(card({ ...followUp, details: "" })).not.toContain("ob-followup-details");
  });
  it("disables every status action while a save is pending without showing an invented success", () => {
    const html = card(followUp, "contacted");
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).toContain("Requested");
    expect(html).not.toContain("Status saved");
  });
  it("renders authoritative closed status with a reopen control", () => {
    const html = card({ ...followUp, status: "closed" });
    expect(html).toContain("Closed");
    expect(html).toContain("Reopen request");
    expect(html).not.toContain("Close request</button>");
  });
  it("keeps malformed contact values readable without turning them into unsafe links", () => {
    const html = card({ ...followUp, email: "javascript:alert(1)", phone: "https://example.invalid" });
    expect(html).toContain("javascript:alert(1)");
    expect(html).not.toContain("href=");
  });
});

describe("transcripts and anonymous activity", () => {
  it("renders untrusted messages and source names as plain text", () => {
    const html = renderToStaticMarkup(<TranscriptMessage message={{ ...message, content: '<script>alert("x")</script>\n**not interpreted**', sources: [{ id: "x", title: '<img src=x onerror="alert(1)">' }] }} />);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("**not interpreted**");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<a ");
  });
  it("distinguishes business-grounded and general answers without implying verification", () => {
    expect(renderToStaticMarkup(<TranscriptMessage message={message} />)).toContain("Based on your business knowledge");
    const general = renderToStaticMarkup(<TranscriptMessage message={{ ...message, grounding: "general", sources: [] }} />);
    expect(general).toContain("General AI answer");
    expect(general).not.toContain("Appointments");
    expect(general).not.toContain("verified");
  });
  it("keeps online citations clickable and rejects unsafe source protocols", () => {
    const html = renderToStaticMarkup(<TranscriptMessage message={{ ...message, grounding: "general", sources: [], webSources: [{ url: "https://example.invalid/appointments", title: "Public appointment information", startIndex: 0, endIndex: 6 }, { url: "javascript:alert(1)", title: "Unsafe link", startIndex: 0, endIndex: 6 }] }} />);
    expect(html).toContain("Answer with online sources");
    expect(html).toContain('href="https://example.invalid/appointments"');
    expect(html).toContain('aria-label="Source 1: Public appointment information"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("Unsafe link");
  });
  it("preserves an unavailable online lookup disclosure", () => {
    const html = renderToStaticMarkup(<TranscriptMessage message={{ ...message, lookup: "unavailable", grounding: "general" }} />);
    expect(html).toContain("An online lookup wasn’t available");
  });
  it("turns only safe assistant Markdown links into readable links", () => {
    const content = "See [appointments](https://example.invalid/book). [unsafe](javascript:alert(1)) <b>plain text</b>";
    const assistant = renderToStaticMarkup(<TranscriptMessage message={{ ...message, content }} />);
    expect(assistant).toContain('href="https://example.invalid/book"');
    expect(assistant).toContain(">appointments</a>");
    expect(assistant).not.toContain('href="javascript:');
    expect(assistant).toContain("&lt;b&gt;plain text&lt;/b&gt;");
    const customer = renderToStaticMarkup(<TranscriptMessage message={{ ...message, role: "user", content }} />);
    expect(customer).toContain("[appointments](https://example.invalid/book)");
    expect(customer).not.toContain("<a ");
  });
  it.each(["failed", "processing"] as const)("shows the true %s question status without fabricating an assistant message", status => {
    const html = renderToStaticMarkup(<TranscriptMessage message={{ ...message, role: "user", status, errorCode: "private_provider_detail", sources: undefined, grounding: undefined }} />);
    expect(html).toContain("Customer");
    expect(html).toContain(status === "failed" ? "could not complete a response" : "response was still pending");
    expect(html).not.toContain("Business assistant");
    expect(html).not.toContain("private_provider_detail");
  });
  it("shows follow-up-only conversations without claiming there was a chat", () => {
    const html = renderToStaticMarkup(<ConversationListItem conversation={{ ...conversation, messageCount: 0, lastMessagePreview: "" }} selected={false} onSelect={() => {}} />);
    expect(html).toContain("A customer requested a follow-up");
    expect(html).toContain("Requested");
    expect(html).toContain('aria-pressed="false"');
  });
  it("labels empty states honestly for signed-out customers and future requests", () => {
    expect(renderToStaticMarkup(<InboxEmpty />)).toContain("customers who haven’t signed in");
    expect(renderToStaticMarkup(<InboxEmpty followupsOnly />)).toContain("No follow-up requests yet");
  });
  it.each(["business_card_open", "chat_open", "directions_click", "business_website_click"] as const)("displays %s without any visitor identity", event => {
    const html = renderToStaticMarkup(<ActivityItem activity={{ id: "private-record-id", event, createdAt: conversation.createdAt }} />);
    expect(html).toContain("<time");
    expect(html).not.toContain("private-record-id");
    expect(html).not.toContain("Customer 1");
    expect(html).not.toContain("mailto:");
  });
});

describe("inbox boundaries and persistence", () => {
  it("does not overwrite a just-saved status with an overlapping page fetched earlier", () => {
    const afterSave: ConversationSummary[] = [{ ...conversation, followUpStatus: "contacted" }];
    const olderPage: ConversationSummary[] = [{ ...conversation, followUpStatus: "requested" }];
    expect(appendInboxPage(afterSave, olderPage)[0].followUpStatus).toBe("contacted");
  });
  it("merges overlapping cursor pages without duplicates, reordering, or mutating existing rows", () => {
    const original = [conversation];
    const result = appendInboxPage(original, [{ ...conversation, followUpStatus: "closed" }, { ...conversation, id: "conversation-b" }]);
    expect(result.map(item => item.id)).toEqual(["conversation-a", "conversation-b"]);
    expect(result[0].followUpStatus).toBe("requested");
    expect(original[0].followUpStatus).toBe("requested");
  });
  it("encodes path segments so record identifiers cannot change the API route", () => {
    expect(inboxEndpoint("business/other", "conversations", "id?filter=all")).toBe("/api/businesses/business%2Fother/conversations/id%3Ffilter%3Dall");
  });
  it("loads a conversation without browser caching and preserves cancellation", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn().mockResolvedValue(Response.json({ conversation, messages: [message], followUp }));
    vi.stubGlobal("fetch", fetcher);
    expect((await getConversation("business-a", conversation.id, controller.signal)).messages).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledWith("/api/businesses/business-a/conversations/conversation-a", expect.objectContaining({ cache: "no-store", signal: controller.signal }));
  });
  it("rejects a detail response for another conversation instead of showing its contacts", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ conversation, messages: [], followUp: { ...followUp, conversationId: "other" } })));
    await expect(getConversation("business-a", conversation.id, new AbortController().signal)).rejects.toThrow("could not be loaded");
  });
  it("returns a saved follow-up only after the server confirms the requested status", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
    const completed = vi.fn();
    const saving = saveFollowUpStatus("business-a", conversation.id, "contacted", new AbortController().signal).then(completed);
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    finish(Response.json({ followUp: { ...followUp, status: "contacted" } }));
    await saving;
    expect(completed).toHaveBeenCalledWith(expect.objectContaining({ status: "contacted" }));
  });
  it.each([Response.json({ error: "Please sign in again." }, { status: 401 }), Response.json({ followUp })])("does not confirm failed or unconfirmed status changes", async response => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(saveFollowUpStatus("business-a", conversation.id, "contacted", new AbortController().signal)).rejects.toThrow();
  });
  it("rejects protocol and header injection in contact channels", () => {
    expect(contactHref("a@example.com?bcc=other@example.com", "email")).toBeUndefined();
    expect(contactHref("a@example.com\r\nBcc: x@example.com", "email")).toBeUndefined();
    expect(contactHref("a%0ABcc@example.com", "email")).toBeUndefined();
    expect(contactHref("javascript:12345678", "phone")).toBeUndefined();
    expect(contactHref("+1+2025550123", "phone")).toBeUndefined();
    expect(contactHref("+1 202 555 0123", "phone")).toBe("tel:+12025550123");
  });
  it("handles missing dates without crashing the inbox", () => {
    expect(inboxDate("not-a-date")).toBe("Date unavailable");
    expect(hasContactConsent(null)).toBe(false);
  });
});
