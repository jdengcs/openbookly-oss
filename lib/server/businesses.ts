import "server-only";
import { createAuthClient, verifiedAuthUser } from "./auth";
import type { Business, Place } from "@/lib/types";
import { getDb, databaseConfigured } from "./db";
import { ApiError, idSchema } from "./security";

export type BusinessRow = {
  id: string; place_id: string; owner_id: string; owner_email: string;
  name: string; address: string; latitude: number | null; longitude: number | null; category: string;
  profile_source: "openstreetmap" | "owner";
  website: string | null; phone: string | null; description: string;
  contact_name: string; claim_status: "self-attested"; subscription_status: string;
  stripe_customer_id: string | null; stripe_subscription_id: string | null;
  subscription_period_end: string | null; cancel_at_period_end: boolean;
  complimentary_until?: string | null; premium_source?: "stripe" | "complimentary" | null;
  created_at: string; chat_count: number; knowledge_documents?: { count: number }[];
};

export async function requireUser(verified = false) {
  const user = await verifiedAuthUser(await createAuthClient());
  if (!user) throw new ApiError(401, "Sign in to manage a business.", "sign_in_required");
  if (verified && (!user.email || !user.emailVerified)) {
    throw new ApiError(403, "Verify your email address before claiming a business.", "email_verification_required");
  }
  return user;
}

export function premiumActive(row: Pick<BusinessRow, "subscription_status" | "subscription_period_end" | "complimentary_until">): boolean {
  return (["active", "trialing"].includes(row.subscription_status) && !!row.subscription_period_end && new Date(row.subscription_period_end).getTime() > Date.now()) ||
    (!!row.complimentary_until && new Date(row.complimentary_until).getTime() > Date.now());
}

export function businessDto(row: BusinessRow): Business {
  return {
    id: row.id, placeId: row.place_id, businessId: row.id, name: row.name, address: row.address,
    latitude: row.latitude, longitude: row.longitude, category: row.category,
    website: row.website || undefined, phone: row.phone || undefined,
    source: "openbookly", claimed: true, premium: premiumActive(row), contactName: row.contact_name,
    claimStatus: row.claim_status, subscriptionStatus: row.subscription_status,
    subscriptionPeriodEnd: row.subscription_period_end, cancelAtPeriodEnd: row.cancel_at_period_end,
    premiumSource: row.premium_source ?? null, complimentaryUntil: row.complimentary_until ?? null,
    knowledgeCount: row.knowledge_documents?.[0]?.count ?? 0, chatCount: row.chat_count,
    createdAt: row.created_at,
  };
}

export async function ownedBusiness(id: string, ownerId: string): Promise<BusinessRow> {
  idSchema.parse(id);
  const { data, error } = await getDb().from("business_entitlements").select("*, knowledge_documents(count)").eq("id", id).eq("owner_id", ownerId).maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError(404, "This business was not found in your account.", "not_found");
  return data as BusinessRow;
}

export async function businessForPlace(placeId: string): Promise<BusinessRow | null> {
  const { data, error } = await getDb().from("business_entitlements").select("*").eq("place_id", placeId).maybeSingle();
  if (error) throw error;
  return data as BusinessRow | null;
}

/** Public directory projection: never returns owner, billing identifiers, or documents. */
export async function enrichPlaces(places: Place[]): Promise<Place[]> {
  const clearClaim = (place: Place): Place => ({ ...place, businessId: undefined, claimed: false, premium: false });
  if (!databaseConfigured() || !places.length) return places.map(clearClaim);
  const { data, error } = await getDb().from("business_entitlements")
    .select("id,place_id,subscription_status,subscription_period_end,complimentary_until,website,phone")
    .in("place_id", places.map(place => place.id).slice(0, 100));
  if (error) throw error;
  return places.map(place => {
    const row = data?.find(business => business.place_id === place.id);
    return row ? { ...place, businessId: row.id, claimed: true, premium: premiumActive(row), website: row.website || undefined, phone: row.phone || undefined } : clearClaim(place);
  });
}
