import "server-only";
import { refreshGoogleLocation } from "@/lib/google-places";
import { safePublicUrl } from "@/lib/place-data";
import type { MapBounds, Place } from "@/lib/types";
import { consumeLimit, getDb } from "./db";
import { getGoogleLocations } from "./google-locations";

export async function premiumPlacesInArea(bounds: MapBounds): Promise<Place[]> {
  const { data, error } = await getDb().from("business_entitlements")
    .select("id,place_id,name,address,latitude,longitude,category,website,phone,profile_source")
    .eq("premium", true).eq("profile_source", "owner").like("place_id", "google:%").limit(100);
  if (error) throw error;
  const rows = data || [];
  const locations = new Map((await getGoogleLocations(rows.map(row => row.place_id))).map(location => [location.placeId, location]));
  const missing = rows.filter(row => !locations.has(row.place_id) && (row.latitude === null || row.longitude === null)).slice(0, 10);
  // Refresh a bounded number of active premium IDs. Global DB-backed allowance
  // prevents map panning or many visitors from turning a miss into unlimited calls.
  await Promise.all(missing.map(async row => {
    try {
      await consumeLimit("provider:google:premium-location-refresh", 10, 3600);
      const location = await refreshGoogleLocation(row.place_id);
      if (location) locations.set(row.place_id, { placeId: row.place_id, ...location });
    } catch { /* Cached or owner-positioned pins remain available. */ }
  }));
  return rows.flatMap(row => {
    const location = locations.get(row.place_id);
    const latitude = row.latitude ?? location?.latitude, longitude = row.longitude ?? location?.longitude;
    if (typeof latitude !== "number" || typeof longitude !== "number" || latitude < bounds.south || latitude > bounds.north ||
      !(bounds.west <= bounds.east ? longitude >= bounds.west && longitude <= bounds.east : longitude >= bounds.west || longitude <= bounds.east)) return [];
    // Name/contact/address come from the owner, never the location cache.
    return [{ id: row.place_id, businessId: row.id, name: row.name, address: row.address, latitude, longitude, category: row.category, website: safePublicUrl(row.website), phone: row.phone || undefined, source: "openbookly" as const, claimed: true, premium: true }];
  });
}
