import "server-only";
import { geocodedArea, googlePlace, googleRectangle, isGeographicCategory } from "./google-place-data";
import { isPlaceId, localBounds, normalizeAreaQuery, parseSearch } from "./place-data";
import { ApiError } from "./server/security";
import { consumeLimit, databaseConfigured } from "./server/db";
import { cacheGoogleLocation } from "./server/google-locations";
import type { MapBounds, Place, PlacesSearchResult, SearchViewport } from "./types";

const SEARCH_FIELDS = "places.id,places.displayName,places.formattedAddress,places.location,places.primaryType,places.types,places.viewport,places.googleMapsUri,places.attributions";
const DETAIL_FIELDS = "id,displayName,formattedAddress,location,primaryType,types,viewport,googleMapsUri,attributions";
const categoryQuery: Record<string, string> = { coffee: "coffee shops", restaurants: "restaurants", shops: "shops", services: "local services", stays: "hotels" };

export function googleMapsConfigured(): boolean {
  return process.env.NEXT_PUBLIC_GOOGLE_MAPS_ENABLED === "true" && !!process.env.GOOGLE_MAPS_API_KEY && !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
}

async function reserveGoogleRequest() {
  if (!googleMapsConfigured()) throw new ApiError(503, "Google Maps is not ready yet. Please try again shortly.");
  if (!databaseConfigured()) throw new ApiError(503, "Secure map request limits are temporarily unavailable. Please try again.");
  const configured = Number(process.env.GOOGLE_MAPS_DAILY_REQUESTS || "150");
  const limit = Number.isSafeInteger(configured) && configured > 0 ? Math.min(configured, 150) : 150;
  await consumeLimit(`provider:google:requests:${new Date().toISOString().slice(0, 10)}`, limit, 86_400);
}

async function googleRequest(url: string, init: RequestInit = {}) {
  await reserveGoogleRequest();
  const response = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!response.ok) {
    // Never expose the provider's raw response, request URL, or API key.
    console.error("Google Maps request rejected", { service: url.startsWith("https://places.googleapis.com/") ? "places" : "geocoding", status: response.status });
    if ([401, 403].includes(response.status)) throw new ApiError(503, "Map search is not ready yet. Please try again shortly.");
    if (response.status === 429) throw new ApiError(503, "Map search is busy. Please try again in a moment.");
    throw new ApiError(503, "Map search is temporarily unavailable. Please try again.");
  }
  return response.json();
}

async function geocodeArea(query: string, bounds: MapBounds): Promise<SearchViewport | null> {
  const params = new URLSearchParams({ key: process.env.GOOGLE_MAPS_API_KEY!, language: "en" });
  const zip = query.trim().match(/^(\d{5})(?:-\d{4})?$/);
  if (zip) params.set("components", `postal_code:${zip[1]}|country:US`);
  else {
    params.set("address", normalizeAreaQuery(query));
    params.set("bounds", `${bounds.south},${bounds.west}|${bounds.north},${bounds.east}`);
  }
  const data = await googleRequest(`https://maps.googleapis.com/maps/api/geocode/json?${params}`);
  if (data.status === "ZERO_RESULTS") return null;
  if (data.status !== "OK") throw new ApiError(503, "Area search is temporarily unavailable. Please try again shortly.");
  return geocodedArea(data.results?.[0]);
}

export async function searchGooglePlaces(query: string, latitude: number, longitude: number, category?: string, bounds?: MapBounds): Promise<PlacesSearchResult> {
  const parsed = parseSearch(query, category);
  let searchBounds = bounds || localBounds(latitude, longitude);
  if (!query.trim() && !category) return { places: [], source: "Google Maps", intent: "area", viewport: { center: { latitude, longitude }, bounds: searchBounds } };
  let viewport: SearchViewport | undefined;
  const searchQuery = parsed.query || categoryQuery[parsed.category || ""] || "businesses";
  const categorical = !parsed.query || !!parsed.category;
  const zipQuery = /^\d{5}(?:-\d{4})?$/.test(parsed.query);

  // Geographic results have a viewport of their own. Never fit a city search
  // to a global collection of similarly named places.
  if (parsed.location || (parsed.query && !parsed.category)) {
    const area = await geocodeArea(parsed.location || parsed.query, searchBounds);
    if (parsed.location && !area) return { places: [], source: "Google Maps", message: "We couldn’t find that area. Try the city and state or country." };
    if (area) {
      viewport = area;
      searchBounds = area.bounds || localBounds(area.center.latitude, area.center.longitude);
      if (!parsed.location) return { places: [], source: "Google Maps", intent: "area", viewport };
    } else if (zipQuery) return { places: [], source: "Google Maps", message: "We couldn’t find that ZIP code. Check the five digits and try again." };
  }
  const body = {
    textQuery: searchQuery, pageSize: 18, languageCode: "en",
    ...(categorical ? { locationRestriction: { rectangle: googleRectangle(searchBounds) } } : { locationBias: { rectangle: googleRectangle(searchBounds) } }),
  };
  const data = await googleRequest("https://places.googleapis.com/v1/places:searchText", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY!, "X-Goog-FieldMask": SEARCH_FIELDS }, body: JSON.stringify(body),
  });
  const places = (Array.isArray(data.places) ? data.places.slice(0, 18) : []).map(googlePlace).filter((place: Place | null): place is Place => !!place);
  if (!viewport && places[0] && isGeographicCategory(places[0].category)) {
    const first = places[0];
    viewport = { center: { latitude: first.latitude, longitude: first.longitude }, bounds: first.viewport, label: first.name, zoom: 12 };
  }
  return { places, source: "Google Maps", viewport, intent: "places" };
}

export async function resolveGooglePlace(id: string, includeContactDetails = false): Promise<Place | null> {
  if (!id.startsWith("google:") || !isPlaceId(id)) return null;
  if (!googleMapsConfigured()) throw new ApiError(503, "Google Maps is not ready yet. Please try again shortly.");
  const fields = DETAIL_FIELDS + (includeContactDetails ? ",websiteUri,internationalPhoneNumber" : "");
  await reserveGoogleRequest();
  const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(id.slice(7))}`, {
    headers: { "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY!, "X-Goog-FieldMask": fields }, cache: "no-store", signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new ApiError(503, "This place is temporarily unavailable. Please try again shortly.");
  const place = googlePlace(await response.json());
  if (place?.id === id && databaseConfigured()) {
    try { await cacheGoogleLocation(id, place.latitude, place.longitude); }
    catch { console.error("Temporary Google coordinate cache unavailable"); }
  }
  return place?.id === id ? place : null;
}

/** Minimum fields for a premium pin whose permitted coordinate cache expired. */
export async function refreshGoogleLocation(id: string): Promise<{ latitude: number; longitude: number } | null> {
  if (!googleMapsConfigured() || !id.startsWith("google:") || !isPlaceId(id)) return null;
  await reserveGoogleRequest();
  const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(id.slice(7))}`, {
    headers: { "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY!, "X-Goog-FieldMask": "id,location" }, cache: "no-store", signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return null;
  const data = await response.json();
  const latitude = data.location?.latitude, longitude = data.location?.longitude;
  if (`google:${data.id}` !== id || typeof latitude !== "number" || typeof longitude !== "number" || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  await cacheGoogleLocation(id, latitude, longitude);
  return { latitude, longitude };
}
