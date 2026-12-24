import { getDb, consumeLimit } from "@/lib/server/db";
import { ownedBusiness, requireUser } from "@/lib/server/businesses";
import { ApiError, apiError, assertSameOrigin, chunkKnowledge, knowledgeSchema, readBody } from "@/lib/server/security";

type Context = { params: Promise<{ id: string }> };
const dto = (row: { id: string; title: string; content: string; created_at: string }) => ({ id: row.id, title: row.title, content: row.content, createdAt: row.created_at });

export async function GET(_request: Request, context: Context) {
  try {
    const user = await requireUser();
    const business = await ownedBusiness((await context.params).id, user.id);
    const { data, error } = await getDb().from("knowledge_documents").select("id,title,content,created_at").eq("business_id", business.id).order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    return Response.json({ documents: data.map(dto) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(true);
    const business = await ownedBusiness((await context.params).id, user.id);
    const body = await readBody(request, knowledgeSchema, 420_000);
    await consumeLimit(`knowledge:${user.id}`, 30, 3600);
    const { data: id, error } = await getDb().rpc("add_knowledge_document", {
      p_business_id: business.id, p_owner_id: user.id, p_title: body.title,
      p_content: body.content, p_chunks: chunkKnowledge(body.content),
    });
    if (error?.code === "P0001") throw new ApiError(409, "This business has reached its knowledge limit: 50 documents or 2 million characters. Remove older documents to add more.", "knowledge_limit");
    if (error) throw error;
    const { data, error: readError } = await getDb().from("knowledge_documents").select("id,title,content,created_at").eq("id", id).eq("business_id", business.id).single();
    if (readError) throw readError;
    return Response.json({ document: dto(data) }, { status: 201 });
  } catch (error) { return apiError(error); }
}
