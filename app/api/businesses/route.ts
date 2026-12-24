import { resolvePlace } from "@/lib/places";
import { SUPPORT_EMAIL } from "@/lib/site";
import { getDb, consumeLimit } from "@/lib/server/db";
import { businessDto, BusinessRow, requireUser } from "@/lib/server/businesses";
import { ApiError, apiError, assertSameOrigin, claimSchema, readBody } from "@/lib/server/security";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const { data, error } = await getDb().from("business_entitlements").select("*, knowledge_documents(count)").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    return Response.json({ businesses: (data as BusinessRow[]).map(businessDto) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(true);
    const body = await readBody(request, claimSchema);
    await consumeLimit(`claims:${user.id}`, 5, 86400);
    // Resolve the identifier server-side to prevent claiming a nonexistent place.
    // Google content is transient: only its ID may enter the permanent profile.
    const place = await resolvePlace(body.placeId);
    if (!place) throw new ApiError(404, "Search for this place on the map before claiming it.", "place_not_found");
    const google = place.id.startsWith("google:");
    if (google && !body.ownerProfile) throw new ApiError(400, "Enter your own business details to claim this place.", "owner_profile_required");
    const profile = body.ownerProfile;
    const fields = profile ? {
      name: profile.name, address: profile.address, category: profile.category,
      website: profile.website || null, phone: profile.phone || null,
      latitude: null, longitude: null, profile_source: "owner",
    } : {
      name: place.name, address: place.address, latitude: place.latitude,
      longitude: place.longitude, category: place.category,
      website: place.website || null, phone: place.phone || null,
      profile_source: "openstreetmap",
    };
    const { data, error } = await getDb().from("businesses").insert({
      place_id: place.id, owner_id: user.id, owner_email: user.email,
      ...fields,
      contact_name: body.contactName, claim_status: "self-attested",
    }).select("*").single();
    if (error?.code === "23505") throw new ApiError(409, `This business has already been claimed. Contact ${SUPPORT_EMAIL} if you need help with ownership.`, "already_claimed");
    if (error) throw error;
    // The claim transaction may grant developer Premium. Read the authoritative
    // entitlement so the new business appears with its actual plan immediately.
    const { data: entitled, error: entitlementError } = await getDb().from("business_entitlements")
      .select("*").eq("id", data.id).eq("owner_id", user.id).single();
    if (entitlementError) throw new ApiError(503, "Your business was claimed, but its plan could not be loaded. Refresh your dashboard to view it.", "claim_saved");
    return Response.json({ business: businessDto(entitled as BusinessRow) }, { status: 201 });
  } catch (error) { return apiError(error); }
}
