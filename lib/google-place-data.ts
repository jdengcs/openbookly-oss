import { isPlaceId, safePublicUrl, validBounds } from "./place-data";
import type { MapBounds, Place, SearchViewport } from "./types";

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject => value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
const text = (value: unknown, limit = 500) => typeof value === "string" ? value.slice(0, limit) : "";

export function googleViewport(value: unknown): MapBounds | undefined {
  const view = object(value);
  const low = object(view.low || view.southwest);
  const high = object(view.high || view.northeast);
  return validBounds({ south: low.latitude ?? low.lat, west: low.longitude ?? low.lng, north: high.latitude ?? high.lat, east: high.longitude ?? high.lng });
}

/** Explicit projection of transient Google content. Never write this to place_cache. */
export function googlePlace(value: unknown): Place | null {
  const p = object(value);
  const id = `google:${text(p.id, 300)}`;
  const location = object(p.location);
  if (!isPlaceId(id) || typeof location.latitude !== "number" || typeof location.longitude !== "number" ||
      !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude) || Math.abs(location.latitude) > 90 || Math.abs(location.longitude) > 180) return null;
  const name = text(object(p.displayName).text);
  const address = text(p.formattedAddress, 2000);
  if (!name && !address) return null;
  const attributions = (Array.isArray(p.attributions) ? p.attributions : []).slice(0, 20).map(item => {
    const attribution = object(item);
    return { name: text(attribution.provider), uri: safePublicUrl(attribution.providerUri) };
  }).filter(item => item.name);
  return {
    id, name: name || address, address: address || name,
    latitude: location.latitude, longitude: location.longitude,
    category: text(p.primaryType) || (Array.isArray(p.types) ? text(p.types[0]) : "") || "place",
    source: "google", website: safePublicUrl(p.websiteUri), phone: text(p.internationalPhoneNumber, 80) || undefined,
    googleMapsUrl: safePublicUrl(p.googleMapsUri), attributions,
    viewport: googleViewport(p.viewport),
  };
}

export function geocodedArea(value: unknown): SearchViewport | null {
  const result = object(value);
  if (result.partial_match === true) return null;
  const types = Array.isArray(result.types) ? result.types : [];
  if (!types.some(type => typeof type === "string" && /^(locality|postal_code|postal_code_prefix|neighborhood|sublocality(?:_level_\d)?|administrative_area_level_[1-3]|country)$/.test(type))) return null;
  const geometry = object(result.geometry);
  const location = object(geometry.location);
  if (typeof location.lat !== "number" || typeof location.lng !== "number" || !Number.isFinite(location.lat) || !Number.isFinite(location.lng) || Math.abs(location.lat) > 85 || Math.abs(location.lng) > 180) return null;
  let bounds = googleViewport(geometry.viewport);
  if (types.includes("postal_code") && bounds && bounds.west < bounds.east) {
    // Some postal viewports extend to distant delivery locations (for example
    // 10001 reaches far up Manhattan). Start around the returned postal center;
    // this is a useful viewing area, not a claimed postal boundary polygon.
    const lngDelta = Math.min(0.1, 0.02 / Math.max(0.2, Math.cos(location.lat * Math.PI / 180)));
    bounds = validBounds({ south: Math.max(bounds.south, location.lat - 0.02), north: Math.min(bounds.north, location.lat + 0.02), west: Math.max(bounds.west, location.lng - lngDelta), east: Math.min(bounds.east, location.lng + lngDelta) });
  }
  return { center: { latitude: location.lat, longitude: location.lng }, bounds, label: text(result.formatted_address) || undefined, zoom: types.includes("postal_code") ? 14 : 12 };
}

export function googleRectangle(bounds: MapBounds) {
  return { low: { latitude: bounds.south, longitude: bounds.west }, high: { latitude: bounds.north, longitude: bounds.east } };
}

export function isGeographicCategory(category: string): boolean {
  return /^(locality|postal_code|postal_code_prefix|neighborhood|sublocality(?:_level_\d)?|administrative_area_level_[1-3]|country|city|town|village|suburb|state|county|postcode)$/.test(category);
}
