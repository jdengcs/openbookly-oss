import { followUpStatusSchema, ownerConversationDetail, ownerFollowUpStatus } from "@/lib/server/conversations";
import { apiError, assertSameOrigin, readBody } from "@/lib/server/security";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; conversationId: string }> };
export async function GET(_request: Request, context: Context) {
  try { const { id, conversationId } = await context.params; return Response.json(await ownerConversationDetail(id, conversationId), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return apiError(error); }
}
export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const { status } = await readBody(request, followUpStatusSchema, 1024);
    const { id, conversationId } = await context.params;
    return Response.json(await ownerFollowUpStatus(id, conversationId, status), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
