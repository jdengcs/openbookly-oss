import type { ConversationMessage, ConversationSummary, FollowUp, FollowUpStatus } from "@/lib/types";
import { apiRequest } from "./shared";

export type ConversationDetail = {
  conversation: ConversationSummary;
  messages: ConversationMessage[];
  followUp: FollowUp | null;
};

export const followUpLabels: Record<FollowUpStatus, string> = {
  requested: "Requested", contacted: "Contacted", closed: "Closed",
};

export function inboxEndpoint(businessId: string, resource: "conversations" | "activity", conversationId?: string) {
  return `/api/businesses/${encodeURIComponent(businessId)}/${resource}${conversationId ? `/${encodeURIComponent(conversationId)}` : ""}`;
}

export function appendInboxPage<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  // Cursor pages can overlap. Keep displayed rows (including status saves that
  // finished during this fetch); the explicit Refresh action reloads them.
  const unique = new Map(current.map(item => [item.id, item]));
  incoming.forEach(item => { if (!unique.has(item.id)) unique.set(item.id, item); });
  return [...unique.values()];
}

export function contactHref(value: string | null, kind: "email" | "phone"): string | undefined {
  if (!value) return undefined;
  const contact = value.trim();
  if (kind === "email") {
    if (!/^[a-z0-9.!#$&'*+\/=^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(contact) || contact.length > 254) return undefined;
    // Encode address punctuation so it cannot introduce mail headers or a URI fragment.
    return `mailto:${encodeURIComponent(contact).replace(/%40/g, "@")}`;
  }
  if (!/^\+?[\d() .-]+$/.test(contact)) return undefined;
  const digits = contact.replace(/[^\d+]/g, "");
  return /^\+?\d{7,15}$/.test(digits) ? `tel:${digits}` : undefined;
}

export function hasContactConsent(followUp: FollowUp | null): followUp is FollowUp {
  return !!followUp && followUp.consentVersion === "2026-09-13" && Number.isFinite(Date.parse(followUp.consentAt));
}

export function inboxDate(value: string, compact = false) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat("en-US", compact
    ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
    : { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(date);
}

export async function getConversation(businessId: string, conversationId: string, signal: AbortSignal): Promise<ConversationDetail> {
  const detail = await apiRequest<ConversationDetail>(inboxEndpoint(businessId, "conversations", conversationId), { signal, cache: "no-store" });
  if (detail.conversation.id !== conversationId || (detail.followUp && detail.followUp.conversationId !== conversationId)) {
    throw new Error("This conversation could not be loaded. Refresh and try again.");
  }
  return detail;
}

export async function saveFollowUpStatus(businessId: string, conversationId: string, status: FollowUpStatus, signal: AbortSignal): Promise<FollowUp> {
  const result = await apiRequest<{ followUp: FollowUp }>(inboxEndpoint(businessId, "conversations", conversationId), {
    method: "PATCH", body: JSON.stringify({ status }), signal, cache: "no-store",
  });
  if (result.followUp.conversationId !== conversationId || result.followUp.status !== status) {
    throw new Error("We couldn’t confirm the saved status. Refresh this conversation before trying again.");
  }
  return result.followUp;
}
