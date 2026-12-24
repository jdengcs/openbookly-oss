import "server-only";
import { SITE_URL, SUPPORT_EMAIL } from "./site";
import { unstable_cache } from "next/cache";
import { cachedPlace, categoryTags, localBounds, normalizeAreaQuery, parseSearch, photonArea, photonPlace } from "./place-data";
import { googleMapsConfigured, resolveGooglePlace, searchGooglePlaces } from "./google-places";
import type { MapBounds, Place, PlacesSearchResult, SearchViewport } from "./types";
import { databaseConfigured, getDb } from "./server/db";
import { ApiError } from "./server/security";
import { enrichPlaces } from "./server/businesses";

const headers = { "User-Agent": `Openbookly/1.0 (+${SITE_URL}; ${SUPPORT_EMAIL})`, Accept: "application/json" };
const localPlaces = new Map<string, { place: Place; expires: number }>();

async function photonFeatures(path: string, params: URLSearchParams) {
  const base = process.env.PHOTON_BASE_URL || "https://photon.komoot.io";
  const response = await fetch(`${base.replace(/\/$/, "")}/${path}?${params}`, {
    headers, signal: AbortSignal.timeout(12_000), next: { revalidate: 3600 },
  });
  if (!response.ok) throw new ApiError(503, "Map search is taking a break. Please try again in a moment.");
  const data = await response.json();
  return Array.isArray(data.features) ? data.features.slice(0,24) : [];
}

async function photon(path: string, params: URLSearchParams): Promise<Place[]> {
  return (await photonFeatures(path, params)).map(photonPlace).filter((p: Place | null): p is Place => p !== null);
}

const photonQuery = (query: string) => normalizeAreaQuery(query) === query.trim() ? query.trim() : normalizeAreaQuery(query).split(",")[0];

async function remember(places: Place[]) {
  // Google content must never enter the OSM snapshot cache, including through
  // future caller changes. Google identity is stored separately as IDs only.
  places = places.filter(place => place.source === "openstreetmap" && /^osm:[NWR]:\d{1,16}$/.test(place.id));
  for (const place of places) {
    if (localPlaces.size >= 1000) localPlaces.delete(localPlaces.keys().next().value!);
    localPlaces.set(place.id, { place, expires: Date.now() + 86_400_000 });
  }
  if (places.length && databaseConfigured()) {
    const { error } = await getDb().from("place_cache").upsert(places.map(place => ({ place_id: place.id, data: place, updated_at: new Date().toISOString() })), { onConflict: "place_id" });
    if (error) console.error("Place cache persistence unavailable", error.code);
  }
}

export async function searchPlacesWithViewport(query: string, latitude: number, longitude: number, category?: string, bounds?: MapBounds): Promise<PlacesSearchResult> {
  if (googleMapsConfigured()) {
    const result = await searchGooglePlaces(query, latitude, longitude, category, bounds);
    return { ...result, places: databaseConfigured() ? await enrichPlaces(result.places) : result.places };
  }
  const parsed = parseSearch(query, category);
  const params = new URLSearchParams({ lang: "en", limit: "18" });
  let viewport: SearchViewport | undefined;
  let areaOnly = false;
  let searchBounds = bounds || localBounds(latitude, longitude);
  if (parsed.location) {
    const locations = await photonFeatures("api", new URLSearchParams({ q: photonQuery(parsed.location), lang: "en", limit: "4" }));
    const area = locations.map((feature: Parameters<typeof photonArea>[0]) => photonArea(feature, /^\d{5}(?:-\d{4})?$/.test(parsed.location!))).find(Boolean);
    if (!area) return { places: [], source: "OpenStreetMap · Photon", message: "We couldn’t find that area. Try the city and state or country." };
    latitude = area.center.latitude; longitude = area.center.longitude;
    searchBounds = area.bounds || localBounds(latitude, longitude);
    viewport = area;
  }
  params.set("lat", latitude.toFixed(4)); params.set("lon", longitude.toFixed(4));
  const tags = parsed.category ? categoryTags[parsed.category] : undefined;
  for (const tag of tags || []) params.append("osm_tag", tag);
  let results: Place[];
  if (!parsed.query) {
    params.set("radius", "10");
    results = await photon("reverse", params);
  } else {
    params.set("q", photonQuery(parsed.query).replace(/^(\d{5})-\d{4}$/, "$1")); params.set("location_bias_scale", "0.1");
    if (parsed.category || parsed.location) params.set("bbox", `${searchBounds.west},${searchBounds.south},${searchBounds.east},${searchBounds.north}`);
    const features = await photonFeatures("api", params);
    results = features.map(photonPlace).filter((place: Place | null): place is Place => !!place);
    const zip = /^\d{5}(?:-\d{4})?$/.test(parsed.query);
    const areas = !parsed.location && !parsed.category ? features.map((feature: Parameters<typeof photonArea>[0]) => photonArea(feature, zip)) : [];
    const area = zip ? areas.find(Boolean) : areas[0];
    if (area) {
      viewport = area;
      // One geographic result determines the view; distant namesakes do not.
      results = [];
      areaOnly = true;
    } else {
      results = results.filter(place => place.latitude >= searchBounds.south && place.latitude <= searchBounds.north &&
        (searchBounds.west <= searchBounds.east ? place.longitude >= searchBounds.west && place.longitude <= searchBounds.east : place.longitude >= searchBounds.west || place.longitude <= searchBounds.east));
    }
  }
  results = [...new Map(results.map(place => [place.id,place])).values()];
  await remember(results);
  return { places: databaseConfigured() ? await enrichPlaces(results) : results, source: "OpenStreetMap · Photon", viewport, intent: areaOnly ? "area" : "places",
    ...(!areaOnly && !results.length && /^\d{5}(?:-\d{4})?$/.test(parsed.query) ? { message: "This map provider couldn’t locate that ZIP code. Try the city and state." } : {}) };
}

/** Array compatibility for internal callers; discovery uses the explicit viewport. */
export async function searchPlaces(query: string, latitude: number, longitude: number, category?: string): Promise<Place[]> {
  return (await searchPlacesWithViewport(query, latitude, longitude, category)).places;
}

const lookupOsm = unstable_cache(async (id: string): Promise<Place | null> => {
  const match = id.match(/^osm:([NWR]):(\d{1,16})$/);
  if (!match) return null;
  const type = { N: "node", W: "way", R: "relation" }[match[1]]!;
  // Fixed provider host, validated numeric ID: never fetch a caller-provided URL.
  const body = `[out:json][timeout:8];${type}(${match[2]});out center tags;`;
  const response = await fetch(process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter", {
    method: "POST", headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: body }), signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new ApiError(503, "This place is temporarily unavailable. Search for it again to continue.");
  const json = await response.json();
  const e = json.elements?.[0];
  if (!e) return null;
  const t = e.tags || {};
  return photonPlace({ geometry: { coordinates: [e.lon ?? e.center?.lon, e.lat ?? e.center?.lat] }, properties: {
    osm_type: match[1], osm_id: match[2], name: t.name, osm_value: t.amenity || t.shop || t.tourism || t.office || t.place || "place",
    housenumber: t["addr:housenumber"], street: t["addr:street"], city: t["addr:city"], state: t["addr:state"], country: t["addr:country"], extra: t,
  } });
}, ["osm-place-lookup-v1"], { revalidate: 86400 });

export async function resolvePlace(id: string, includeContactDetails = false): Promise<Place | null> {
  if (id.startsWith("google:")) {
    const place = await resolveGooglePlace(id, includeContactDetails);
    return place && databaseConfigured() ? (await enrichPlaces([place]))[0] : place;
  }
  if (!/^osm:[NWR]:\d{1,16}$/.test(id)) return null;
  const cached = localPlaces.get(id);
  let place = cached && cached.expires > Date.now() ? cachedPlace(cached.place, id) || undefined : undefined;
  if (!place && databaseConfigured()) {
    const { data } = await getDb().from("place_cache").select("data,updated_at").eq("place_id", id).maybeSingle();
    if (data && new Date(data.updated_at).getTime() > Date.now() - 86_400_000) place = cachedPlace(data.data, id) || undefined;
  }
  if (!place) {
    place = await lookupOsm(id) || undefined;
    if (place) await remember([place]);
  }
  if (!place) return null;
  if (includeContactDetails) {
    try {
      // Photon search does not normally include contact tags. Fetch one selected
      // OSM object, cached for a day, without blocking the initial information card.
      const detail = await lookupOsm(id);
      if (detail) {
        place = { ...place, website: detail.website || place.website, phone: detail.phone || place.phone };
        await remember([place]);
      }
    } catch {
      // The search result remains usable if the supplemental provider is down.
      console.error("Supplemental place contact details unavailable");
    }
  }
  return databaseConfigured() ? (await enrichPlaces([place]))[0] : place;
}
