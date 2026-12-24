import { getDb } from "@/lib/server/db";
import { ownedBusiness, requireUser } from "@/lib/server/businesses";
import { ApiError, apiError, assertSameOrigin, idSchema } from "@/lib/server/security";

export async function DELETE(request: Request, context: { params: Promise<{ id: string; documentId: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id, documentId } = await context.params;
    const business = await ownedBusiness(id, user.id);
    idSchema.parse(documentId);
    const { data, error } = await getDb().from("knowledge_documents").delete().eq("id", documentId).eq("business_id", business.id).select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new ApiError(404, "This document was not found.", "not_found");
    return Response.json({ deleted: true });
  } catch (error) { return apiError(error); }
}
