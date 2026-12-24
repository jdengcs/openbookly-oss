"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { ArrowRight, BookOpen, Check, FileText, LoaderCircle, Plus, RefreshCw, Sparkles, Trash2, Upload, X } from "lucide-react";
import type { Business, KnowledgeDocument } from "@/lib/types";
import { trackAction } from "@/lib/analytics";
import { apiRequest, Notice, readableError } from "./shared";

const MAX_CHARACTERS = 100_000;

export function KnowledgePanel({ business, onCountChange }: { business: Business; onCountChange: (count: number) => void }) {
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { const result = await apiRequest<{ documents: KnowledgeDocument[] }>(`/api/businesses/${business.id}/knowledge`); setDocuments(result.documents); }
    catch (cause) { setError(readableError(cause)); }
    finally { setLoading(false); }
  }, [business.id]);
  useEffect(() => { void load(); }, [load]);

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(""); setSuccess("");
    if (!/\.(txt|md)$/i.test(file.name)) { setError("Please choose a plain text (.txt) or Markdown (.md) file."); return; }
    if (file.size > 400_000) { setError("This file is too large. Choose a file under 400 KB with up to 100,000 characters."); return; }
    try {
      const text = await file.text();
      if (text.includes("\0")) throw new Error("This file doesn’t look like plain text. Please upload a .txt or .md document.");
      if (text.length > MAX_CHARACTERS) throw new Error("This file is too long. Each note can contain up to 100,000 characters.");
      if (!text.trim()) throw new Error("This file is empty. Add some text before uploading it.");
      setTitle(file.name.replace(/\.(txt|md)$/i, "").slice(0, 160)); setContent(text); setEditing(true);
    } catch (cause) { setError(readableError(cause)); }
  }

  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setSuccess("");
    try {
      const result = await apiRequest<{ document: KnowledgeDocument }>(`/api/businesses/${business.id}/knowledge`, { method: "POST", body: JSON.stringify({ title: title.trim(), content: content.trim() }) });
      trackAction("knowledge_upload");
      const next = [result.document, ...documents]; setDocuments(next); onCountChange(next.length);
      setTitle(""); setContent(""); setEditing(false); setSuccess("Your knowledge note has been saved. Your assistant can now use it to answer customer questions.");
    } catch (cause) { setError(readableError(cause)); }
    finally { setSaving(false); }
  }

  async function remove(document: KnowledgeDocument) {
    setDeleting(document.id); setError(""); setSuccess("");
    try {
      await apiRequest(`/api/businesses/${business.id}/knowledge/${document.id}`, { method: "DELETE" });
      trackAction("knowledge_delete");
      const next = documents.filter(item => item.id !== document.id); setDocuments(next); onCountChange(next.length); setConfirmDelete(null);
      setSuccess(`“${document.title}” has been removed from your assistant’s knowledge.`);
    } catch (cause) { setError(readableError(cause)); }
    finally { setDeleting(null); }
  }

  return <><div className="ob-page-heading"><div><span className="ob-eyebrow">NOBODY KNOWS YOUR BUSINESS LIKE YOU</span><h1>A little knowledge goes a long way.</h1><p>Give your assistant the details that make its answers yours.</p></div>{!editing && documents.length > 0 && <button className="ob-button ob-button-primary" onClick={() => { setEditing(true); setError(""); setSuccess(""); }}><Plus size={17} /> Add knowledge</button>}</div><Notice message={error} /><Notice message={success} kind="success" />
    <input ref={inputRef} className="ob-sr-only" type="file" accept=".txt,.md,text/plain,text/markdown" onChange={readFile} tabIndex={-1} aria-label="Choose a text or Markdown knowledge file" />
    {editing ? <section className="ob-card ob-knowledge-editor"><div className="ob-card-heading"><div><span className="ob-small-label">A NOTE FOR YOUR ASSISTANT</span><h2>What should your customers know?</h2></div><button className="ob-icon-button" aria-label="Close knowledge editor" disabled={saving} onClick={() => { setEditing(false); setTitle(""); setContent(""); }}><X size={20} /></button></div><form className="ob-form" onSubmit={save}><label htmlFor="knowledge-title">Note title<input id="knowledge-title" placeholder="e.g. Our services and frequently asked questions" value={title} onChange={event => setTitle(event.target.value)} required maxLength={160} /></label><label htmlFor="knowledge-content">Your knowledge<textarea id="knowledge-content" rows={13} placeholder={"Tell your assistant about your business. For example:\n\nWhat we do\nWe’re a neighborhood café serving seasonal coffee and homemade pastries.\n\nGood to know\nOur patio is dog friendly. We have oat and almond milk.\n\nFrequently asked questions\nDo you take reservations? We welcome walk-ins."} value={content} onChange={event => setContent(event.target.value)} required minLength={1} maxLength={MAX_CHARACTERS} /></label><div className="ob-editor-meta"><button type="button" onClick={() => inputRef.current?.click()} className="ob-text-link"><Upload size={15} /> Load a .txt or .md file</button><span>{content.length.toLocaleString()} / 100,000 characters</span></div><div className="ob-knowledge-privacy"><BookOpen size={19} /><p>These notes are used in answers to customers. Only include information you’re happy to share publicly. Keep passwords, payment information, and private customer details out.</p></div><div className="ob-form-actions"><button type="button" className="ob-button ob-button-outline" onClick={() => { setEditing(false); setTitle(""); setContent(""); }} disabled={saving}>Cancel</button><button className="ob-button ob-button-primary" disabled={saving || !title.trim() || !content.trim()}>{saving ? <LoaderCircle className="ob-spin" size={17} /> : <Check size={17} />}{saving ? "Saving knowledge…" : "Save knowledge"}</button></div></form></section> : loading ? <div className="ob-panel-loading" role="status"><LoaderCircle size={22} className="ob-spin" /><p>Opening your knowledge base…</p></div> : error && documents.length === 0 ? <div className="ob-empty-card"><BookOpen size={32} /><h2>Let’s try that again.</h2><p>We couldn’t load your saved knowledge.</p><button className="ob-button ob-button-outline" onClick={load}><RefreshCw size={16} /> Retry</button></div> : documents.length === 0 ? <section className="ob-knowledge-empty"><div className="ob-knowledge-empty-art"><span><FileText size={32} /></span><Sparkles size={22} /></div><span className="ob-eyebrow">YOUR FIRST NOTE IS THE START OF SOMETHING</span><h2>Turn what you know<br />into helpful answers.</h2><p>Paste your FAQs, menu, services, or policies.<br />Your assistant takes it from there.</p><div className="ob-empty-actions"><button className="ob-button ob-button-primary" onClick={() => setEditing(true)}><Plus size={17} /> Write a knowledge note</button><button className="ob-button ob-button-outline" onClick={() => inputRef.current?.click()}><Upload size={17} /> Upload a text file</button></div><span className="ob-file-hint">Plain text (.txt) or Markdown (.md) · Up to 100,000 characters per note</span></section> : <section className="ob-card ob-knowledge-list"><div className="ob-card-heading"><div><h2>Your shared knowledge <span className="ob-count-pill">{documents.length}</span></h2><p>Up to 50 notes and 2 million characters per business. Saved notes are ready immediately.</p></div><button className="ob-text-link" onClick={() => inputRef.current?.click()}><Upload size={15} /> Upload file</button></div>{documents.map(document => <article className="ob-document" key={document.id}><div className="ob-document-row"><span className="ob-document-icon"><FileText size={21} /></span><button className="ob-document-title" aria-expanded={expanded === document.id} onClick={() => setExpanded(expanded === document.id ? null : document.id)}><strong>{document.title}</strong><small>Added {new Date(document.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} · {document.content.length.toLocaleString()} characters</small></button><span className="ob-document-ready"><span className="ob-live-dot" /> Ready</span><button className="ob-icon-button ob-delete-button" aria-label={`Delete ${document.title}`} onClick={() => setConfirmDelete(confirmDelete === document.id ? null : document.id)} disabled={!!deleting}><Trash2 size={17} /></button></div>{expanded === document.id && <div className="ob-document-preview">{document.content}</div>}{confirmDelete === document.id && <div className="ob-delete-confirmation"><p>Remove “{document.title}”? Your assistant will stop using this note.</p><div><button className="ob-button ob-button-outline" disabled={!!deleting} onClick={() => setConfirmDelete(null)}>Keep note</button><button className="ob-button ob-button-danger" onClick={() => remove(document)} disabled={!!deleting}>{deleting === document.id ? <LoaderCircle className="ob-spin" size={15} /> : <Trash2 size={15} />} Remove note</button></div></div>}</article>)}</section>}
    {!editing && <section className="ob-knowledge-suggestions"><h3>Not sure where to start?</h3><div>{[{ title: "The everyday questions", text: "Opening hours, parking, accessibility, and pet policies." }, { title: "What you do best", text: "Your services, menu, specialities, and what’s included." }, { title: "The helpful details", text: "Booking, cancellations, delivery, and what to bring." }].map(suggestion => <button key={suggestion.title} onClick={() => { setTitle(suggestion.title); setContent(""); setEditing(true); }}><strong>{suggestion.title}<ArrowRight size={15} /></strong><span>{suggestion.text}</span></button>)}</div><p>AI can make mistakes. Keep your notes accurate and current so customers get the most useful answers.</p></section>}
  </>;
}
