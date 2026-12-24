"use client";

import dynamic from "next/dynamic";
import { SUPPORT_EMAIL } from "@/lib/site";
import { CommunityPresence } from "@/components/community/community-presence";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, BedDouble, BookOpen, Coffee, Compass, Crosshair, List, LoaderCircle, Map, MapPin, Search, ShoppingBag, Star, Store, UtensilsCrossed, Wrench, X } from "lucide-react";
import type { MapBounds, Place, SearchViewport } from "@/lib/types";
import { isPlaceId, localBounds } from "@/lib/place-data";
import { trackAction } from "@/lib/analytics";
import { trackBusinessAction } from "@/lib/business-interactions";
import { DiscoveryLinks } from "./discovery-links";
import { DiscoverBrand } from "./brand";
import { HeaderAccount } from "./header-account";
import { PlaceDetails, type ChatMessage } from "./place-details";
import { GoogleSearchBox, GoogleSearchResults, type GoogleSearchRequest } from "./google-search";
import type { InitialArea } from "./initial-area";
import type { MapCenter } from "./map-view";
import "./discover.css";
import "./google-search.css";

const MapView = dynamic(() => import("./google-map-view"), { ssr: false, loading: () => <div className="ob-map-loading"><MapPin size={25} /><span>Loading Google Maps…</span></div> });
const categories = [
  { query: "coffee", label: "Coffee", Icon: Coffee }, { query: "restaurants", label: "Restaurants", Icon: UtensilsCrossed },
  { query: "shops", label: "Shopping", Icon: ShoppingBag }, { query: "local services", label: "Services", Icon: Wrench }, { query: "hotels", label: "Stays", Icon: BedDouble },
];
const geographic = /^(locality|sublocality|sublocality_level_\d|neighborhood|postal_code|administrative_area_level_\d|country)$/;

/** Public Google mode uses Google's autocomplete, text search, result list,
 * basemap and place card. Only chat and owner entitlements are Openbookly data. */
export function GoogleDiscover({ initialArea }: { initialArea: InitialArea }) {
  const [center, setCenter] = useState<MapCenter>({ latitude: initialArea.latitude, longitude: initialArea.longitude });
  const [bounds, setBounds] = useState<MapBounds>();
  const [viewport, setViewport] = useState<SearchViewport>({ center, zoom: 13 });
  const [places, setPlaces] = useState<Place[]>([]);
  const [premium, setPremium] = useState<Place[]>([]);
  const [selected, setSelected] = useState<Place | null>(null);
  const [request, setRequest] = useState<GoogleSearchRequest | null>(null);
  const [title, setTitle] = useState(initialArea.city);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [moved, setMoved] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mobileView, setMobileView] = useState<"map" | "list">("map");
  const [threads, setThreads] = useState<Record<string, ChatMessage[]>>({});
  const [conversationIds, setConversationIds] = useState<Record<string, string | undefined>>({});
  const [intentVersion, setIntentVersion] = useState(0);
  const selection = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const currentView = useRef({ center, bounds });
  const locationGeneration = useRef(0);

  useEffect(() => { const locationRequest = locationGeneration; trackAction("page_view_map"); return () => { selection.current?.abort(); locationRequest.current++; }; }, []);
  useEffect(() => {
    if (!bounds) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(Object.entries(bounds).map(([key, value]) => [key, String(value)]));
      void fetch(`/api/places/premium?${params}`, { signal: controller.signal }).then(async response => response.ok ? response.json() : null)
        .then(data => { if (!controller.signal.aborted && Array.isArray(data?.places)) setPremium(data.places); }).catch(() => {});
    }, 600);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [bounds]);

  const selectPlace = useCallback((place: Place) => {
    setIntentVersion(version => version + 1);
    selection.current?.abort();
    locationGeneration.current++; setLocating(false); setError("");
    setTitle(place.name);
    if (geographic.test(place.category)) {
      setSelected(null); setRequest(null); setPlaces([]); setLoading(false); setMoved(false);
      setCenter({ latitude: place.latitude, longitude: place.longitude });
      // Google identifies the result type. City/neighborhood zoom avoids an
      // offshore administrative extent obscuring the populated city itself.
      setViewport({ center: { latitude: place.latitude, longitude: place.longitude },
        ...(place.category === "locality" ? { zoom: 13 } : place.category === "postal_code" || /neighborhood|sublocality/.test(place.category) ? { zoom: 14 } : { bounds: place.viewport, zoom: 10 }) });
      return;
    }
    setSelected(place);
    setViewport({ center: { latitude: place.latitude, longitude: place.longitude }, zoom: 17 });
    trackAction("business_card_open"); trackBusinessAction(place.id, "business_card_open");
    // Native-map and deep-link lookups already include current entitlement.
    if (typeof place.claimed === "boolean") return;
    const controller = new AbortController(); selection.current = controller;
    // Resolve one selected ID for current owner entitlement and transient name.
    // Neither Google fields nor consumer identity are persisted by this lookup.
    void fetch(`/api/places/${encodeURIComponent(place.id)}`, { signal: controller.signal }).then(async response => response.ok ? response.json() : null)
      .then(data => { if (!controller.signal.aborted && data?.place?.id === place.id) { setSelected(data.place); setTitle(data.place.name); } }).catch(() => {});
  }, []);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("place");
    if (!id?.startsWith("google:") || !isPlaceId(id)) return;
    const controller = new AbortController();
    selection.current = controller;
    void fetch(`/api/places/${encodeURIComponent(id)}`, { signal: controller.signal }).then(async response => response.ok ? response.json() : null)
      .then(data => { if (!controller.signal.aborted && data?.place?.id === id) selectPlace(data.place); }).catch(() => {});
    return () => controller.abort();
  }, [selectPlace]);

  const search = useCallback((query: string, restrict = false) => {
    if (!query.trim()) return;
    setIntentVersion(version => version + 1);
    selection.current?.abort(); locationGeneration.current++; setLocating(false);
    setSelected(null); setError(""); setLoading(true); setMoved(false); setTitle(query.trim()); setPlaces([]);
    const view = currentView.current;
    setRequest({ id: ++sequence.current, query: query.trim().slice(0, 160), center: view.center, bounds: view.bounds, restrict });
    trackAction("search_submit");
  }, []);

  function locate() {
    setIntentVersion(version => version + 1);
    selection.current?.abort();
    trackAction("location_request");
    if (!navigator.geolocation) { setError("Your browser can’t provide a location. Search for your city instead."); return; }
    const generation = ++locationGeneration.current; setLocating(true);
    navigator.geolocation.getCurrentPosition(position => {
      if (generation !== locationGeneration.current) return;
      const next = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      setSelected(null); setRequest(null); setPlaces([]); setLoading(false); setError("");
      setCenter(next); setViewport({ center: next, zoom: 14 }); setTitle("Near you"); setMoved(false); setLocating(false);
    }, () => { if (generation === locationGeneration.current) { setLocating(false); setError("Location wasn’t available. Search for your city or use the current map."); } }, { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 });
  }

  return <main className={`ob-discover ob-native-google-discover ob-mobile-${mobileView}${selected ? " ob-has-selection" : ""}`}>
    <a className="ob-skip-link" href="#place-results">Skip to places</a>
    <header className="ob-header"><DiscoverBrand /><GoogleSearchBox bounds={bounds || localBounds(center.latitude, center.longitude)} intentKey={String(intentVersion)} onSearch={search} onSelect={selectPlace} /><nav className="ob-header-links" aria-label="Main navigation"><Link href="/for-businesses" className="ob-for-business"><Store size={16} />For businesses <ArrowUpRight size={14} /></Link><HeaderAccount /></nav></header>
    <div className="ob-explore-toolbar"><div className="ob-toolbar-label"><span className="ob-status-dot" />Connect with businesses, anytime.</div><nav className="ob-categories" aria-label="Place categories">
      <button type="button" className={`ob-category${!request ? " is-active" : ""}`} onClick={() => { setIntentVersion(version => version + 1); selection.current?.abort(); locationGeneration.current++; setLocating(false); setRequest(null); setPlaces([]); setSelected(null); setLoading(false); setError(""); setTitle("Explore nearby"); }}><Compass size={16} />Explore all</button><span className="ob-category-divider" />
      {categories.map(({ query, label, Icon }) => <button key={query} type="button" className={`ob-category${request?.query === query ? " is-active" : ""}`} onClick={() => search(query, true)}><Icon size={16} />{label}</button>)}
    </nav></div>
    <CommunityPresence />
    <div className="ob-workspace"><aside className="ob-sidebar" id="place-results" aria-label="Places and business details">
      {selected && <PlaceDetails key={selected.id} place={selected} messages={threads[selected.id] || []} onMessagesChange={messages => setThreads(current => ({ ...current, [selected.id]: messages }))} conversationId={conversationIds[selected.id]} onConversationChange={id => setConversationIds(current => ({ ...current, [selected.id]: id }))} onClose={() => { selection.current?.abort(); setSelected(null); }} />}
      <div className="ob-results-scroll" hidden={!!selected}>
        {!request && <div className="ob-sidebar-intro"><div className="ob-eyebrow"><Compass size={13} />CONNECT ON YOUR SCHEDULE</div><h1>Find local businesses.<br /><span>Ask away.</span></h1><p>Explore local businesses on a map and ask questions with AI. Free to explore, with no sign-in required.</p></div>}
        <div className="ob-results-heading"><div><h2>{title}</h2><p aria-live="polite">{loading ? "Searching Google Maps…" : request ? `${places.length} Google results` : "Explore the map or search anywhere"}</p></div><MapPin size={18} /></div>
        {!request && <p className="ob-initial-area-note">{initialArea.source === "approximate" ? "The map starts near your approximate city." : "We couldn’t estimate your city. Search anywhere to get started."} Select a business to open its Google information card and start a conversation.</p>}
        {error && <div className="ob-empty-state" role="alert"><p>{error}</p>{request && <button type="button" className="ob-primary-button" onClick={() => search(request.query, request.restrict)}>Try search again</button>}</div>}
        {loading && <p className="ob-google-card-status" role="status"><LoaderCircle size={17} className="ob-spin" />Loading Google results…</p>}
        <GoogleSearchResults request={request} onResults={results => {
          setPlaces(results); setLoading(false); setError("");
          if (selected || moved || !results.length) return;
          if (results.length === 1 && geographic.test(results[0].category)) { selectPlace(results[0]); return; }
          if (request && !request.restrict) {
            const area = new google.maps.LatLngBounds(request.bounds || localBounds(request.center.latitude, request.center.longitude));
            // Google can honor an explicit remote destination over the local
            // bias. Show those results once, while preserving a newer user pan.
            if (!results.some(place => area.contains({ lat: place.latitude, lng: place.longitude }))) {
              const resultBounds = new google.maps.LatLngBounds();
              results.forEach(place => resultBounds.extend({ lat: place.latitude, lng: place.longitude }));
              setViewport({ center: { latitude: results[0].latitude, longitude: results[0].longitude }, bounds: resultBounds.toJSON() });
            }
          }
        }} onSelect={selectPlace} onError={message => { setError(message); setLoading(false); }} />
        <DiscoveryLinks />
              <Link href="/for-businesses" className="ob-business-invite"><Store size={19} /><span>Run a local business?<strong>Keep answering after hours.</strong></span><ArrowUpRight size={17} /></Link>
      </div>
      {!selected && <footer className="ob-sidebar-footer"><span>Connect on your schedule.</span><nav><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href={`mailto:${SUPPORT_EMAIL}`}>Contact</a></nav></footer>}
    </aside><section className="ob-map" aria-label="Google Maps">
      <MapView apiKey={process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || ""} places={places} premiumPlaces={premium} selectedPlace={selected} selectedId={selected?.id || null} center={center} viewport={viewport} onSelect={selectPlace} onMove={(point, userInitiated, nextBounds) => { currentView.current = { center: point, bounds: nextBounds }; if (nextBounds) setBounds(nextBounds); if (userInitiated) setMoved(true); }} />
      <div className="ob-map-top"><div className="ob-map-context"><span className="ob-map-context-icon"><Compass size={17} /></span><div><span>EXPLORE GOOGLE MAPS</span><strong>{title}</strong></div></div></div>
      {moved && request && <button type="button" className="ob-search-area" onClick={() => { trackAction("search_area"); search(request.query, true); }} disabled={loading}><Search size={15} />Search this area</button>}
      <button type="button" className="ob-locate-button" aria-label="Find places near my location" onClick={locate} disabled={locating}>{locating ? <LoaderCircle size={19} className="ob-spin" /> : <Crosshair size={20} />}</button>
      <div className="ob-map-note"><BookOpen size={17} /><span>A business is more than a pin.<strong>Open its card. Ask away.</strong></span></div>
      {premium.length > 0 && <div className="ob-premium-legend"><Star size={13} fill="currentColor" />Premium business</div>}
    </section></div>
    <button type="button" className="ob-mobile-view-toggle" onClick={() => { selection.current?.abort(); setSelected(null); setMobileView(value => value === "map" ? "list" : "map"); }}>{mobileView === "map" ? <List size={17} /> : <Map size={17} />}{mobileView === "map" ? "Show results" : "Show map"}</button>
    {error && !request && <div className="ob-toast" role="alert"><p>{error}</p><button type="button" aria-label="Dismiss message" onClick={() => setError("")}><X size={16} /></button></div>}
  </main>;
}
