import { resolvePlace } from "@/lib/places";
import { isPlaceId } from "@/lib/place-data";
import { apiError, ApiError, requestFingerprint } from "@/lib/server/security";
import { consumeLimit, databaseConfigured } from "@/lib/server/db";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!isPlaceId(id)) throw new ApiError(400, "Choose a valid place from the map.");
    if (databaseConfigured()) await consumeLimit(`place:${requestFingerprint(request)}`, 40, 60);
    const place = await resolvePlace(id, !id.startsWith("google:"));
    if (!place) throw new ApiError(404, "This place was not found. Try searching for it again.");
    return Response.json({ place }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
