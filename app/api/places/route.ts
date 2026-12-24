import { z } from "zod";
import { searchPlacesWithViewport } from "@/lib/places";
import { validBounds } from "@/lib/place-data";
import { apiError, requestFingerprint } from "@/lib/server/security";
import { consumeLimit, databaseConfigured } from "@/lib/server/db";

export const runtime = "nodejs";
export const maxDuration = 30;
const schema = z.object({
  q: z.string().trim().max(160).default(""),
  lat: z.coerce.number().finite().min(-85).max(85).default(40.7308),
  lng: z.coerce.number().finite().min(-180).max(180).default(-73.9973),
  category: z.enum(["", "coffee", "restaurants", "shops", "services", "stays"]).optional(),
  north: z.coerce.number().finite().min(-85).max(85).optional(),
  south: z.coerce.number().finite().min(-85).max(85).optional(),
  east: z.coerce.number().finite().min(-180).max(180).optional(),
  west: z.coerce.number().finite().min(-180).max(180).optional(),
}).superRefine((value, context) => {
  const keys = [value.north, value.south, value.east, value.west];
  if (keys.some(item => item !== undefined) && !validBounds(value)) context.addIssue({ code: "custom", message: "Choose a valid map area." });
});

export async function GET(request: Request) {
  try {
    const parsed = schema.parse(Object.fromEntries(new URL(request.url).searchParams));
    if (databaseConfigured()) await consumeLimit(`search:${requestFingerprint(request)}`, 40, 60);
    const result = await searchPlacesWithViewport(parsed.q, parsed.lat, parsed.lng, parsed.category || undefined, validBounds(parsed));
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
