import type { MapBounds, Place, SearchViewport } from "./types";

export function isPlaceId(value: string): boolean {
  return /^osm:[NWR]:\d{1,16}$/.test(value) || /^google:[A-Za-z0-9_-]{1,255}$/.test(value);
}

export function validBounds(value: unknown): MapBounds | undefined {
  if (!value || typeof value !== "object") return;
  const b = value as MapBounds;
  if (![b.north, b.south, b.east, b.west].every(Number.isFinite) || b.north <= b.south || b.north > 90 || b.south < -90 || Math.abs(b.east) > 180 || Math.abs(b.west) > 180 || b.east === b.west) return;
  return { north: b.north, south: b.south, east: b.east, west: b.west };
}

export function localBounds(latitude: number, longitude: number): MapBounds {
  const distance = Math.min(1, 0.1 / Math.max(0.1, Math.cos(latitude * Math.PI / 180)));
  const wrap = (lng: number) => ((lng + 540) % 360) - 180;
  return { north: Math.min(85, latitude + 0.1), south: Math.max(-85, latitude - 0.1), east: wrap(longitude + distance), west: wrap(longitude - distance) };
}

export function normalizeAreaQuery(value: string): string {
  const aliases: Record<string, string> = { sf: "San Francisco, CA, USA", nyc: "New York, NY, USA", la: "Los Angeles, CA, USA", dc: "Washington, DC, USA" };
  return aliases[value.trim().toLowerCase()] || value.trim();
}

export const categoryTags: Record<string, string[]> = {
  coffee: ["amenity:cafe"], restaurants: ["amenity:restaurant"],
  shops: ["shop"], services: ["office", "craft", "amenity:bank", "amenity:pharmacy"],
  stays: ["tourism:hotel", "tourism:guest_house", "tourism:hostel"],
};

export function safePublicUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
    return url.href;
  } catch { return; }
}

type Feature = { properties?: Record<string, unknown>; geometry?: { coordinates?: unknown[] } };

/** Photon postal areas have no OSM object ID; they are map views, not claimable businesses. */
export function photonArea(feature: Feature, usZip = false): SearchViewport | null {
  const p = feature.properties, coordinates = feature.geometry?.coordinates;
  if (!p || !coordinates || typeof coordinates[0] !== "number" || typeof coordinates[1] !== "number" ||
    !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1]) || Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 85 ||
    !/^(city|town|village|suburb|neighbourhood|neighborhood|state|county|country|postcode)$/.test(String(p.osm_value)) ||
    (usZip && String(p.countrycode).toUpperCase() !== "US")) return null;
  const extent = Array.isArray(p.extent) ? p.extent : [];
  let bounds = validBounds({ west: extent[0], north: extent[1], east: extent[2], south: extent[3] });
  // Municipal administrative extents can include distant offshore islands.
  // Center those city searches at city scale instead of fitting the islands.
  if (bounds && /^(city|town|village)$/.test(String(p.osm_value)) && (bounds.north - bounds.south > 0.3 || Math.abs(bounds.east - bounds.west) > 0.5)) bounds = undefined;
  return { center: { latitude: coordinates[1], longitude: coordinates[0] }, bounds, zoom: p.osm_value === "postcode" ? 14 : 12,
    label: typeof p.name === "string" ? p.name.slice(0, 500) : undefined };
}
/** Treat persisted provider JSON as untrusted; never spread arbitrary cache fields. */
export function cachedPlace(value: unknown, expectedId: string): Place | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  if (p.id !== expectedId || !/^osm:[NWR]:\d{1,16}$/.test(expectedId) ||
      typeof p.name !== "string" || typeof p.address !== "string" || typeof p.category !== "string" ||
      typeof p.latitude !== "number" || typeof p.longitude !== "number" ||
      !Number.isFinite(p.latitude) || !Number.isFinite(p.longitude) || Math.abs(p.latitude) > 90 || Math.abs(p.longitude) > 180) return null;
  return { id: expectedId, name: p.name.slice(0,500), address: p.address.slice(0,2000), category: p.category.slice(0,100),
    latitude: p.latitude, longitude: p.longitude, source: "openstreetmap", website: safePublicUrl(p.website),
    phone: typeof p.phone === "string" ? p.phone.slice(0,80) : undefined };
}

export function photonPlace(feature: Feature): Place | null {
  const p = feature.properties;
  const c = feature.geometry?.coordinates;
  if (!p || !c || typeof c[0] !== "number" || typeof c[1] !== "number" ||
      !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90 ||
      !["N", "W", "R"].includes(String(p.osm_type)) || !/^\d+$/.test(String(p.osm_id))) return null;
  const text = (v: unknown) => typeof v === "string" ? v.slice(0,500) : "";
  const street = [text(p.housenumber), text(p.street)].filter(Boolean).join(" ");
  const address = [...new Set([street, text(p.city) || text(p.district), text(p.state), text(p.country)].filter(Boolean))].join(", ");
  const name = text(p.name) || street || text(p.city) || "Mapped place";
  const extra = p.extra && typeof p.extra === "object" ? p.extra as Record<string,unknown> : {};
  const extent = Array.isArray(p.extent) ? p.extent : [];
  return {
    id: `osm:${p.osm_type}:${p.osm_id}`, name, address: address || name,
    latitude: c[1], longitude: c[0], category: (text(p.osm_value) || "place").replaceAll("_", " "),
    source: "openstreetmap", website: safePublicUrl(extra.website || extra["contact:website"]),
    phone: text(extra.phone || extra["contact:phone"]) || undefined,
    viewport: validBounds({ west: extent[0], north: extent[1], east: extent[2], south: extent[3] }),
  };
}

export function parseSearch(query: string, category?: string): { query: string; category?: string; location?: string } {
  const aliases: Record<string, string> = { coffee: "coffee", cafes: "coffee", cafe: "coffee", cafés: "coffee", restaurants: "restaurants", restaurant: "restaurants", food: "restaurants", shops: "shops", shopping: "shops", stores: "shops", services: "services", stays: "stays", hotels: "stays", hotel: "stays" };
  const match = query.trim().match(/^(coffee|cafes?|cafés|restaurants?|food|shops|shopping|stores|services|stays|hotels?)(?:\s+(?:in|near)\s+(.+))?$/i);
  if (match) return { query: "", category: aliases[match[1].toLowerCase()], location: match[2]?.trim().replace(/^me$/i, "") || undefined };
  const boba = query.trim().match(/^(?:boba(?: tea)?|bubble tea|milk tea)(?:\s+(?:in|near)\s+(.+))?$/i);
  if (boba) return { query: "bubble tea", category: "coffee", location: boba[1]?.trim().replace(/^me$/i, "") || undefined };
  const located = query.trim().match(/^(.+?)\s+(?:in|near)\s+(.+)$/i);
  if (located && !/^me$/i.test(located[2])) return { query: located[1].trim(), location: located[2].trim(), category: category && category in categoryTags ? category : undefined };
  return { query: query.trim(), category: category && category in categoryTags ? category : undefined };
}
