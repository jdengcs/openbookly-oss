"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, LoaderCircle, RotateCcw } from "lucide-react";
import type { MapBounds, Place } from "@/lib/types";
import { loadGoogleMaps } from "./google-maps-loader";

export function sdkPlace(place: google.maps.places.Place): Place | null {
  if (!place.id || !place.location) return null;
  const latitude = place.location.lat(), longitude = place.location.lng();
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const viewport = place.viewport?.toJSON();
  return { id: `google:${place.id}`, name: place.displayName || "Selected place", address: place.formattedAddress || "",
    category: place.primaryType || place.types?.find(type => !["political", "point_of_interest", "establishment"].includes(type)) || "Place",
    latitude, longitude, viewport, source: "google" };
}

export function GoogleSearchBox({ bounds, intentKey, onSearch, onSelect }: {
  bounds?: MapBounds; intentKey: string; onSearch: (query: string) => void; onSelect: (place: Place) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const widget = useRef<google.maps.places.PlaceAutocompleteElement | null>(null);
  const generation = useRef(0);
  const actions = useRef({ onSearch, onSelect });
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => { actions.current = { onSearch, onSelect }; }, [onSearch, onSelect]);
  useEffect(() => { generation.current++; }, [intentKey]);
  useEffect(() => {
    let cancelled = false;
    let element: google.maps.places.PlaceAutocompleteElement | undefined;
    setError(""); setReady(false);
    const failed = () => { if (!cancelled) setError("Google search couldn’t connect. Please try again."); };
    const selected = async (event: google.maps.places.PlacePredictionSelectEvent) => {
      const current = ++generation.current;
      setError("");
      try {
        const place = event.placePrediction.toPlace();
        await place.fetchFields({ fields: ["id", "displayName", "formattedAddress", "location", "viewport", "primaryType", "types"] });
        const result = sdkPlace(place);
        if (!cancelled && current === generation.current && result) actions.current.onSelect(result);
      } catch { if (!cancelled && current === generation.current) failed(); }
    };
    const edited = () => { generation.current++; };
    void loadGoogleMaps(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").then(async maps => {
      const places = await maps.importLibrary("places") as google.maps.PlacesLibrary;
      if (cancelled || !mount.current) return;
      element = new places.PlaceAutocompleteElement({ placeholder: "Search Google Maps", requestedLanguage: "en", maxlength: 160 });
      element.setAttribute("aria-label", "Search Google Maps for businesses, cities, or addresses");
      element.addEventListener("gmp-select", selected);
      element.addEventListener("gmp-error", failed);
      element.addEventListener("input", edited);
      widget.current = element;
      mount.current.replaceChildren(element);
      setReady(true);
    }).catch(failed);
    return () => { cancelled = true; element?.removeEventListener("gmp-select", selected); element?.removeEventListener("gmp-error", failed); element?.removeEventListener("input", edited); element?.remove(); widget.current = null; };
  }, [attempt]);
  useEffect(() => { if (widget.current) widget.current.locationBias = bounds || null; }, [bounds, ready]);
  return <div className="ob-google-search-wrap">
    <form className="ob-google-search-form" role="search" onSubmit={event => {
      event.preventDefault();
      const query = widget.current?.value.trim();
      if (query) { generation.current++; setError(""); actions.current.onSearch(query); }
    }}>
      <div ref={mount} className="ob-google-autocomplete" />
      {!ready && !error && <span className="ob-google-search-status"><LoaderCircle size={17} className="ob-spin" />Loading Google search…</span>}
      <button type="submit" className="ob-search-submit" disabled={!ready} aria-label="Search Google Maps"><ArrowRight size={19} /></button>
    </form>
    {error && <div className="ob-google-search-error" role="alert">{error}<button type="button" className="ob-text-button" onClick={() => setAttempt(value => value + 1)}><RotateCcw size={14} />Retry</button></div>}
  </div>;
}

export type GoogleSearchRequest = { id: number; query: string; bounds?: MapBounds; center: { latitude: number; longitude: number }; restrict: boolean };

/** Google renders, ranks and attributes the complete results list. No custom
 * query parser or list ranking runs in this path. Keep mounted while a card is open. */
export function GoogleSearchResults({ request, onResults, onSelect, onError }: {
  request: GoogleSearchRequest | null; onResults: (places: Place[]) => void; onSelect: (place: Place) => void; onError: (message: string) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const actions = useRef({ onResults, onSelect, onError });
  useEffect(() => { actions.current = { onResults, onSelect, onError }; }, [onResults, onSelect, onError]);
  useEffect(() => {
    if (!request) { mount.current?.replaceChildren(); return; }
    let cancelled = false, loadGeneration = 0;
    let element: google.maps.places.PlaceSearchElement | undefined;
    const loaded = async () => {
      if (cancelled || !element) return;
      const current = ++loadGeneration;
      const results = element.places;
      // Google may return a single city or postal area for a submitted query.
      // Read Google's result type to position the camera without parsing text.
      if (results.length === 1) {
        try { await results[0].fetchFields({ fields: ["id", "displayName", "formattedAddress", "location", "viewport", "primaryType", "types"] }); } catch { /* The Google-rendered list remains usable. */ }
      }
      if (!cancelled && current === loadGeneration) { window.clearTimeout(timer); actions.current.onResults(results.map(sdkPlace).filter((place): place is Place => !!place)); }
    };
    const failed = () => { window.clearTimeout(timer); if (!cancelled) { cancelled = true; actions.current.onError("Google couldn’t finish this search. Please try again."); } };
    const selected = (event: google.maps.places.PlaceSelectEvent) => { const place = sdkPlace(event.place); if (!cancelled && place) actions.current.onSelect(place); };
    const timer = window.setTimeout(failed, 25_000);
    void loadGoogleMaps(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").then(async maps => {
      const library = await maps.importLibrary("places") as google.maps.PlacesLibrary;
      if (cancelled || !mount.current) return;
      element = new library.PlaceSearchElement({ selectable: true });
      const query = new library.PlaceTextSearchRequestElement({ textQuery: request.query, maxResultCount: 20,
        ...(request.restrict && request.bounds ? { locationRestriction: request.bounds } : { locationBias: request.bounds || { center: { lat: request.center.latitude, lng: request.center.longitude }, radius: 5000 } }),
      });
      element.append(query, document.createElement("gmp-place-standard-content"));
      element.addEventListener("gmp-load", loaded);
      element.addEventListener("gmp-error", failed);
      element.addEventListener("gmp-select", selected);
      mount.current.replaceChildren(element);
    }).catch(failed);
    return () => { cancelled = true; window.clearTimeout(timer); element?.removeEventListener("gmp-load", loaded); element?.removeEventListener("gmp-error", failed); element?.removeEventListener("gmp-select", selected); element?.remove(); };
  }, [request]);
  return <div ref={mount} className="ob-google-search-results" />;
}
