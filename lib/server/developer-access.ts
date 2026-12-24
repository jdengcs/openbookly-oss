import "server-only";
import type { DeveloperSettings } from "@/lib/platform-types";
import { requirePlatformAdmin } from "./analytics";
import { getDb } from "./db";
import { ApiError } from "./security";

export async function getDeveloperSettings(): Promise<DeveloperSettings> {
  await requirePlatformAdmin();
  const db = getDb();
  const { data: accounts, error } = await db.from("developer_accounts").select("email,user_id,active,created_at").order("created_at").limit(100);
  if (error) throw error;
  const ids = (accounts ?? []).map(account => account.user_id);
  const businesses = ids.length ? await db.from("business_entitlements").select("id,name,address,place_id,owner_email,subscription_status,premium_source,complimentary_until").in("owner_id", ids).order("created_at", { ascending: false }).limit(100) : { data: [], error: null };
  if (businesses.error) throw businesses.error;
  return {
    accounts: (accounts ?? []).map(row => ({ email: row.email, userId: row.user_id, active: row.active, createdAt: row.created_at })),
    businesses: (businesses.data ?? []).map(row => ({ id: row.id, name: row.name, address: row.address, placeId: row.place_id, ownerEmail: row.owner_email, subscriptionStatus: row.subscription_status, premiumSource: row.premium_source, complimentaryUntil: row.complimentary_until })),
  };
}

/** Email is resolved to a provider-verified immutable account ID before granting. */
export async function verifiedDeveloperIdentity(email: string): Promise<string> {
  const db = getDb();
  // Keep the initial administrative workflow bounded. This does not expose the
  // provider's account list to the browser or trust editable profile metadata.
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 100 });
    if (error) throw new ApiError(503, "Account verification is temporarily unavailable.", "auth_unavailable");
    const user = data.users.find(user => user.email?.toLowerCase() === email);
    if (user) {
      if (!user.email_confirmed_at || user.is_anonymous) throw new ApiError(400, "That account needs a confirmed email before developer access can be enabled.", "email_verification_required");
      return user.id;
    }
    if (data.users.length < 100) break;
  }
  throw new ApiError(400, "Ask this person to create an account and confirm their email first.", "account_not_found");
}
