import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/server/analytics";
import { getDeveloperSettings, verifiedDeveloperIdentity } from "@/lib/server/developer-access";
import { consumeLimit, getDb } from "@/lib/server/db";
import { ApiError, apiError, assertSameOrigin, readBody } from "@/lib/server/security";

export const dynamic = "force-dynamic";
const schema = z.object({ email: z.email().trim().max(254).transform(email => email.toLowerCase()), active: z.boolean() }).strict();
export async function GET() {
  try { return Response.json(await getDeveloperSettings(), { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const admin = await requirePlatformAdmin();
    const body = await readBody(request, schema, 2048);
    await consumeLimit(`developer-admin:${admin.id}`, 60, 3600);
    const db = getDb();
    let userId: string;
    if (body.active) userId = await verifiedDeveloperIdentity(body.email);
    else {
      const { data, error } = await db.from("developer_accounts").select("user_id").eq("email", body.email).maybeSingle();
      if (error) throw error;
      if (!data) throw new ApiError(404, "This developer account was not found.", "not_found");
      userId = data.user_id;
    }
    const { error } = await db.rpc("set_developer_account", { p_email: body.email, p_user_id: userId, p_active: body.active, p_actor_id: admin.id });
    if (error) throw error;
    return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
