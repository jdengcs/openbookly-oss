"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Check, CheckCheck, Clock3, LoaderCircle, Mail, MessageCircle, Phone, RotateCcw, ShieldCheck, UserRound } from "lucide-react";
import type { ConversationMessage, FollowUp, FollowUpStatus } from "@/lib/types";
import { citedAnswer, linkedText, safeWebSources } from "@/components/discover/conversation-client";
import { contactHref, type ConversationDetail, followUpLabels, getConversation, hasContactConsent, inboxDate, saveFollowUpStatus } from "./inbox-data";
import { Notice, readableError } from "./shared";

export function ConversationDetailPanel({ businessId, conversationId, onBack, onStatusSaved }: {
  businessId: string; conversationId: string; onBack: () => void;
  onStatusSaved: (conversationId: string, status: FollowUpStatus) => void;
}) {
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState<FollowUpStatus | null>(null);
  const pending = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    pending.current?.abort();
    const request = new AbortController(); pending.current = request;
    setLoading(true); setError(""); setNotice("");
    try {
      const result = await getConversation(businessId, conversationId, request.signal);
      if (!request.signal.aborted) setDetail(result);
    } catch (cause) { if (!request.signal.aborted) setError(readableError(cause)); }
    finally { if (!request.signal.aborted) setLoading(false); }
  }, [businessId, conversationId]);

  useEffect(() => {
    void load(); heading.current?.focus({ preventScroll: true });
    return () => { pending.current?.abort(); mutation.current?.abort(); };
  }, [load]);
  useEffect(() => { if (notice) confirmation.current?.focus({ preventScroll: true }); }, [notice]);

  async function changeStatus(status: FollowUpStatus) {
    if (mutation.current || !hasContactConsent(detail?.followUp || null)) return;
    const request = new AbortController(); mutation.current = request;
    setSaving(status); setError(""); setNotice("");
    try {
      const followUp = await saveFollowUpStatus(businessId, conversationId, status, request.signal);
      if (request.signal.aborted) return;
      setDetail(current => current ? { ...current, followUp, conversation: { ...current.conversation, followUpStatus: followUp.status } } : current);
      onStatusSaved(conversationId, followUp.status);
      setNotice(`Status saved: ${followUpLabels[followUp.status].toLowerCase()}.`);
    } catch (cause) { if (!request.signal.aborted) setError(readableError(cause)); }
    finally { if (!request.signal.aborted) { mutation.current = null; setSaving(null); } }
  }

  return <section className="ob-conversation-detail" aria-labelledby="conversation-detail-heading" aria-busy={loading}>
    <div className="ob-conversation-heading"><button className="ob-text-link ob-inbox-back" onClick={onBack}><ArrowLeft size={16} /> All conversations</button><div><span className="ob-eyebrow">CUSTOMER CONVERSATION</span><h2 id="conversation-detail-heading" tabIndex={-1} ref={heading}>{hasContactConsent(detail?.followUp || null) ? detail?.followUp?.name || "Customer conversation" : "Customer conversation"}</h2>{detail && <p>Started <time dateTime={detail.conversation.createdAt}>{inboxDate(detail.conversation.createdAt)}</time></p>}</div></div>
    <div className="ob-conversation-body"><Notice message={error} /><div className="ob-inbox-confirmation" ref={confirmation} tabIndex={-1}><Notice message={notice} kind="success" /></div>
      {loading ? <div className="ob-inbox-loading" role="status"><LoaderCircle className="ob-spin" size={21} /> Loading conversation…</div> : !detail ? <div className="ob-inbox-empty"><MessageCircle size={29} /><h3>Conversation unavailable</h3><p>Try again to load its latest messages and follow-up details.</p><button className="ob-button ob-button-outline" onClick={load}><RotateCcw size={15} /> Try again</button></div> : <>
        <FollowUpCard followUp={detail.followUp} saving={saving} onStatusChange={changeStatus} />
        <div className="ob-transcript-heading"><h3>Conversation</h3><span>{detail.messages.length} {detail.messages.length === 1 ? "message" : "messages"}</span></div>
        {detail.messages.length > 0 ? <ol className="ob-transcript" aria-label="Conversation messages">{detail.messages.map(message => <TranscriptMessage key={message.id} message={message} />)}</ol> : <p className="ob-inbox-quiet">This customer requested a follow-up without sending a chat message.</p>}
        <p className="ob-transcript-note">AI messages are shown as they were sent. A saved answer is not a confirmation of a booking or service.</p>
      </>}
    </div>
  </section>;
}

export function FollowUpCard({ followUp, saving, onStatusChange }: { followUp: FollowUp | null; saving: FollowUpStatus | null; onStatusChange: (status: FollowUpStatus) => void }) {
  if (!hasContactConsent(followUp)) return <div className="ob-no-followup"><UserRound size={17} /><p>No consented contact details shared. This conversation is anonymous to your business.</p></div>;
  const emailHref = contactHref(followUp.email, "email");
  const phoneHref = contactHref(followUp.phone, "phone");
  return <section className="ob-followup-card" aria-label="Customer follow-up request">
    <div className="ob-followup-title"><h3><Mail size={17} /> Follow-up requested</h3><FollowUpBadge status={followUp.status} /></div>
    <p className="ob-followup-name">{followUp.name}</p>
    <div className="ob-followup-contacts">{followUp.email && <div><Mail size={15} />{emailHref ? <a href={emailHref}>{followUp.email}</a> : <span>{followUp.email}</span>}</div>}{followUp.phone && <div><Phone size={15} />{phoneHref ? <a href={phoneHref}>{followUp.phone}</a> : <span>{followUp.phone}</span>}</div>}</div>
    {followUp.details && <div className="ob-followup-details"><h4>Follow-up details</h4><p>{followUp.details}</p></div>}
    <p className="ob-followup-consent"><ShieldCheck size={14} /><span>This customer agreed to share these details with your business on <time dateTime={followUp.consentAt}>{inboxDate(followUp.consentAt)}</time>.</span></p>
    <div className="ob-followup-actions" aria-label="Follow-up status">{followUp.status !== "contacted" && <button className="ob-button ob-button-dark" disabled={saving !== null} onClick={() => onStatusChange("contacted")}>{saving === "contacted" ? <LoaderCircle size={14} className="ob-spin" /> : <Check size={14} />} Mark contacted</button>}{followUp.status !== "closed" && <button className="ob-button ob-button-outline" disabled={saving !== null} onClick={() => onStatusChange("closed")}>{saving === "closed" ? <LoaderCircle size={14} className="ob-spin" /> : <CheckCheck size={14} />} Close request</button>}{followUp.status !== "requested" && <button className="ob-text-link" disabled={saving !== null} onClick={() => onStatusChange("requested")}>{saving === "requested" ? <LoaderCircle size={14} className="ob-spin" /> : <RotateCcw size={14} />} Reopen request</button>}</div>
    <p className="ob-followup-internal">Status changes are for your records. Openbookly does not send a message to the customer.</p>
  </section>;
}

export function FollowUpBadge({ status }: { status: FollowUpStatus }) {
  return <span className={`ob-followup-badge ob-followup-${status}`}>{status === "requested" ? <Clock3 size={11} /> : <Check size={11} />}{followUpLabels[status]}</span>;
}

export function TranscriptMessage({ message }: { message: ConversationMessage }) {
  const assistant = message.role === "assistant";
  const webSources = assistant ? safeWebSources(message.webSources) : [];
  return <li className={`ob-transcript-message ${assistant ? "is-assistant" : "is-customer"}`}>
    <div className="ob-transcript-meta"><strong>{assistant ? "Business assistant" : "Customer"}</strong><time dateTime={message.createdAt} title={inboxDate(message.createdAt)}>{inboxDate(message.createdAt, true)}</time></div>
    <p className="ob-transcript-text">{assistant ? citedAnswer(message.content, webSources).map((segment, index) => <Fragment key={index}>{linkedText(segment.text).map((part, partIndex) => part.url ? <a className="ob-inbox-answer-link" key={partIndex} href={part.url} target="_blank" rel="noopener noreferrer">{part.text}</a> : <Fragment key={partIndex}>{part.text}</Fragment>)}{segment.citations.map(source => <a className="ob-inbox-citation" key={`${source.url}:${source.number}`} href={source.url} target="_blank" rel="noopener noreferrer" aria-label={`Source ${source.number}: ${source.title}`}>[{source.number}]</a>)}</Fragment>) : message.content}</p>
    {assistant && message.grounding && <div className="ob-transcript-grounding"><BookOpen size={12} />{message.grounding === "business" ? "Based on your business knowledge" : webSources.length ? "Answer with online sources" : "General AI answer"}</div>}
    {assistant && !!message.sources?.length && <ul className="ob-transcript-sources" aria-label="Answer sources">{message.sources.map((source, index) => <li key={`${source.id}:${index}`}>{source.title}</li>)}</ul>}
    {webSources.length > 0 && <ul className="ob-transcript-web-sources" aria-label="Online answer sources">{webSources.map((source, index) => <li key={`${source.url}:${index}`}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul>}
    {assistant && message.lookup === "unavailable" && <p className="ob-transcript-pending">An online lookup wasn’t available for this answer.</p>}
    {!assistant && message.status === "failed" && <p className="ob-transcript-failure">The assistant could not complete a response to this message.</p>}
    {!assistant && message.status === "processing" && <p className="ob-transcript-pending">A response was still pending when this conversation was loaded.</p>}
  </li>;
}
