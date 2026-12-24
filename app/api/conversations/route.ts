import { conversationSchema, createConversation, RETENTION_DAYS } from "@/lib/server/conversations";
import { apiError, assertSameOrigin, readBody } from "@/lib/server/security";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { placeId } = await readBody(request, conversationSchema, 1024);
    const { conversationId, setCookie } = await createConversation(request, placeId);
    return Response.json({ conversationId, retentionDays: RETENTION_DAYS }, { status: 201, headers: { "Cache-Control": "no-store", ...(setCookie ? { "Set-Cookie": setCookie } : {}) } });
  } catch (error) { return apiError(error); }
}
