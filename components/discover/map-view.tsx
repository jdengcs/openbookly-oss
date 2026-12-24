"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as MapInstance, Marker } from "leaflet";
import { MapPin, RefreshCw } from "lucide-react";
import type { MapBounds, Place, SearchViewport } from "@/lib/types";
import GoogleMapView from "./google-map-view";

export type MapCenter = { latitude: number; longitude: number };

export type MapViewProps = {
  places: Place[];
  premiumPlaces?: Place[];
  selectedId: string | null;
  selectedPlace?: Place | null;
  center: MapCenter;
  viewport?: SearchViewport;
  onSelect: (place: Place) => void;
  onMove: (center: MapCenter, userInitiated: boolean, bounds?: MapBounds) => void;
};

export default function MapView(props: MapViewProps) {
  const googleKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  return process.env.NEXT_PUBLIC_GOOGLE_MAPS_ENABLED === "true" && googleKey ? <GoogleMapView {...props} apiKey={googleKey} /> : <LeafletMapView {...props} />;
}

function makeMarker(place: Place, selected: boolean, onSelect: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `ob-map-pin${selected ? " is-selected" : ""}${place.premium ? " is-premium" : ""}`;
  button.setAttribute("aria-label", `${place.name}${place.premium ? ", premium business" : ""}`);
  button.setAttribute("aria-pressed", String(selected));
  const glyph = document.createElement("span");
  glyph.className = "ob-pin-glyph";
  glyph.setAttribute("aria-hidden", "true");
  const category = place.category.toLowerCase();
  // Static, trusted icon shapes; place data is always inserted as text.
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const paths = place.premium
    ? ["m12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L2.9 9.6l6.3-.9L12 3Z"]
    : /coffee|cafe|café/.test(category)
      ? ["M4 8h12v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8Z", "M16 8h2a3 3 0 0 1 0 6h-2", "M3 22h16", "M7 2v2M12 2v2"]
      : /restaurant|food|bar|pizza/.test(category)
        ? ["M5 3v7a3 3 0 0 0 6 0V3M8 3v19M18 3c-3 3-3 8 0 10h2V3h-2ZM20 13v9"]
        : ["M4 9h16v12H4V9ZM3 9l2-6h14l2 6M9 21v-8h6v8M4 9a3 3 0 0 0 5 0 3 3 0 0 0 6 0 3 3 0 0 0 5 0"];
  for (const d of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    if (place.premium) path.setAttribute("fill", "currentColor");
    svg.appendChild(path);
  }
  glyph.appendChild(svg);
  button.appendChild(glyph);
  const label = document.createElement("span");
  label.className = "ob-pin-label";
  label.textContent = place.name;
  button.appendChild(label);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onSelect();
  });
  return button;
}

function LeafletMapView({ places, selectedId, selectedPlace, center, viewport, onSelect, onMove }: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapInstance | null>(null);
  const markers = useRef<Marker[]>([]);
  const mapModule = useRef<typeof import("leaflet") | null>(null);
  const onSelectRef = useRef(onSelect);
  const onMoveRef = useRef(onMove);
  const userMove = useRef(false);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => { onSelectRef.current = onSelect; onMoveRef.current = onMove; }, [onSelect, onMove]);

  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | undefined;
    let removeListeners: (() => void) | undefined;
    setMapError(false);
    setReady(false);
    import("leaflet").then((module) => {
      if (cancelled || !container.current) return;
      mapModule.current = module;
      const instance = module.map(container.current, {
        center: [center.latitude, center.longitude],
        zoom: 13, maxZoom: 19, minZoom: 2,
        attributionControl: false, zoomControl: false,
        preferCanvas: true, worldCopyJump: true,
      });
      map.current = instance;
      let tileErrors = 0;
      module.tileLayer(process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
        className: "ob-map-tiles",
        keepBuffer: 1,
      }).on("tileerror", () => {
        tileErrors += 1;
        if (tileErrors >= 4 && !cancelled) setMapError(true);
      }).on("tileload", () => {
        tileErrors = 0;
        if (!cancelled) setMapError(false);
      }).addTo(instance);
      module.control.attribution({ position: "bottomright", prefix: false }).addTo(instance);
      module.control.zoom({ position: "bottomright" }).addTo(instance);
      instance.on("dragstart", () => { userMove.current = true; });
      const handleInteraction = (event: Event) => {
        const target = event.target as HTMLElement;
        if (event.type === "wheel" || target.closest(".leaflet-control-zoom") ||
          (event instanceof KeyboardEvent && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-", "="].includes(event.key))) userMove.current = true;
      };
      const element = container.current;
      element.addEventListener("wheel", handleInteraction, { passive: true });
      element.addEventListener("click", handleInteraction, true);
      element.addEventListener("keydown", handleInteraction, true);
      removeListeners = () => {
        element.removeEventListener("wheel", handleInteraction);
        element.removeEventListener("click", handleInteraction, true);
        element.removeEventListener("keydown", handleInteraction, true);
      };
      instance.on("moveend", () => {
        const point = instance.getCenter();
        const bounds = instance.getBounds();
        onMoveRef.current({ latitude: point.lat, longitude: point.lng }, userMove.current, { north: bounds.getNorth(), south: bounds.getSouth(), east: bounds.getEast(), west: bounds.getWest() });
        userMove.current = false;
      });
      instance.whenReady(() => { if (!cancelled) setReady(true); });
      resizeObserver = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
      resizeObserver.observe(element);
    }).catch((error) => { if (!cancelled) { console.error("Map initialization failed", error); setMapError(true); } });
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      removeListeners?.();
      markers.current.forEach((marker) => marker.remove());
      markers.current = [];
      map.current?.remove();
      map.current = null;
    };
    // A retry creates a fresh map. Subsequent center/result updates use the existing map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    if (!ready || !map.current || !mapModule.current) return;
    markers.current.forEach((marker) => marker.remove());
    markers.current = places.map((place) => {
      const element = makeMarker(place, selectedId === place.id, () => onSelectRef.current(place));
      return mapModule.current!.marker([place.latitude, place.longitude], {
        icon: mapModule.current!.divIcon({ html: element, className: "ob-leaflet-marker", iconSize: [38, 38], iconAnchor: [19, 19] }),
        keyboard: false,
        zIndexOffset: selectedId === place.id ? 1000 : place.premium ? 200 : 0,
      }).addTo(map.current!);
    });
  }, [places, selectedId, ready]);

  useEffect(() => {
    if (!ready || !map.current || !mapModule.current) return;
    userMove.current = false;
    if (viewport?.bounds) {
      const { north, south, west, east } = viewport.bounds;
      map.current.fitBounds([[south, west], [north, east < west ? east + 360 : east]], { paddingTopLeft: [70, 95], paddingBottomRight: [80, 75], maxZoom: 15 });
      return;
    }
    if (viewport) {
      map.current.setView([viewport.center.latitude, viewport.center.longitude], viewport.zoom ?? map.current.getZoom());
      return;
    }
    if (!places.length) return;
    const bounds = mapModule.current.latLngBounds(places.map((place) => [place.latitude, place.longitude]));
    map.current.fitBounds(bounds, { paddingTopLeft: [70, 95], paddingBottomRight: [80, 75], maxZoom: 15, animate: true, duration: 0.7 });
  }, [places, viewport, ready]);

  useEffect(() => {
    if (!ready || !map.current) return;
    const selected = selectedPlace || places.find((place) => place.id === selectedId);
    if (selected) {
      userMove.current = false;
      map.current.panTo([selected.latitude, selected.longitude], { animate: true, duration: 0.4 });
    }
  }, [selectedId, selectedPlace, places, ready]);

  useEffect(() => {
    userMove.current = false;
    if (map.current) map.current.panTo([center.latitude, center.longitude], { animate: true, duration: 0.5 });
  }, [center.latitude, center.longitude]);

  return (
    <>
      <div className="ob-map-canvas" ref={container} aria-label="Interactive business map" />
      {!ready && !mapError && <div className="ob-map-loading" role="status"><MapPin size={25} /><span>Finding your bearings…</span></div>}
      {mapError && <div className="ob-map-error" role="status"><MapPin size={24} /><strong>The map couldn’t load.</strong><span>You can still explore the list and ask about places.</span><button type="button" onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={15} /> Try map again</button></div>}
    </>
  );
}
