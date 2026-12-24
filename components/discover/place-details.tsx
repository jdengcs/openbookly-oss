"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUp, ArrowUpRight, Check, ChevronRight, Coffee, ExternalLink, Globe, Mail, MapPin, Navigation, Phone, RotateCcw, ShieldCheck, Square, Star, Store, UtensilsCrossed, X } from "lucide-react";
import type { FollowUp, Place } from "@/lib/types";
import { trackAction } from "@/lib/analytics";
import { trackBusinessAction } from "@/lib/business-interactions";
import { ShareBusiness } from "@/components/share-business";
import { GooglePlaceCard } from "./google-place-card";
import { FollowUpForm } from "./follow-up-form";
import { followUpPayload, type FollowUpContact } from "./follow-up-contact";
import { answerIsUnconfirmed, chatRequestBody, citedAnswer, conversationRequest, linkedText, prepareQuestion, safeWebSources, visibleMessages, type ConversationAnswer, type ConversationSnapshot, type QuestionAttempt, type VisibleMessage } from "./conversation-client";

export type ChatMessage = VisibleMessage;

export function PlaceIcon({ category, size = 22 }: { category: string; size?: number }) {
  if (/coffee|cafe|café/i.test(category)) return <Coffee size={size} strokeWidth={1.7} />;
  if (/restaurant|food|pizza|bar|bakery/i.test(category)) return <UtensilsCrossed size={size} strokeWidth={1.7} />;
  return <Store size={size} strokeWidth={1.7} />;
}

export function categoryLabel(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function safeWebsite(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value.startsWith("www.") ? `https://${value}` : value);
    return ["https:", "http:"].includes(url.protocol) ? url : undefined;
  } catch { return undefined; }
}

export function PlaceDetails({ place, messages, onMessagesChange, conversationId, onConversationChange, onClose }: {
  place: Place;
  messages: ChatMessage[];
  onMessagesChange: (messages: ChatMessage[]) => void;
  conversationId?: string;
  onConversationChange: (conversationId: string | undefined) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [error, setError] = useState("");
  const [lastAttempt, setLastAttempt] = useState<QuestionAttempt | null>(null);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [followUpPrompt, setFollowUpPrompt] = useState(false);
  const [followUp, setFollowUp] = useState<FollowUp | null>(null);
  const [followUpClaimed, setFollowUpClaimed] = useState(!!place.claimed);
  const [resumeFailed, setResumeFailed] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const resumeController = useRef<AbortController | null>(null);
  const currentConversation = useRef(conversationId);
  const loadedConversation = useRef<string | undefined>(undefined);
  const callbacks = useRef({ onMessagesChange, onConversationChange });
  const scope = useRef(0);
  const scrollEnd = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const chatTrigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  const website = safeWebsite(place.website);
  const suggestions = ["What should I know before visiting?"];

  useEffect(() => { callbacks.current = { onMessagesChange, onConversationChange }; }, [onMessagesChange, onConversationChange]);

  useEffect(() => {
    mounted.current = true;
    backButton.current?.focus({ preventScroll: true });
    return () => { mounted.current = false; scope.current += 1; controller.current?.abort(); resumeController.current?.abort(); };
  }, []);
  const closeChat = useCallback(() => {
    controller.current?.abort();
    resumeController.current?.abort();
    setChatOpen(false);
    requestAnimationFrame(() => chatTrigger.current?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    if (!chatOpen) return;
    if (!followUpOpen) {
      const target = textarea.current && !textarea.current.disabled ? textarea.current : dialog.current?.querySelector<HTMLElement>("button:not([disabled])");
      target?.focus({ preventScroll: true });
    }
    const containFocus = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeChat();
      }
      if (event.key !== "Tab" || !dialog.current) return;
      const focusable = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], textarea:not([disabled]), input:not([disabled]), [tabindex="0"]')).filter(element => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && (document.activeElement === first || !dialog.current.contains(document.activeElement))) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.current.contains(document.activeElement))) {
        event.preventDefault(); first?.focus();
      }
    };
    document.addEventListener("keydown", containFocus, true);
    return () => document.removeEventListener("keydown", containFocus, true);
  }, [chatOpen, closeChat, followUpOpen]);

  useEffect(() => {
    if (!chatOpen || !conversationId || loadedConversation.current === conversationId) return;
    const request = new AbortController();
    resumeController.current = request;
    const timeout = window.setTimeout(() => request.abort(), 12_000);
    setResuming(true); setResumeFailed(false); setError("");
    void conversationRequest<ConversationSnapshot>(`/api/conversations/${encodeURIComponent(conversationId)}`, request.signal)
      .then(snapshot => {
        if (request.signal.aborted || resumeController.current !== request) return;
        if (snapshot.placeId !== place.id || snapshot.conversationId !== conversationId || !Array.isArray(snapshot.messages)) throw new Error("This conversation couldn’t be restored. Please start a new conversation.");
        currentConversation.current = conversationId;
        loadedConversation.current = conversationId;
        const restored = visibleMessages(snapshot.messages);
        callbacks.current.onMessagesChange(restored);
        setFollowUp(snapshot.followUp || null);
        setLastAttempt(null);
        const last = restored.at(-1);
        if (last?.role === "user" && last.requestId && last.answerStatus !== "received") {
          setLastAttempt({ requestId: last.requestId, content: last.content, uncertain: last.answerStatus === "pending" });
          setError(last.answerStatus === "pending" ? "Your last answer may still be processing. Check it again in a moment." : "The last question didn’t receive an answer. You can ask again or request a follow-up.");
        }
      })
      .catch(cause => {
        if (resumeController.current !== request || request.signal.aborted) return;
        setResumeFailed(true);
        setError(cause instanceof Error ? cause.message : "We couldn’t restore this conversation. Please try reopening it or start a new conversation.");
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (mounted.current && resumeController.current === request) {
          setResuming(false); resumeController.current = null;
          if (request.signal.aborted && chatOpen) {
            setResumeFailed(true);
            setError("We couldn’t restore this conversation. Reopen it to try again, or start a new conversation.");
          }
        }
      });
    return () => { request.abort(); window.clearTimeout(timeout); };
  }, [chatOpen, conversationId, place.id]);

  useEffect(() => {
    if (!followUpOpen && (messages.length || sending)) scrollEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length, sending, chatOpen, followUpOpen, followUpPrompt]);

  function newConversation() {
    const pending = controller.current;
    controller.current = null;
    pending?.abort();
    resumeController.current?.abort(); resumeController.current = null;
    scope.current += 1;
    currentConversation.current = undefined;
    loadedConversation.current = undefined;
    onConversationChange(undefined);
    setSending(false);
    setResuming(false); setResumeFailed(false);
    setDraft("");
    setError("");
    setLastAttempt(null);
    setFollowUpOpen(false); setFollowUpPrompt(false); setFollowUp(null);
    setFollowUpClaimed(!!place.claimed);
    onMessagesChange([]);
    textarea.current?.focus({ preventScroll: true });
  }

  async function ensureConversation(signal: AbortSignal) {
    if (currentConversation.current) return currentConversation.current;
    const activeScope = scope.current;
    const created = await conversationRequest<{ conversationId: string }>("/api/conversations", signal, { placeId: place.id });
    if (signal.aborted || !mounted.current || activeScope !== scope.current) throw new DOMException("The conversation was closed.", "AbortError");
    if (typeof created.conversationId !== "string" || !/^[0-9a-f-]{36}$/i.test(created.conversationId)) throw new Error("We couldn’t start the conversation. Please try again.");
    currentConversation.current = created.conversationId;
    loadedConversation.current = created.conversationId;
    callbacks.current.onConversationChange(created.conversationId);
    return created.conversationId;
  }

  async function saveFollowUp(contact: FollowUpContact, signal: AbortSignal) {
    const activeScope = scope.current;
    const id = await ensureConversation(signal);
    const saved = await conversationRequest<{ followUp: FollowUp; claimed: boolean }>(`/api/conversations/${encodeURIComponent(id)}/follow-up`, signal, followUpPayload(contact));
    if (signal.aborted || !mounted.current || activeScope !== scope.current) throw new DOMException("The conversation was closed.", "AbortError");
    if (typeof saved.followUp?.id !== "string" || !["requested", "contacted", "closed"].includes(saved.followUp.status) || typeof saved.claimed !== "boolean") throw new Error("We couldn’t confirm your request was saved. Please try again.");
    setFollowUp(saved.followUp); setFollowUpClaimed(saved.claimed);
  }

  async function sendQuestion(question: string, retry?: QuestionAttempt) {
    const content = question.trim();
    if (!content || sending || resuming || resumeFailed || controller.current || (lastAttempt?.uncertain && !retry)) return;
    if (!retry && !messages.some(message => message.role === "user")) trackAction("chat_start");
    setError("");
    setDraft("");
    setSending(true);
    const { requestId, messages: nextMessages } = prepareQuestion(messages, content, crypto.randomUUID(), retry);
    setLastAttempt({ requestId, content, uncertain: true });
    onMessagesChange(nextMessages);
    const requestController = new AbortController();
    controller.current = requestController;
    const timeout = window.setTimeout(() => requestController.abort(), 60_000);
    try {
      const id = await ensureConversation(requestController.signal);
      const data = await conversationRequest<ConversationAnswer>("/api/chat", requestController.signal, chatRequestBody(place, id, requestId, content));
      if (data.conversationId !== id || data.requestId !== requestId) throw new Error("We couldn’t confirm this answer belongs to your request. Check the answer again.");
      if (typeof data.answer !== "string" || !data.answer.trim()) throw new Error("The answer was empty. Please try again.");
      if (mounted.current && !requestController.signal.aborted && controller.current === requestController) {
        onMessagesChange([...nextMessages.map(message => message.role === "user" && message.requestId === requestId ? { ...message, answerStatus: "received" as const } : message), {
        id: crypto.randomUUID(), requestId, role: "assistant", content: data.answer,
        grounding: data.grounding === "business" ? "business" : "general",
        webSources: safeWebSources(data.webSources),
        lookup: data.lookup,
      }]);
        if (!nextMessages.some(message => message.role === "assistant") && !followUp) setFollowUpPrompt(true);
        setLastAttempt(null);
      }
    } catch (cause) {
      if (mounted.current && controller.current === requestController) {
        const uncertain = answerIsUnconfirmed(cause);
        onMessagesChange(nextMessages.map(message => message.role === "user" && message.requestId === requestId ? { ...message, answerStatus: uncertain ? "pending" as const : "failed" as const } : message));
        setLastAttempt({ requestId, content, uncertain });
        setError(cause instanceof Error && cause.name !== "AbortError" ? cause.message : "The connection stopped before we could confirm an answer. You can check it again or request a follow-up.");
      }
    } finally {
      window.clearTimeout(timeout);
      if (mounted.current && controller.current === requestController) { setSending(false); controller.current = null; }
    }
  }

  return (
    <section className="ob-details" aria-label={`About ${place.name}`}>
      <div className="ob-detail-topbar">
        <button ref={backButton} type="button" className="ob-text-button" onClick={onClose}><ArrowLeft size={16} /> All results</button>
        <button type="button" className="ob-icon-button" onClick={onClose} aria-label="Close business details"><X size={18} /></button>
      </div>
      <div className="ob-detail-scroll">
        <div className="ob-ask-place-card">
          <span className="ob-ask-eyebrow">A LITTLE LOCAL KNOWLEDGE</span>
          <h2>A question before you go?</h2>
          <p>Connect with {place.name} through its Openbookly assistant, even after hours.</p>
          <div className="ob-engagement-actions">
            <button ref={chatTrigger} type="button" className="ob-ask-place-button" aria-haspopup="dialog" aria-expanded={chatOpen} aria-controls="ob-business-chat" onClick={() => { trackAction("chat_open"); trackBusinessAction(place.id, "chat_open"); setChatOpen(true); }}>
              <span>{messages.length ? "Continue conversation" : "Engage the business"}</span><ArrowUpRight size={17} />
            </button>
            <ShareBusiness placeId={place.id} businessName={place.name} buttonLabel="Share" />
          </div>
          <span className="ob-ask-free">Free to engage. No account needed.</span>
        </div>
        {place.id.startsWith("google:") ? <>
          <p className="ob-google-details-label">Google place information · Separate from Openbookly answers</p>
          <GooglePlaceCard placeId={place.id} />
          {(place.premium || place.claimed) && <div className="ob-google-owner-status">{place.premium && <span className="ob-premium-label"><Star size={12} fill="currentColor" /> Openbookly Premium</span>}{place.claimed && <span className="ob-owner-label"><ShieldCheck size={13} /> Business-managed answers</span>}</div>}
        </> : <>
        <div className={`ob-place-identity${place.premium ? " is-premium" : ""}`}>
          <div className="ob-detail-monogram"><PlaceIcon category={place.category} size={34} /></div>
          <div className="ob-identity-decoration" aria-hidden="true"><span /><span /><span /></div>
          <span className="ob-category-eyebrow">{categoryLabel(place.category)}</span>
          <h1>{place.name}</h1>
          {place.premium && <span className="ob-premium-label"><Star size={12} fill="currentColor" /> Openbookly Premium</span>}
          {place.claimed && <span className="ob-owner-label"><ShieldCheck size={13} /> Business-managed profile</span>}
        </div>
        <div className="ob-place-info">
          <div className="ob-address-line"><MapPin size={17} /><p>{place.address || "Address information isn’t available yet."}</p></div>
          {place.phone && <a className="ob-info-link" href={`tel:${place.phone.replace(/[^\d+]/g, "")}`}><Phone size={16} /><span>{place.phone}</span><ArrowUpRight size={14} /></a>}
          {website && <a className="ob-info-link" href={website.href} target="_blank" rel="noopener noreferrer" onClick={() => { trackAction("business_website_click"); trackBusinessAction(place.id, "business_website_click"); }}><Globe size={16} /><span>{website.hostname.replace(/^www\./, "")}</span><ArrowUpRight size={14} /></a>}
          <div className="ob-detail-actions">
            <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`} target="_blank" rel="noopener noreferrer" className="ob-action-button" onClick={() => { trackAction("directions_click"); trackBusinessAction(place.id, "directions_click"); }}><Navigation size={15} /> Directions <ExternalLink size={12} /></a>
            {!place.claimed && <Link href={`/dashboard?claim=${encodeURIComponent(place.id)}`} className="ob-action-button" onClick={() => trackAction("claim_start")}><Check size={15} /> Claim this place</Link>}
          </div>
          <p className="ob-listing-source">{place.source === "openstreetmap" ? <>Public listing from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>.</> : "Listing on Openbookly."} Information can change.</p>
        </div>
        </>}
        {!place.claimed && <Link className="ob-own-business" href={`/dashboard?claim=${encodeURIComponent(place.id)}`} onClick={() => trackAction("claim_start")}><Store size={16} /><span>Know this place best?<strong>Claim it and add your knowledge for free.</strong></span><ArrowUpRight size={16} /></Link>}
      </div>
      {chatOpen && <>
        <div className="ob-chat-backdrop" aria-hidden="true" onClick={closeChat} />
        <div ref={dialog} id="ob-business-chat" className="ob-chat-popup" role="dialog" aria-modal="true" aria-labelledby="ob-chat-title" aria-describedby="ob-chat-context">
          <header className="ob-popup-header">
            <div><span>LET’S TALK ABOUT</span><h2 id="ob-chat-title" title={place.name}>{place.name}</h2></div>
            <div className="ob-popup-controls">
              <button type="button" className="ob-icon-button" aria-label="Close conversation" title="Close conversation" onClick={closeChat}><X size={18} /></button>
            </div>
          </header>
          <p className="ob-popup-place-context" id="ob-chat-context"><MapPin size={12} /><span>{place.address || categoryLabel(place.category)}</span></p>
          <div className="ob-popup-scroll">
          {followUpOpen ? <FollowUpForm claimed={!!place.claimed} initialFollowUp={followUp} onBack={() => setFollowUpOpen(false)} onSubmit={saveFollowUp} onSaved={() => { setFollowUpOpen(false); setFollowUpPrompt(false); }} /> : <>
        <div className="ob-chat-intro">
          <div className="ob-chat-welcome"><h3>The little details,<br />before you get there.</h3><p>What would you like to know about {place.name}?</p></div>
          <div className="ob-ai-disclosure"><ShieldCheck size={15} /><p>{place.claimed ? "Answers use the business’s knowledge when available. Other answers are AI guidance." : "This business hasn’t registered with Openbookly yet. Answers use general AI knowledge. Ask “search online” for a web lookup."} <span>Check important details directly.</span></p></div>
          <p className="ob-conversation-sharing">Your conversation is saved for up to 90 days and shared with this business’s owner{place.claimed ? "." : " if they join Openbookly."} You choose whether to add contact details for follow-up. <Link href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</Link></p>
          {!messages.length && <div className="ob-suggestions">{suggestions.map((suggestion) => <button type="button" key={suggestion} onClick={() => void sendQuestion(suggestion)} disabled={sending || resuming || resumeFailed}>{suggestion}<ArrowUpRight size={14} /></button>)}</div>}
        </div>
        <div className="ob-messages" aria-live="polite" aria-relevant="additions" aria-label="Conversation">
          {resuming && <p className="ob-conversation-loading" role="status">Opening your saved conversation…</p>}
          {messages.map((message) => <div key={message.id} className={`ob-message ob-message-${message.role}`}>
            {message.role === "assistant" && <div className="ob-message-label"><span>Openbookly answer</span><span className={`ob-answer-kind ${message.grounding === "business" ? "is-grounded" : ""}`}>{message.grounding === "business" ? "Business knowledge" : message.webSources?.length ? "Web guidance" : "AI guidance"}</span></div>}
            <p>{message.role === "assistant" ? citedAnswer(message.content, message.webSources).map((segment, index) => <Fragment key={index}>{linkedText(segment.text).map((part, partIndex) => part.url ? <a className="ob-answer-link" key={partIndex} href={part.url} target="_blank" rel="noopener noreferrer">{part.text}</a> : <Fragment key={partIndex}>{part.text}</Fragment>)}{segment.citations.map(source => <a className="ob-inline-citation" key={`${source.url}-${source.number}`} href={source.url} target="_blank" rel="noopener noreferrer" aria-label={`Source ${source.number}: ${source.title}`} title={source.title}>[{source.number}]</a>)}</Fragment>) : message.content}</p>
            {message.role === "assistant" && message.lookup === "unavailable" && <span className="ob-lookup-unavailable">An online lookup wasn’t available for this answer.</span>}
            {message.role === "user" && (message.answerStatus === "failed" || (message.answerStatus === "pending" && !sending)) && <span className="ob-unanswered-turn">{message.answerStatus === "pending" ? "Answer not yet confirmed" : "No answer received"}</span>}
            {message.role === "assistant" && message.grounding === "business" && <div className="ob-business-attribution">Based on information provided by the business.</div>}
            {!!message.webSources?.length && <div className="ob-message-web-sources"><span>Online sources</span>{message.webSources.map((source, index) => <a key={`${source.url}-${index}`} href={source.url} target="_blank" rel="noopener noreferrer">{source.title}<ArrowUpRight size={12} /></a>)}</div>}
          </div>)}
          {sending && <div className="ob-chat-thinking" role="status"><span /><span /><span /> Looking into it…</div>}
          {error && <div className="ob-chat-error" role="alert"><p>{error}</p>{lastAttempt && !resumeFailed && <button type="button" disabled={sending || resuming} onClick={() => void sendQuestion(lastAttempt.content, lastAttempt)}>{lastAttempt.uncertain ? "Check answer again" : "Ask again"} <ChevronRight size={13} /></button>}{resumeFailed && <button type="button" onClick={newConversation}>Start a new conversation<ChevronRight size={13} /></button>}</div>}
          {followUp ? <div className="ob-follow-up-saved" role="status"><Check size={16} /><div><strong>{followUp.status === "closed" ? "Follow-up marked complete" : followUp.status === "contacted" ? "The business marked this as contacted" : "Your follow-up request is saved."}</strong><p>{followUpClaimed ? "The business can find your request and contact details in its inbox. A reply isn’t guaranteed." : "We’ll hold your request for up to 90 days, in case this business joins Openbookly. A reply isn’t guaranteed."}</p></div></div> : followUpPrompt && <div className="ob-follow-up-prompt"><Mail size={17} /><p>Would you like the business to follow up when they’re available?</p><div><button type="button" onClick={() => setFollowUpOpen(true)}>Yes, please<ArrowUpRight size={13} /></button><button type="button" onClick={() => setFollowUpPrompt(false)}>Not now</button></div></div>}
          <div ref={scrollEnd} />
        </div>
          </>}
          </div>
      {!followUpOpen && <>
      <div className="ob-new-conversation-row ob-conversation-options"><button type="button" disabled={sending || resuming || resumeFailed} onClick={() => setFollowUpOpen(true)}><Mail size={12} />{followUp ? "Update follow-up" : "Request follow-up"}</button>{(messages.length > 0 || error || conversationId) && <button type="button" onClick={newConversation}><RotateCcw size={12} />New conversation</button>}</div>
      <form className="ob-chat-composer" onSubmit={(event) => { event.preventDefault(); void sendQuestion(draft); }}>
        <div className="ob-chat-input-wrap">
          <textarea ref={textarea} aria-label={`Ask a question about ${place.name}`} placeholder={lastAttempt?.uncertain && !sending ? "Check the pending answer or start a new conversation…" : "Go ahead, ask a question…"} value={draft} maxLength={2000} rows={1} disabled={resuming || resumeFailed || !!lastAttempt?.uncertain} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void sendQuestion(draft); } }} />
          {sending ? <button type="button" className="ob-chat-send" aria-label="Stop answer" onClick={() => controller.current?.abort()}><Square size={14} fill="currentColor" /></button> : <button type="submit" className="ob-chat-send" aria-label="Send question" disabled={!draft.trim() || resuming || resumeFailed || !!lastAttempt?.uncertain}><ArrowUp size={19} /></button>}
        </div>
        <p>AI can make mistakes. Check important details directly.</p>
      </form>
      </>}
        </div>
      </>}

    </section>
  );
}
