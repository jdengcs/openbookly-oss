import { z } from "zod";
import { excludedCommunityRequest, readCommunitySnapshot, registerCommunityPresence } from "@/lib/server/community";
import { apiError, assertSameOrigin, readBody } from "@/lib/server/security";
export const runtime = "nodejs";
const presenceSchema = z.object({}).strict();
export async function GET() {
  try {
    return Response.json(await readCommunitySnapshot(), { headers: { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=15" } });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    // Excluded traffic must not write even a rate-limit record or a cookie.
    if (excludedCommunityRequest(request)) return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    assertSameOrigin(request);
    await readBody(request, presenceSchema, 256);
    const result = await registerCommunityPresence(request);
    return Response.json(result.body, { status: result.status, headers: {
      "Cache-Control": "no-store",
      ...(result.setCookie ? { "Set-Cookie": result.setCookie } : {}),
      ...(result.body.status === "pending" ? { "Retry-After": String(result.body.retryAfterSeconds) } : {}),
    } });
  } catch (error) { return apiError(error); }
}
