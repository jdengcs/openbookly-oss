import { z } from "zod";
import { ownedBusiness, requireUser } from "@/lib/server/businesses";
import { consumeLimit } from "@/lib/server/db";
import { getStripe } from "@/lib/server/stripe";
import { ApiError, apiError, appOrigin, assertSameOrigin, idSchema, readBody } from "@/lib/server/security";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { businessId } = await readBody(request, z.object({ businessId: idSchema }).strict());
    const business = await ownedBusiness(businessId, user.id);
    if (!business.stripe_customer_id) throw new ApiError(409, "This business does not have a billing account yet.", "no_billing_account");
    await consumeLimit(`billing:${user.id}`, 20, 3600);
    const portal = await getStripe().billingPortal.sessions.create({
      customer: business.stripe_customer_id,
      return_url: `${appOrigin()}/dashboard?business=${business.id}&billing=portal`,
      ...(process.env.STRIPE_PORTAL_CONFIGURATION_ID ? { configuration: process.env.STRIPE_PORTAL_CONFIGURATION_ID } : {}),
    });
    return Response.json({ url: portal.url }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
