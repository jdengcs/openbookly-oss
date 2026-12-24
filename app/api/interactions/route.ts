import { activitySchema, recordActivity } from "@/lib/server/conversations";
import { apiError, assertSameOrigin, readBody } from "@/lib/server/security";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const input = await readBody(request, activitySchema, 1024);
    await recordActivity(request, input);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
