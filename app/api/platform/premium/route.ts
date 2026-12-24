import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/server/analytics";
import { consumeLimit, getDb } from "@/lib/server/db";
import { ApiError, apiError, assertSameOrigin, idSchema, readBody } from "@/lib/server/security";

const schema = z.object({ businessId: idSchema, enabled: z.boolean(), days: z.number().int().min(1).max(365).default(30), reason: z.string().trim().min(1).max(500) }).strict();
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const admin = await requirePlatformAdmin();
    const body = await readBody(request, schema, 4096);
    await consumeLimit(`developer-admin:${admin.id}`, 60, 3600);
    const { error } = await getDb().rpc("set_business_premium_override", {
      p_business_id: body.businessId, p_enabled: body.enabled, p_expires_at: new Date(Date.now() + body.days * 86_400_000).toISOString(),
      p_reason: body.reason, p_actor_id: admin.id,
    });
    if (error?.code === "22023") throw new ApiError(400, "Choose a claimed business owned by an active developer account and a valid access period.", "invalid_entitlement");
    if (error) throw error;
    return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
