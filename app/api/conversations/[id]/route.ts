import { visitorConversationDetail } from "@/lib/server/conversations";
import { apiError } from "@/lib/server/security";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try { return Response.json(await visitorConversationDetail(request, (await context.params).id), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return apiError(error); }
}
