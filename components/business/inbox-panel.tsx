"use client";

import { useRef, useState } from "react";
import { Activity, ArrowDown, ArrowRight, Clock3, ExternalLink, LoaderCircle, MapPin, MessageCircle, MousePointer2, RefreshCw, ShieldCheck } from "lucide-react";
import type { Business, BusinessActivity, ConversationSummary, FollowUpStatus } from "@/lib/types";
import { ConversationDetailPanel, FollowUpBadge } from "./conversation-detail";
import { inboxDate, inboxEndpoint } from "./inbox-data";
import { useInboxPage } from "./use-inbox-page";
import { Notice } from "./shared";

export function InboxPanel({ business }: { business: Business }) {
  const [view, setView] = useState<"conversations" | "activity">("conversations");
  const [filter, setFilter] = useState<"all" | "followup">("all");
  const [revision, setRevision] = useState(0);
  return <div className="ob-inbox-panel">
    <div className="ob-page-heading"><div><span className="ob-eyebrow">STAY IN THE CONVERSATION</span><h1>Your customers, a little closer.</h1><p>Conversations and interactions with {business.name}.</p></div><button className="ob-button ob-button-outline" onClick={() => setRevision(current => current + 1)}><RefreshCw size={15} /> Refresh</button></div>
    <div className="ob-inbox-tabs" aria-label="Inbox view"><button className={view === "conversations" ? "is-active" : ""} aria-pressed={view === "conversations"} onClick={() => setView("conversations")}><MessageCircle size={17} /> Conversations</button><button className={view === "activity" ? "is-active" : ""} aria-pressed={view === "activity"} onClick={() => setView("activity")}><Activity size={17} /> Map activity</button></div>
    <div className="ob-inbox-retention"><Clock3 size={16} /><p>Conversations and follow-ups are kept for 90 days from the start of each conversation. Map activity is kept for 90 days. Only records collected since this inbox became available appear here.</p></div>
    {view === "conversations" ? <>
      <div className="ob-inbox-filters" aria-label="Filter conversations"><button className={filter === "all" ? "is-active" : ""} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All conversations</button><button className={filter === "followup" ? "is-active" : ""} aria-pressed={filter === "followup"} onClick={() => setFilter("followup")}>Follow-up requests</button></div>
      <ConversationInbox key={`${business.id}:${filter}:${revision}`} businessId={business.id} filter={filter} />
    </> : <ActivityFeed key={`${business.id}:${revision}`} businessId={business.id} />}
  </div>;
}

function ConversationInbox({ businessId, filter }: { businessId: string; filter: "all" | "followup" }) {
  const page = useInboxPage<ConversationSummary>(`${inboxEndpoint(businessId, "conversations")}?filter=${filter}`, "conversations");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const lastSelected = useRef<HTMLButtonElement | null>(null);

  function onStatusSaved(id: string, status: FollowUpStatus) {
    page.setItems(current => current.map(item => item.id === id ? { ...item, followUpStatus: status } : item));
  }

  function returnToList() {
    setSelectedId(null);
    requestAnimationFrame(() => lastSelected.current?.focus());
  }

  return <div className={`ob-inbox-workspace ${selectedId ? "has-selection" : ""}`}>
    <section className="ob-conversation-list" aria-label="Saved conversations">
      <div className="ob-conversation-list-heading"><h2>{filter === "followup" ? "Follow-up requests" : "Conversations"}</h2><span>{page.items.length} loaded</span></div>
      {page.items.length > 0 && <ul>{page.items.map(conversation => <li key={conversation.id}><ConversationListItem conversation={conversation} selected={selectedId === conversation.id} onSelect={element => { lastSelected.current = element; setSelectedId(conversation.id); }} /></li>)}</ul>}
      <div className="ob-inbox-list-feedback"><Notice message={page.error} />{page.error && <button className="ob-button ob-button-outline" onClick={page.retry} disabled={page.loading}><RefreshCw size={14} /> Try again</button>}
        {page.loading && <div className="ob-inbox-loading" role="status"><LoaderCircle size={18} className="ob-spin" /> Loading conversations…</div>}
        {!page.loading && !page.error && page.items.length === 0 && <InboxEmpty followupsOnly={filter === "followup"} />}
        {page.nextCursor && !page.error && <button className="ob-button ob-button-outline ob-inbox-more" disabled={page.loading} onClick={page.loadMore}><ArrowDown size={15} /> Load more conversations</button>}
      </div>
    </section>
    {selectedId ? <ConversationDetailPanel key={selectedId} businessId={businessId} conversationId={selectedId} onBack={returnToList} onStatusSaved={onStatusSaved} /> : <div className="ob-inbox-placeholder"><span><MessageCircle size={30} /></span><h2>A place to pick up the conversation.</h2><p>Select a conversation to read the questions customers asked, the answers they received, and any follow-up request.</p><div><ShieldCheck size={15} /> Contact details are shared by customer consent.</div></div>}
  </div>;
}

export function ConversationListItem({ conversation, selected, onSelect }: { conversation: ConversationSummary; selected: boolean; onSelect: (element: HTMLButtonElement) => void }) {
  return <button type="button" className={`ob-conversation-row ${selected ? "is-selected" : ""}`} aria-pressed={selected} onClick={event => onSelect(event.currentTarget)}>
    <span className="ob-conversation-row-top"><strong>Customer conversation</strong><ArrowRight size={14} /></span>
    <span className="ob-conversation-preview">{conversation.lastMessagePreview || "A customer requested a follow-up."}</span>
    <span className="ob-conversation-row-bottom"><time dateTime={conversation.updatedAt} title={inboxDate(conversation.updatedAt)}>{inboxDate(conversation.updatedAt, true)}</time>{conversation.followUpStatus ? <FollowUpBadge status={conversation.followUpStatus} /> : <span>{conversation.messageCount} {conversation.messageCount === 1 ? "message" : "messages"}</span>}</span>
  </button>;
}

export function InboxEmpty({ followupsOnly = false }: { followupsOnly?: boolean }) {
  return <div className="ob-inbox-empty"><MessageCircle size={29} /><h3>{followupsOnly ? "No follow-up requests yet." : "Your next conversation starts here."}</h3><p>{followupsOnly ? "When a customer asks your business to get in touch and shares their details, the request will appear here." : "New saved chats with your business will appear here, including conversations from customers who haven’t signed in."}</p></div>;
}

const activityLabels = {
  business_card_open: { label: "Business card opened", description: "Your place was opened on the map.", icon: MousePointer2 },
  chat_open: { label: "Assistant opened", description: "Someone opened your business assistant.", icon: MessageCircle },
  directions_click: { label: "Directions opened", description: "A customer chose to get directions.", icon: MapPin },
  business_website_click: { label: "Website opened", description: "A customer followed your website link.", icon: ExternalLink },
} as const;

function ActivityFeed({ businessId }: { businessId: string }) {
  const page = useInboxPage<BusinessActivity>(inboxEndpoint(businessId, "activity"), "events");
  return <section className="ob-card ob-activity-card" aria-labelledby="activity-heading"><div className="ob-card-heading"><div><span className="ob-eyebrow">SMALL MOMENTS OF INTEREST</span><h2 id="activity-heading">Around your place</h2><p>Map actions without visitor names, contact details, or individual tracking.</p></div><Activity size={23} /></div>
    <Notice message={page.error} />{page.error && <button className="ob-button ob-button-outline" disabled={page.loading} onClick={page.retry}><RefreshCw size={14} /> Try again</button>}
    {page.items.length > 0 && <ol className="ob-activity-list" aria-label="Business activity">{page.items.map(event => <ActivityItem key={event.id} activity={event} />)}</ol>}
    {page.loading && <div className="ob-inbox-loading" role="status"><LoaderCircle size={19} className="ob-spin" /> Loading activity…</div>}
    {!page.loading && !page.error && page.items.length === 0 && <div className="ob-inbox-empty"><MousePointer2 size={30} /><h3>A little quiet around here.</h3><p>New card views, assistant opens, directions, and website clicks will appear as customers explore your business.</p></div>}
    {page.nextCursor && !page.error && <button className="ob-button ob-button-outline ob-inbox-more" disabled={page.loading} onClick={page.loadMore}><ArrowDown size={15} /> Load more activity</button>}
    <p className="ob-activity-note">These are recorded actions, not a count of unique people or completed visits.</p>
  </section>;
}

export function ActivityItem({ activity }: { activity: BusinessActivity }) {
  const item = activityLabels[activity.event];
  return <li className="ob-activity-row"><span className="ob-activity-icon"><item.icon size={19} /></span><div><strong>{item.label}</strong><p>{item.description}</p></div><time dateTime={activity.createdAt} title={inboxDate(activity.createdAt)}>{inboxDate(activity.createdAt, true)}</time></li>;
}
