"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, MapPin, RefreshCw, X } from "lucide-react";
import type { MapViewProps } from "./map-view";
import type { Place } from "@/lib/types";
import { GOOGLE_MAP_AUTH_FAILURE, loadGoogleMaps } from "./google-maps-loader";
import { createPoiSelection, googleOverlayPlaces, handleNativePlaceClick, observeMapMovement, type PoiSelectionState } from "./google-map-interactions";
import "./google-map.css";

const NO_PREMIUM_PLACES: Place[] = [];

function resultIcon(maps: typeof google.maps, place: Place, selected: boolean): google.maps.Symbol | undefined {
  if (place.claimed && place.premium) return {
    path: "M0,-11 3.2,-3.7 11,-3.3 5,1.8 7.2,9.5 0,5.1 -7.2,9.5 -5,1.8 -11,-3.3 -3.2,-3.7 Z",
    fillColor: "#e9bd47", fillOpacity: 1, strokeColor: "#8a6419", strokeWeight: 1.3,
    scale: selected ? 1.4 : 1.1,
  };
  // Google's standard red pin marks the selected place; other search results
  // stay small so the basemap's own business points remain easy to read.
  if (selected) return undefined;
  return { path: maps.SymbolPath.CIRCLE, fillColor: "#d85636", fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 2, scale: 5 };
}

export default function GoogleMapView({ apiKey, places, premiumPlaces = NO_PREMIUM_PLACES, selectedId, selectedPlace, center, viewport, onSelect, onMove }: MapViewProps & { apiKey: string }) {
  const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim() || undefined;
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map | null>(null);
  const mapsApi = useRef<typeof google.maps | null>(null);
  const markers = useRef<{ marker: google.maps.Marker; listener: google.maps.MapsEventListener }[]>([]);
  const movement = useRef<ReturnType<typeof observeMapMovement> | null>(null);
  const poi = useRef<ReturnType<typeof createPoiSelection> | null>(null);
  const fitListener = useRef<google.maps.MapsEventListener | null>(null);
  const callbacks = useRef({ onSelect, onMove });
  const currentSelection = useRef<Place | null>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [poiState, setPoiState] = useState<PoiSelectionState>({ loading: false, error: "" });
  // Updating result markers must not reapply an earlier camera position after
  // the visitor has panned. Explicit viewport changes alone move this camera.
  const fitPlaces = viewport ? NO_PREMIUM_PLACES : places;
  const cameraSelection = selectedPlace || places.find(place => place.id === selectedId);
  const selectedLatitude = cameraSelection?.latitude;
  const selectedLongitude = cameraSelection?.longitude;

  useEffect(() => {
    callbacks.current = { onSelect, onMove };
    currentSelection.current = selectedPlace || places.find(place => place.id === selectedId) || null;
  }, [onSelect, onMove, selectedPlace, selectedId, places]);

  useEffect(() => {
    let cancelled = false;
    let authFailed = false;
    let resizeObserver: ResizeObserver | undefined;
    let clickListener: google.maps.MapsEventListener | undefined;
    let instance: google.maps.Map | undefined;
    setReady(false); setMapError(""); setPoiState({ loading: false, error: "" });
    const authFailure = () => {
      authFailed = true;
      if (!cancelled) { setReady(false); setMapError("The map connection is unavailable. Please try again in a moment."); }
    };
    window.addEventListener(GOOGLE_MAP_AUTH_FAILURE, authFailure);
    void loadGoogleMaps(apiKey).then(maps => {
      if (cancelled || authFailed || !container.current) return;
      mapsApi.current = maps;
      instance = new maps.Map(container.current, {
        // Cloud styling controls native POI density while preserving Google's
        // default colors and category icons. The ID is public configuration.
        ...(mapId ? { mapId } : {}),
        center: { lat: center.latitude, lng: center.longitude }, zoom: 13,
        renderingType: maps.RenderingType.RASTER, mapTypeId: maps.MapTypeId.ROADMAP,
        clickableIcons: true, gestureHandling: "greedy", keyboardShortcuts: true,
        mapTypeControl: false, streetViewControl: false, fullscreenControl: false, cameraControl: false,
        zoomControl: true, zoomControlOptions: { position: maps.ControlPosition.RIGHT_BOTTOM },
        minZoom: 2, maxZoom: 21,
      });
      map.current = instance;
      movement.current = observeMapMovement(instance, container.current, (point, manual, bounds) => callbacks.current.onMove(point, manual, bounds));
      poi.current = createPoiSelection({
        currentPlace: () => currentSelection.current,
        onPlace: place => callbacks.current.onSelect(place),
        onState: setPoiState,
      });
      clickListener = instance.addListener("click", (event: google.maps.MapMouseEvent | google.maps.IconMouseEvent) => {
        if (poi.current) handleNativePlaceClick(event, poi.current);
      });
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(entries => {
          if (instance && entries.some(entry => entry.contentRect.width > 0 && entry.contentRect.height > 0)) maps.event.trigger(instance, "resize");
        });
        resizeObserver.observe(container.current);
      }
      setReady(true);
    }).catch(error => {
      if (!cancelled) setMapError(error instanceof Error ? error.message : "The map couldn’t connect. Please try again.");
    });
    return () => {
      cancelled = true;
      window.removeEventListener(GOOGLE_MAP_AUTH_FAILURE, authFailure);
      resizeObserver?.disconnect();
      clickListener?.remove();
      movement.current?.dispose(); movement.current = null;
      poi.current?.dispose(); poi.current = null;
      fitListener.current?.remove(); fitListener.current = null;
      for (const entry of markers.current) { entry.listener.remove(); entry.marker.setMap(null); }
      markers.current = [];
      if (instance) mapsApi.current?.event.clearInstanceListeners(instance);
      map.current = null;
    };
    // Results and viewport changes update the existing map below. A key/map ID
    // change or explicit retry creates another map instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, mapId, attempt]);

  useEffect(() => {
    if (!ready || !map.current) return;
    movement.current?.programmaticMove();
    map.current.panTo({ lat: center.latitude, lng: center.longitude });
  }, [center.latitude, center.longitude, ready]);

  useEffect(() => {
    if (!ready || !map.current || !mapsApi.current) return;
    const instance = map.current;
    const maps = mapsApi.current;
    movement.current?.programmaticMove();
    fitListener.current?.remove(); fitListener.current = null;
    if (viewport?.bounds) {
      instance.fitBounds(viewport.bounds, { top: 90, right: 65, bottom: 75, left: 65 });
    } else if (viewport) {
      instance.panTo({ lat: viewport.center.latitude, lng: viewport.center.longitude });
      if (viewport.zoom !== undefined) instance.setZoom(viewport.zoom);
      return;
    } else {
      const visible = googleOverlayPlaces(fitPlaces);
      if (!visible.length) return;
      const bounds = new maps.LatLngBounds();
      visible.forEach(place => bounds.extend({ lat: place.latitude, lng: place.longitude }));
      instance.fitBounds(bounds, { top: 90, right: 65, bottom: 75, left: 65 });
    }
    fitListener.current = maps.event.addListenerOnce(instance, "idle", () => {
      if ((instance.getZoom() || 0) > 17) { movement.current?.programmaticMove(); instance.setZoom(17); }
      fitListener.current = null;
    });
  }, [fitPlaces, viewport, ready]);

  useEffect(() => {
    if (!ready || !map.current || !mapsApi.current) return;
    for (const entry of markers.current) { entry.listener.remove(); entry.marker.setMap(null); }
    const maps = mapsApi.current;
    markers.current = googleOverlayPlaces([...premiumPlaces, ...places], selectedPlace).map(place => {
      const selected = place.id === selectedId;
      const premium = place.claimed && place.premium;
      // Legacy Marker supports raster maps with or without a cloud map ID. Native POIs
      // and attribution stay untouched; no business-icon layer is downloaded.
      const marker = new maps.Marker({
        map: map.current!, position: { lat: place.latitude, lng: place.longitude },
        title: `${place.name}${premium ? ", Premium business" : ""}`,
        icon: resultIcon(maps, place, selected), optimized: true,
        zIndex: selected ? 1000 : premium ? 500 : undefined,
      });
      const listener = marker.addListener("click", () => { poi.current?.cancel(); callbacks.current.onSelect(place); });
      return { marker, listener };
    });
  }, [places, premiumPlaces, selectedId, selectedPlace, ready]);

  useEffect(() => {
    // Selecting a list result or closing details also invalidates any previous
    // native POI lookup, even if its network response ignores cancellation.
    poi.current?.cancel();
    if (!ready || !map.current) return;
    if (selectedId && selectedLatitude !== undefined && selectedLongitude !== undefined && Number.isFinite(selectedLatitude) && Number.isFinite(selectedLongitude) && Math.abs(selectedLatitude) <= 90 && Math.abs(selectedLongitude) <= 180) {
      movement.current?.programmaticMove();
      map.current.panTo({ lat: selectedLatitude, lng: selectedLongitude });
    }
  }, [selectedId, selectedLatitude, selectedLongitude, ready]);

  return <>
    <div className="ob-map-canvas ob-google-map" ref={container} aria-label="Interactive Google business map" />
    {!ready && !mapError && <div className="ob-map-loading" role="status"><MapPin size={25} /><span>Finding your bearings…</span></div>}
    {mapError && <div className="ob-map-error" role="status"><MapPin size={24} /><strong>The map couldn’t load.</strong><span>{mapError} You can still explore the list and ask about places.</span><button type="button" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={15} /> Try map again</button></div>}
    {!mapError && (poiState.loading || poiState.error) && <div className={`ob-google-poi-status${poiState.error ? " is-error" : ""}`} role={poiState.error ? "alert" : "status"}>{poiState.loading ? <LoaderCircle size={16} className="ob-spin" /> : <MapPin size={16} />}<span>{poiState.loading ? "Opening this place…" : poiState.error}</span><button type="button" aria-label={poiState.loading ? "Cancel opening place" : "Dismiss place error"} onClick={() => poi.current?.cancel()}><X size={15} /></button></div>}
  </>;
}
