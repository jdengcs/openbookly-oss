import { getDb } from "@/lib/server/db";
import { businessDto, ownedBusiness, requireUser } from "@/lib/server/businesses";
import { apiError, assertSameOrigin, businessPatchSchema, readBody } from "@/lib/server/security";

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  try {
    const user = await requireUser();
    const business = await ownedBusiness((await context.params).id, user.id);
    return Response.json({ business: businessDto(business) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const business = await ownedBusiness((await context.params).id, user.id);
    const patch = await readBody(request, businessPatchSchema);
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.address !== undefined) update.address = patch.address;
    if (patch.category !== undefined) update.category = patch.category;
    // An owner-edited address no longer carries the directory's coordinates.
    if (patch.address !== undefined && patch.address !== business.address) {
      update.latitude = null;
      update.longitude = null;
    }
    if (patch.contactName !== undefined) update.contact_name = patch.contactName;
    if (patch.website !== undefined) update.website = patch.website || null;
    if (patch.phone !== undefined) update.phone = patch.phone || null;
    if (patch.description !== undefined) update.description = patch.description;
    const { error } = await getDb().from("businesses").update(update).eq("id", business.id).eq("owner_id", user.id);
    if (error) throw error;
    return Response.json({ business: businessDto(await ownedBusiness(business.id, user.id)) });
  } catch (error) { return apiError(error); }
}
