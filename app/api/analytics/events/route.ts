import { z } from "zod";
import { EVENT_NAMES } from "@/lib/analytics";
import { recordWebsiteEvent } from "@/lib/server/analytics";
import { consumeLimit } from "@/lib/server/db";
import { apiError, assertSameOrigin, readBody, requestFingerprint } from "@/lib/server/security";

export const runtime = "nodejs";
const eventSchema = z.object({ event: z.enum(EVENT_NAMES) }).strict();

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    if (request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1") {
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }
    const { event } = await readBody(request, eventSchema, 256);
    if (process.env.NODE_ENV !== "production" || process.env.VERCEL_ENV === "preview" || process.env.VERCEL_ENV === "development") {
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }
    await consumeLimit(`website-events:${requestFingerprint(request)}`, 120, 60);
    await recordWebsiteEvent(event);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
