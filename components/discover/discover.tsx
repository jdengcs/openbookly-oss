"use client";

import dynamic from "next/dynamic";
import { SUPPORT_EMAIL } from "@/lib/site";
import { CommunityPresence } from "@/components/community/community-presence";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, BedDouble, BookOpen, ChevronRight, Coffee, Compass, Crosshair, List, LoaderCircle, Map, MapPin, Search, ShoppingBag, Sparkles, Star, Store, UtensilsCrossed, Wrench, X } from "lucide-react";
import type { MapBounds, Place, SearchViewport } from "@/lib/types";
import { isPlaceId, parseSearch, safePublicUrl, validBounds } from "@/lib/place-data";
import { trackAction } from "@/lib/analytics";
import { trackBusinessAction } from "@/lib/business-interactions";
import { DiscoveryLinks } from "./discovery-links";
import { DiscoverBrand } from "./brand";
import { consumerSearchIntent } from "./search-intent";
import { categoryLabel, ChatMessage, PlaceDetails, PlaceIcon } from "./place-details";
import type { MapCenter } from "./map-view";
import type { InitialArea } from "./initial-area";
import { HeaderAccount } from "./header-account";
import { GoogleAttribution } from "./google-attribution";
import "leaflet/dist/leaflet.css";
import "./discover.css";

const MapView = dynamic(() => import("./map-view"), { ssr: false, loading: () => <div className="ob-map-loading"><MapPin size={25} /><span>Unfolding the map…</span></div> });
const categories = [
  { id: "coffee", label: "Coffee", Icon: Coffee },
  { id: "restaurants", label: "Restaurants", Icon: UtensilsCrossed },
  { id: "shops", label: "Shopping", Icon: ShoppingBag },
  { id: "services", label: "Services", Icon: Wrench },
  { id: "stays", label: "Stays", Icon: BedDouble },
];

export function Discover({ initialArea }: { initialArea: InitialArea }) {
  const initialTitle = `Coffee near ${initialArea.city}`;
  const initialCenter = useRef<MapCenter>({ latitude: initialArea.latitude, longitude: initialArea.longitude });
  const [query, setQuery] = useState(initialTitle);
  const [resultTitle, setResultTitle] = useState(initialTitle);
  const [showInitialArea, setShowInitialArea] = useState(true);
  const [category, setCategory] = useState("coffee");
  const [places, setPlaces] = useState<Place[]>([]);
  const [premiumPlaces, setPremiumPlaces] = useState<Place[]>([]);
  const [visibleBounds, setVisibleBounds] = useState<MapBounds>();
  const [selected, setSelected] = useState<Place | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchError, setSearchError] = useState("");
  const [notice, setNotice] = useState("");
  const [areaOnly, setAreaOnly] = useState(false);
  const [toast, setToast] = useState("");
  const [center, setCenter] = useState<MapCenter>({ latitude: initialArea.latitude, longitude: initialArea.longitude });
  const [viewport, setViewport] = useState<SearchViewport>();
  const [movedCenter, setMovedCenter] = useState<MapCenter | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationFallback, setLocationFallback] = useState<{ query: string; category: string } | null>(null);
  const [mobileView, setMobileView] = useState<"map" | "list">("map");
  const [threads, setThreads] = useState<Record<string, ChatMessage[]>>({});
  const [conversationIds, setConversationIds] = useState<Record<string, string | undefined>>({});
  const searchAbort = useRef<AbortController | null>(null);
  const directPlaceAbort = useRef<AbortController | null>(null);
  const lastSearch = useRef<{ query: string; center: MapCenter; category: string; title: string; bounds?: MapBounds }>({ query: "", center: { latitude: initialArea.latitude, longitude: initialArea.longitude }, category: "coffee", title: initialTitle });
  const searchInput = useRef<HTMLInputElement>(null);
  const viewportCenter = useRef<MapCenter>({ latitude: initialArea.latitude, longitude: initialArea.longitude });
  const viewportBounds = useRef<MapBounds | undefined>(undefined);
  const areaSearchQuery = useRef("");
  const locationRequest = useRef(0);
  const trackedPageView = useRef(false);
  const selectedId = selected?.id;

  useEffect(() => {
    if (!visibleBounds || process.env.NEXT_PUBLIC_GOOGLE_MAPS_ENABLED !== "true" || !process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(Object.entries(visibleBounds).map(([key, value]) => [key, String(value)]));
      void fetch(`/api/places/premium?${params}`, { signal: controller.signal })
        .then(async response => response.ok ? response.json() : null)
        .then(data => { if (!controller.signal.aborted && Array.isArray(data?.places)) setPremiumPlaces(data.places); })
        .catch(() => { /* Optional highlights never interrupt map discovery. */ });
    }, 600);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [visibleBounds]);

  useEffect(() => {
    // Google's official card loads its own details; do not duplicate its contact
    // lookup or export those details out of the component.
    if (!selectedId || selectedId.startsWith("google:")) return;
    const controller = new AbortController();
    void fetch(`/api/places/${encodeURIComponent(selectedId)}`, { signal: controller.signal })
      .then(async response => response.ok ? response.json() : null)
      .then(data => {
        if (controller.signal.aborted || data?.place?.id !== selectedId) return;
        const detail = data.place;
        setSelected(current => current?.id === selectedId ? {
          ...current,
          website: safePublicUrl(detail.website),
          phone: typeof detail.phone === "string" ? detail.phone.slice(0, 80) : undefined,
          claimed: detail.claimed === true,
          premium: detail.premium === true,
        } : current);
      }).catch(() => { /* Keep the immediately available search card. */ });
    return () => controller.abort();
  }, [selectedId]);

  const runSearch = useCallback(async (searchQuery: string, searchCenter: MapCenter, nextCategory: string, title: string, initial = false, requestedBounds?: MapBounds | null) => {
    searchAbort.current?.abort();
    directPlaceAbort.current?.abort();
    locationRequest.current += 1;
    setLocating(false);
    const controller = new AbortController();
    searchAbort.current = controller;
    const searchBounds = requestedBounds === null || initial ? undefined : requestedBounds || viewportBounds.current;
    lastSearch.current = { query: searchQuery, center: searchCenter, category: nextCategory, title, bounds: searchBounds };
    setLoading(true);
    if (!initial) setShowInitialArea(false);
    setLocationFallback(null);
    setToast("");
    setSearchError("");
    setNotice("");
    setSelected(null);
    setResultTitle(title);
    setMovedCenter(null);
    const timeout = window.setTimeout(() => controller.abort("timeout"), 45_000);
    try {
      const params = new URLSearchParams({ q: searchQuery, lat: String(searchCenter.latitude), lng: String(searchCenter.longitude) });
      if (nextCategory) params.set("category", nextCategory);
      if (searchBounds) for (const [key, value] of Object.entries(searchBounds)) params.set(key, String(value));
      const response = await fetch(`/api/places?${params}`, { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Place search is taking a break. Please try again in a moment.");
      if (!Array.isArray(data.places)) throw new Error("We couldn’t read these search results. Please try again.");
      if (!controller.signal.aborted) {
        setPlaces(data.places.filter((place: Place) => typeof place.id === "string" && typeof place.name === "string" && Number.isFinite(place.latitude) && Number.isFinite(place.longitude)));
        setNotice(typeof data.message === "string" ? data.message : "");
        setAreaOnly(data.intent === "area");
        const area = data.viewport;
        if (area && Number.isFinite(area.center?.latitude) && Number.isFinite(area.center?.longitude)) {
          const nextViewport = { center: area.center, bounds: validBounds(area.bounds), zoom: typeof area.zoom === "number" ? area.zoom : undefined, label: typeof area.label === "string" ? area.label : undefined };
          setViewport(nextViewport);
          if (data.intent === "area" && nextViewport.label) setResultTitle(nextViewport.label);
          setCenter(nextViewport.center);
          viewportCenter.current = nextViewport.center;
          viewportBounds.current = nextViewport.bounds;
          areaSearchQuery.current = parseSearch(searchQuery).location || nextCategory ? parseSearch(searchQuery).query : "";
        } else {
          setViewport(undefined);
          areaSearchQuery.current = parseSearch(searchQuery).query;
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted || controller.signal.reason === "timeout") {
        setPlaces([]);
        setSearchError(controller.signal.reason === "timeout" ? "The search took longer than expected. Please try again." : cause instanceof Error ? cause.message : "We couldn’t search for places. Please try again.");
      }
    } finally {
      window.clearTimeout(timeout);
      if (!controller.signal.aborted || controller.signal.reason === "timeout") setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!trackedPageView.current) { trackedPageView.current = true; trackAction("page_view_map"); }
    // Coordinates drive the first lookup, avoiding city-name ambiguity or a
    // second geocoder choosing a different city with the same name.
    void runSearch("", initialCenter.current, "coffee", initialTitle, true);
    const placeId = new URLSearchParams(window.location.search).get("place");
    if (placeId && isPlaceId(placeId)) {
      const controller = new AbortController();
      directPlaceAbort.current = controller;
      void fetch(`/api/places/${encodeURIComponent(placeId)}`, { signal: controller.signal })
        .then(async response => response.ok ? response.json() : null)
        .then(data => {
          if (controller.signal.aborted) return;
          if (data?.place?.id === placeId) { setSelected(data.place); trackAction("business_card_open"); trackBusinessAction(placeId, "business_card_open"); }
          else setToast("That place couldn’t be opened. Search for it on the map to try again.");
        }).catch(() => { if (!controller.signal.aborted) setToast("That place couldn’t be opened. Try searching for it again."); });
    }
    return () => { searchAbort.current?.abort(); directPlaceAbort.current?.abort(); locationRequest.current += 1; };
  }, [runSearch, initialTitle]);
  useEffect(() => {
    if (!toast || locationFallback) return;
    const timer = window.setTimeout(() => setToast(""), 8000);
    return () => window.clearTimeout(timer);
  }, [toast, locationFallback]);

  useEffect(() => {
    if (!selected) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setSelected(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selected]);

  function selectPlace(place: Place) {
    directPlaceAbort.current?.abort();
    if (selected?.id !== place.id) { trackAction("business_card_open"); trackBusinessAction(place.id, "business_card_open"); }
    setSelected(place);
  }
  function chooseCategory(id: string) {
    trackAction("category_select");
    const next = category === id ? "" : id;
    setCategory(next);
    const label = categories.find((item) => item.id === next)?.label || "Places";
    setQuery("");
    const searchCenter = movedCenter || viewportCenter.current;
    void runSearch("", searchCenter, next, `${label} in this area`);
  }
  function locate(searchQuery = "", nextCategory = category) {
    trackAction("location_request");
    const requestId = ++locationRequest.current;
    const fallback = { query: searchQuery, category: nextCategory };
    setToast("");
    setLocationFallback(null);
    const unavailable = () => {
      if (requestId !== locationRequest.current) return;
      setLocating(false);
      setLocationFallback(fallback);
      setToast("We couldn’t access your location. Allow location in your browser, or explore around the current map.");
    };
    if (!navigator.geolocation) { unavailable(); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition((position) => {
      if (requestId !== locationRequest.current) return;
      const nextCenter = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      setCenter(nextCenter);
      setLocating(false);
      setQuery(searchQuery ? `${searchQuery} near me` : "");
      void runSearch(searchQuery, nextCenter, nextCategory, `${searchQuery || categories.find((item) => item.id === nextCategory)?.label || "Places"} near you`, false, null);
    }, unavailable, { timeout: 12_000, maximumAge: 300_000 });
  }
  function searchThisArea() {
    trackAction("search_area");
    const nextCenter = movedCenter || viewportCenter.current;
    setCenter(nextCenter);
    const localQuery = areaSearchQuery.current;
    setQuery(localQuery);
    void runSearch(localQuery, nextCenter, category, `${localQuery || categories.find((item) => item.id === category)?.label || "Places"} in this area`);
  }

  return (
    <main className={`ob-discover ob-mobile-${mobileView}${selected ? " ob-has-selection" : ""}`}>
      <a className="ob-skip-link" href="#place-results">Skip to places</a>
      <header className="ob-header">
        <DiscoverBrand />
        <form className="ob-search" role="search" onSubmit={(event) => {
          event.preventDefault();
          if (!query.trim()) { searchInput.current?.focus(); return; }
          trackAction("search_submit");
          const intent = consumerSearchIntent(query);
          setCategory(intent.category);
          if (intent.nearMe) locate(intent.query, intent.category);
          else void runSearch(intent.query, movedCenter || viewportCenter.current, intent.category, query.trim());
        }}>
          <Search size={20} aria-hidden="true" />
          <input ref={searchInput} type="search" aria-label="Search businesses, cities, or addresses" placeholder="Search businesses, cities, or ZIP codes…" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={200} />
          {query && <button type="button" className="ob-clear-search" aria-label="Clear search" onClick={() => { setQuery(""); searchInput.current?.focus(); }}><X size={15} /></button>}
          <button className="ob-search-submit" type="submit" aria-label="Search places"><ArrowRight size={19} /></button>
        </form>
        <nav className="ob-header-links" aria-label="Main navigation">
          <Link href="/for-businesses" className="ob-for-business"><Store size={16} />For businesses <ArrowUpRight size={14} /></Link>
          <HeaderAccount />
        </nav>
      </header>
      <div className="ob-explore-toolbar">
        <div className="ob-toolbar-label"><span className="ob-status-dot" />A world of places. A little more connection.</div>
        <nav className="ob-categories" aria-label="Place categories">
          <button type="button" className={`ob-category${!category ? " is-active" : ""}`} aria-pressed={!category} onClick={() => { trackAction("category_select"); setCategory(""); setQuery(""); void runSearch("", movedCenter || viewportCenter.current, "", "Places in this area"); }}><Compass size={16} />Explore all</button>
          <span className="ob-category-divider" />
          {categories.map(({ id, label, Icon }) => <button type="button" key={id} className={`ob-category${category === id ? " is-active" : ""}`} aria-pressed={category === id} onClick={() => chooseCategory(id)}><Icon size={16} />{label}</button>)}
        </nav>
      </div>
      <CommunityPresence />
      <div className="ob-workspace">
        <aside className="ob-sidebar" id="place-results" aria-label="Places and business details">
          {selected ? <PlaceDetails key={selected.id} place={selected} messages={threads[selected.id] || []} onMessagesChange={(messages) => setThreads((current) => ({ ...current, [selected.id]: messages }))} conversationId={conversationIds[selected.id]} onConversationChange={(id) => setConversationIds(current => ({ ...current, [selected.id]: id }))} onClose={() => setSelected(null)} /> : <>
            <div className="ob-results-scroll">
              <div className="ob-sidebar-intro">
                <div className="ob-eyebrow"><Compass size={13} /> CONNECT ON YOUR SCHEDULE</div>
                <h1>Find local businesses.<br /><span>Ask away.</span></h1>
                <p>Explore local businesses on a map and ask questions with AI. Free to explore, with no sign-in required.</p>
              </div>
              <div className="ob-results-heading"><div><h2>{resultTitle}</h2><p aria-live="polite">{loading ? "Finding places worth a closer look…" : areaOnly ? "Explore the area, then choose what interests you" : `${places.length} ${places.length === 1 ? "place" : "places"} to explore`}</p></div><span className="ob-results-symbol"><MapPin size={18} /></span></div>
              {showInitialArea && <p className="ob-initial-area-note">{initialArea.source === "approximate" ? "Starting from your approximate area. Search anywhere, or use your location for nearby places." : "We couldn’t estimate your area. Start in New York, search anywhere, or use your location."}</p>}
              {notice && <p className="ob-search-notice" role="status">{notice}</p>}
              {loading ? <div className="ob-loading-results" role="status" aria-label="Loading places">{[0, 1, 2, 3, 4].map((item) => <div className="ob-result-skeleton" key={item}><div /><span><i /><i /><i /></span></div>)}</div> : searchError ? <div className="ob-empty-state" role="alert"><span><Compass size={27} /></span><h3>A small detour.</h3><p>{searchError}</p><button type="button" className="ob-primary-button" onClick={() => { const previous = lastSearch.current; void runSearch(previous.query, previous.center, previous.category, previous.title, false, previous.bounds || null); }}>Try search again <ArrowRight size={15} /></button></div> : !places.length ? <div className="ob-empty-state"><span><Search size={27} /></span><h3>{areaOnly ? "Make yourself local." : "A little further afield?"}</h3><p>{areaOnly ? "Choose a category to find places around here. On Google Maps, you can also select a business directly on the map." : "No places found for this search. Try a business name, another category, or a nearby city."}</p><button type="button" className="ob-primary-button" onClick={() => areaOnly ? chooseCategory("coffee") : searchInput.current?.focus()}>{areaOnly ? "Find coffee nearby" : "Try another search"} <ArrowRight size={15} /></button></div> : <div className="ob-results-list">{places.map((place, index) => <button type="button" key={place.id} className={`ob-result-card${place.premium ? " is-premium" : ""}`} onClick={() => selectPlace(place)} aria-label={`Explore ${place.name}, ${place.address}`}>
                <span className={`ob-result-icon ob-icon-tone-${index % 4}`}><PlaceIcon category={place.category} />{place.premium && <span className="ob-result-star" aria-label="Premium"><Star size={10} fill="currentColor" /></span>}</span>
                <span className="ob-result-content"><span className="ob-result-name">{place.name}</span><span className="ob-result-category">{categoryLabel(place.category)}{place.claimed && <span className="ob-claimed-dot" title="Business-managed profile" />}</span><span className="ob-result-address">{place.address || "Explore this place on the map"}</span><span className="ob-result-ask"><Sparkles size={11} /> Ask about this place <ArrowUpRight size={11} /></span></span><ChevronRight size={16} className="ob-result-chevron" />
              </button>)}</div>}
              {places.some(place => place.source === "google") && <div style={{ margin: "0 24px" }}><GoogleAttribution attributions={places.flatMap(place => place.attributions || [])} /></div>}
              <div className="ob-knowledge-card"><div className="ob-knowledge-art" aria-hidden="true"><BookOpen size={24} /><span><Sparkles size={13} /></span></div><h3>Less searching.<br />More knowing.</h3><p>Opening hours, offerings, the little details. Select a place and start a conversation.</p><span>Free to explore. Free to ask. <ArrowUpRight size={13} /></span></div>
              <DiscoveryLinks />
              <Link href="/for-businesses" className="ob-business-invite"><Store size={19} /><span>Run a local business?<strong>Put your knowledge on the map.</strong></span><ArrowUpRight size={17} /></Link>
            </div>
            <footer className="ob-sidebar-footer"><span>Connect with businesses, anytime.</span><nav aria-label="Legal and contact"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href={`mailto:${SUPPORT_EMAIL}`}>Contact</a></nav></footer>
          </>}
        </aside>
        <section className="ob-map" aria-label="Discover places on the map">
          <MapView places={places} premiumPlaces={premiumPlaces} selectedPlace={selected} selectedId={selected?.id || null} center={center} viewport={viewport} onSelect={selectPlace} onMove={(point, userInitiated, bounds) => { viewportCenter.current = point; if (bounds) { viewportBounds.current = bounds; setVisibleBounds(bounds); } if (userInitiated) setMovedCenter(point); }} />
          <div className="ob-map-top"><div className="ob-map-context"><span className="ob-map-context-icon"><Compass size={17} /></span><div><span>{showInitialArea ? initialArea.source === "approximate" ? "YOUR APPROXIMATE AREA" : "STARTING IN NEW YORK" : "YOUR NEXT DISCOVERY"}</span><strong>{resultTitle}</strong></div></div></div>
          {movedCenter && <button type="button" className="ob-search-area" onClick={searchThisArea} disabled={loading}>{loading ? <LoaderCircle size={15} className="ob-spin" /> : <Search size={15} />}Search this area</button>}
          <button type="button" className="ob-locate-button" aria-label="Find places near my location" title="Use my location" onClick={() => locate()} disabled={locating}>{locating ? <LoaderCircle size={19} className="ob-spin" /> : <Crosshair size={20} />}</button>
          <div className="ob-map-note"><BookOpen size={17} /><span>There’s more to a place than a pin.<strong>Pick one. Ask away.</strong></span></div>
          {(places.some((place) => place.premium) || premiumPlaces.length > 0) && <div className="ob-premium-legend"><Star size={13} fill="currentColor" /> Premium business</div>}
        </section>
      </div>
      <button type="button" className="ob-mobile-view-toggle" onClick={() => { setSelected(null); setMobileView((view) => view === "map" ? "list" : "map"); }}>{mobileView === "map" ? <List size={17} /> : <Map size={17} />}{mobileView === "map" ? `Show list${places.length ? ` · ${places.length}` : ""}` : "Show map"}</button>
      {toast && <div className="ob-toast" role="alert"><MapPin size={18} /><p>{toast}</p>{locationFallback && <button type="button" className="ob-toast-action" onClick={() => {
        const fallback = locationFallback;
        setQuery(fallback.query);
        void runSearch(fallback.query, movedCenter || viewportCenter.current, fallback.category, `${fallback.query || categories.find((item) => item.id === fallback.category)?.label || "Places"} in this area`);
      }}>Use current map</button>}<button type="button" aria-label="Dismiss message" onClick={() => { setToast(""); setLocationFallback(null); }}><X size={16} /></button></div>}
    </main>
  );
}
