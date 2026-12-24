import { z } from "zod";
import { googleMapsConfigured } from "@/lib/google-places";
import { validBounds } from "@/lib/place-data";
import { consumeLimit, databaseConfigured } from "@/lib/server/db";
import { premiumPlacesInArea } from "@/lib/server/premium-places";
import { ApiError, apiError, requestFingerprint } from "@/lib/server/security";

export const runtime = "nodejs";
export const maxDuration = 15;
const schema = z.object({ north: z.coerce.number(), south: z.coerce.number(), east: z.coerce.number(), west: z.coerce.number() });

export async function GET(request: Request) {
  try {
    const bounds = validBounds(schema.parse(Object.fromEntries(new URL(request.url).searchParams)));
    if (!bounds) throw new ApiError(400, "Choose a valid map area.");
    if (!databaseConfigured() || !googleMapsConfigured()) return Response.json({ places: [] }, { headers: { "Cache-Control": "no-store" } });
    await consumeLimit(`premium-map:${requestFingerprint(request)}`, 30, 60);
    return Response.json({ places: await premiumPlacesInArea(bounds) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
