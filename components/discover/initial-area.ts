export type InitialArea = {
  city: string;
  latitude: number;
  longitude: number;
  source: "approximate" | "fallback";
};

const FALLBACK: InitialArea = { city: "New York", latitude: 40.73, longitude: -74, source: "fallback" };

/** Read only Vercel-provided city hints in a deployed request. Never read or
 * persist the visitor's IP, or share one request's location through a cache. */
export function resolveInitialArea(headers: Pick<Headers, "get">, onVercel: boolean): InitialArea {
  if (!onVercel) return { ...FALLBACK };
  const rawCity = headers.get("x-vercel-ip-city");
  const rawLatitude = headers.get("x-vercel-ip-latitude");
  const rawLongitude = headers.get("x-vercel-ip-longitude");
  if (!rawCity || !rawLatitude || !rawLongitude) return { ...FALLBACK };
  if (![rawLatitude, rawLongitude].every(value => /^-?\d+(?:\.\d+)?$/.test(value))) return { ...FALLBACK };
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 85 || Math.abs(longitude) > 180) return { ...FALLBACK };
  let city: string;
  try { city = decodeURIComponent(rawCity).replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 80); }
  catch { return { ...FALLBACK }; }
  if (!city || /^(unknown|null|undefined)$/i.test(city)) return { ...FALLBACK };
  // City-scale positioning: do not pass finer IP coordinates to the client.
  return { city, latitude: Math.round(latitude * 100) / 100, longitude: Math.round(longitude * 100) / 100, source: "approximate" };
}
