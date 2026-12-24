export type DeveloperAccount = { email: string; userId: string; active: boolean; createdAt: string };
export type DeveloperBusiness = { id: string; name: string; address: string; placeId: string; ownerEmail: string; subscriptionStatus: string; premiumSource: "stripe" | "complimentary" | null; complimentaryUntil: string | null };
export type DeveloperSettings = { accounts: DeveloperAccount[]; businesses: DeveloperBusiness[] };
