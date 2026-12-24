import { ownerConversations } from "@/lib/server/conversations";
import { apiError } from "@/lib/server/security";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try { return Response.json(await ownerConversations((await context.params).id, new URL(request.url)), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return apiError(error); }
}
