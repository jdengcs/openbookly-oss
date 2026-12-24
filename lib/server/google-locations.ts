import "server-only";
import { getDb } from "./db";

const googleId = /^google:[A-Za-z0-9_-]{1,255}$/;
// Leave a minute for clock skew relative to the database's hard 28-day ceiling.
const RETENTION_MS = 28 * 86_400_000 - 60_000;
export type GoogleLocation = { placeId: string; latitude: number; longitude: number };

/** Call only with coordinates from a fresh Google response; never extend a cached row's life. */
export async function cacheGoogleLocation(placeId: string, latitude: number, longitude: number): Promise<void> {
  if (!googleId.test(placeId) || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error("Invalid Google location");
  }
  const { error } = await getDb().from("google_place_locations").upsert({
    place_id: placeId, latitude, longitude, expires_at: new Date(Date.now() + RETENTION_MS).toISOString(),
  }, { onConflict: "place_id" });
  if (error) throw error;
}

/** Strictly transient map display data. Never pass these rows to an AI provider. */
export async function getGoogleLocations(placeIds: string[]): Promise<GoogleLocation[]> {
  const ids = [...new Set(placeIds.filter(id => googleId.test(id)))].slice(0, 100);
  if (!ids.length) return [];
  const { data, error } = await getDb().from("google_place_locations")
    .select("place_id,latitude,longitude").in("place_id", ids).gt("expires_at", new Date().toISOString());
  if (error) throw error;
  return (data ?? []).map(row => ({ placeId: row.place_id, latitude: row.latitude, longitude: row.longitude }));
}
