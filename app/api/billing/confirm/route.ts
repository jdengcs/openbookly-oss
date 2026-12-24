import { z } from "zod";
import { businessDto, ownedBusiness, requireUser } from "@/lib/server/businesses";
import { consumeLimit } from "@/lib/server/db";
import { getStripe, reconcileBusinessSubscription } from "@/lib/server/stripe";
import { apiError, assertSameOrigin, idSchema, readBody } from "@/lib/server/security";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(true);
    const { businessId, sessionId } = await readBody(request, z.object({
      businessId: idSchema,
      sessionId: z.string().min(8).max(240).regex(/^cs_[a-zA-Z0-9_]+$/).optional(),
    }).strict(), 2048);
    const business = await ownedBusiness(businessId, user.id);
    await consumeLimit(`billing-confirm:${user.id}`, 60, 3600);
    const status = await reconcileBusinessSubscription(getStripe(), business, { sessionId });
    return Response.json({ business: businessDto(await ownedBusiness(businessId, user.id)), status }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = apiError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
