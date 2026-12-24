"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest, readableError } from "./shared";
import { appendInboxPage } from "./inbox-data";

export function useInboxPage<T extends { id: string }>(endpoint: string, field: "conversations" | "events") {
  const [items, setItems] = useState<T[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  const load = useCallback(async (cursor?: string) => {
    if (cursor && pending.current) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setLoading(true); setError("");
    const query = cursor ? `${endpoint.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` : "";
    try {
      const result = await apiRequest<{ conversations?: T[]; events?: T[]; nextCursor: string | null }>(`${endpoint}${query}`, { signal: request.signal, cache: "no-store" });
      if (request.signal.aborted) return;
      const page = result[field];
      if (!Array.isArray(page)) throw new Error("These records could not be loaded. Please try again.");
      setItems(current => cursor ? appendInboxPage(current, page) : page);
      setNextCursor(result.nextCursor);
    } catch (cause) {
      if (!request.signal.aborted) setError(readableError(cause));
    } finally {
      if (!request.signal.aborted) { pending.current = null; setLoading(false); }
    }
  }, [endpoint, field]);

  useEffect(() => { void load(); return () => pending.current?.abort(); }, [load]);

  return { items, setItems, nextCursor, loading, error, retry: () => load(items.length > 0 ? nextCursor || undefined : undefined), loadMore: () => nextCursor ? load(nextCursor) : Promise.resolve() };
}
