import type { PublicChatReply, ConversationMessage, FollowUp, Place } from "@/lib/types";
import { chatPlaceContext } from "@/lib/chat-place-context";

export type VisibleMessage = {
  id: string;
  requestId?: string;
  role: "user" | "assistant";
  content: string;
  answerStatus?: "pending" | "received" | "failed";
  grounding?: "business" | "general";
  webSources?: WebSource[];
  lookup?: "web" | "unavailable" | "not_requested";
};
export type WebSource = { url: string; title: string; startIndex?: number; endIndex?: number };
export type QuestionAttempt = { requestId: string; content: string; uncertain: boolean };
export type ConversationSnapshot = { conversationId: string; placeId: string; messages: ConversationMessage[]; followUp: FollowUp | null };
export type ConversationAnswer = PublicChatReply & { conversationId: string; requestId: string; webSources?: WebSource[]; lookup?: "web" | "unavailable" | "not_requested" };

export class ConversationError extends Error {
  constructor(message: string, public code: string, public status: number, public requestId?: string) { super(message); }
}

export function answerIsUnconfirmed(error: unknown): boolean {
  return !(error instanceof ConversationError) || error.code === "conversation_busy" || error.code === "answer_unconfirmed";
}

/** Only caller-selected DTOs go to these endpoints. Contact forms and complete
 * local transcripts are never part of the model request. */
export async function conversationRequest<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    cache: "no-store", credentials: "same-origin", signal,
  });
  const data = await response.json();
  if (!response.ok) throw new ConversationError(typeof data?.error === "string" ? data.error : "We couldn’t complete that request. Please try again.", typeof data?.code === "string" ? data.code : "request_failed", response.status, typeof data?.requestId === "string" ? data.requestId : undefined);
  if (signal.aborted) throw new DOMException("The request was stopped.", "AbortError");
  return data as T;
}

export function chatRequestBody(place: Pick<Place, "id" | "name" | "address">, conversationId: string, requestId: string, message: string) {
  return { placeId: place.id, placeContext: chatPlaceContext(place), conversationId, requestId, message: message.trim().slice(0, 2000) };
}

export function prepareQuestion(messages: VisibleMessage[], content: string, newId: string, retry?: QuestionAttempt): { requestId: string; messages: VisibleMessage[] } {
  const requestId = retry?.uncertain ? retry.requestId : newId;
  const existing = retry?.uncertain && messages.some(message => message.role === "user" && message.requestId === requestId);
  return { requestId, messages: existing
    ? messages.map(message => message.role === "user" && message.requestId === requestId ? { ...message, answerStatus: "pending" } : message)
    : [...messages, { id: newId, requestId, role: "user", content, answerStatus: "pending" }],
  };
}

export function safeWebSources(value: unknown): WebSource[] {
  if (!Array.isArray(value)) return [];
  const result: WebSource[] = [];
  for (const source of value.slice(0, 12)) {
    if (typeof source?.url !== "string" || typeof source.title !== "string") continue;
    try {
      const url = new URL(source.url);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue;
      result.push({ url: url.href, title: source.title.trim().slice(0, 200) || url.hostname,
        ...(Number.isInteger(source.startIndex) && Number.isInteger(source.endIndex) ? { startIndex: source.startIndex, endIndex: source.endIndex } : {}),
      });
    } catch { /* Invalid provider citations are not links. */ }
  }
  return result;
}

export function visibleMessages(messages: ConversationMessage[]): VisibleMessage[] {
  return messages.filter(message => typeof message.id === "string" && ["user", "assistant"].includes(message.role) && typeof message.content === "string").map(message => ({
    id: message.id, requestId: message.requestId, role: message.role, content: message.content,
    ...(message.role === "user" ? { answerStatus: message.status === "failed" ? "failed" as const : message.status === "processing" ? "pending" as const : "received" as const } : {}),
    grounding: message.grounding === "business" ? "business" : "general",
    webSources: safeWebSources((message as ConversationMessage & { webSources?: unknown }).webSources),
    lookup: (message as ConversationMessage & { lookup?: VisibleMessage["lookup"] }).lookup,
  }));
}

/** Citation boundaries refer to this exact answer. Preserve every character;
 * never parse provider text as HTML or infer a source for an invalid range. */
export function citedAnswer(content: string, sources: WebSource[] = []): { text: string; citations: (WebSource & { number: number })[] }[] {
  const boundaries = new Map<number, (WebSource & { number: number })[]>();
  safeWebSources(sources).forEach((source, index) => {
    if (source.startIndex === undefined || source.endIndex === undefined || source.startIndex < 0 || source.endIndex <= source.startIndex || source.endIndex > content.length) return;
    boundaries.set(source.endIndex, [...(boundaries.get(source.endIndex) || []), { ...source, number: index + 1 }]);
  });
  const result: { text: string; citations: (WebSource & { number: number })[] }[] = [];
  let position = 0;
  for (const end of [...boundaries.keys()].sort((a, b) => a - b)) {
    result.push({ text: content.slice(position, end), citations: boundaries.get(end)! });
    position = end;
  }
  if (position < content.length || !result.length) result.push({ text: content.slice(position), citations: [] });
  return result;
}

/** Render the provider's simple Markdown links as safe React anchors after
 * citation ranges have been split against the original, unchanged answer. */
export function linkedText(content: string): { text: string; url?: string }[] {
  const parts: { text: string; url?: string }[] = [];
  let position = 0;
  const pattern = /\[([^\]\r\n]{1,200})\]\((https?:\/\/[^\s<>()]+)\)/g;
  for (const match of content.matchAll(pattern)) {
    const link = safeWebSources([{ title: match[1], url: match[2] }])[0];
    if (!link) continue;
    if (match.index > position) parts.push({ text: content.slice(position, match.index) });
    parts.push({ text: match[1], url: link.url });
    position = match.index + match[0].length;
  }
  if (position < content.length || !parts.length) parts.push({ text: content.slice(position) });
  return parts;
}
