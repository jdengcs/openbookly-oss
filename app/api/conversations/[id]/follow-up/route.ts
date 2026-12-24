import { followUpSchema, saveFollowUp } from "@/lib/server/conversations";
import { apiError, assertSameOrigin, readBody } from "@/lib/server/security";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const input = await readBody(request, followUpSchema, 16_384);
    return Response.json(await saveFollowUp(request, (await context.params).id, input), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
