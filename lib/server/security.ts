import { createHash } from "node:crypto";
import { SUPPORT_EMAIL } from "@/lib/site";
import { z } from "zod";
import { isPlaceId } from "@/lib/place-data";
import { CHAT_PLACE_ADDRESS_LIMIT, CHAT_PLACE_NAME_LIMIT } from "@/lib/chat-place-context";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "request_failed") {
    super(message);
  }
}

export function apiError(error: unknown): Response {
  if (error instanceof ApiError) {
    return Response.json({ error: error.message, code: error.code }, {
      status: error.status,
      headers: { "Cache-Control": "no-store", ...(error.status === 429 ? { "Retry-After": "60" } : {}) },
    });
  }
  if (error instanceof z.ZodError) {
    return Response.json({ error: error.issues[0]?.message ?? "Invalid request.", code: "invalid_input" }, { status: 400 });
  }
  // Never log request bodies, documents, provider payloads, or credentials.
  console.error("OpenBookly API operation failed", error instanceof Error ? error.name : "UnknownError");
  return Response.json({ error: "This service is temporarily unavailable. Please try again.", code: "service_unavailable" }, { status: 503 });
}

export function appOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (!configured && process.env.NODE_ENV === "production") {
    throw new ApiError(503, `The application URL needs to be configured. Contact ${SUPPORT_EMAIL}.`, "setup_required");
  }
  const url = new URL(configured || "http://localhost:3000");
  if (url.username || url.password || (process.env.NODE_ENV === "production" && url.protocol !== "https:")) {
    throw new ApiError(503, "The application URL is not configured correctly.", "setup_required");
  }
  return url.origin;
}

export function assertSameOrigin(request: Request): void {
  const allowed = new Set([appOrigin()]);
  if (process.env.VERCEL_URL) allowed.add(`https://${process.env.VERCEL_URL}`);
  const origin = request.headers.get("origin");
  if (!origin || !allowed.has(origin)) {
    throw new ApiError(403, "Please send this request from OpenBookly.", "invalid_origin");
  }
}

/** Bound bytes while reading, including chunked bodies with no Content-Length.
 * Preserve the raw text for webhook signature verification before JSON parsing. */
export async function readTextBody(request: Request, maxBytes = 32_768): Promise<string> {
  const length = Number(request.headers.get("content-length"));
  if (length > maxBytes) throw new ApiError(413, "This request is too large.", "payload_too_large");
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "A request body is required.", "invalid_input");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ApiError(413, "This request is too large.", "payload_too_large");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readBody<T extends z.ZodType>(request: Request, schema: T, maxBytes = 32_768): Promise<z.infer<T>> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new ApiError(415, "Send JSON with Content-Type: application/json.", "invalid_content_type");
  }
  const text = await readTextBody(request, maxBytes);
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch { throw new ApiError(400, "The request must contain valid JSON.", "invalid_input"); }
  return schema.parse(parsed);
}

export const idSchema = z.string().uuid("Choose a valid business.");
export const placeIdSchema = z.string().min(1).max(262).regex(/^[a-zA-Z0-9:_./-]+$/, "Choose a valid place.");
const plainText = (max: number) => z.string().trim().min(1).max(max).refine(value => !value.includes("\u0000"), "Text contains an unsupported character.");
export const knowledgeSchema = z.object({ title: plainText(160), content: plainText(100_000) }).strict();
const safeWebsite = z.string().trim().max(2048).refine(value => {
  if (!value) return true;
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password; }
  catch { return false; }
}, "Enter a complete http or https website address.");
export const ownerProfileSchema = z.object({
  name: plainText(300),
  address: plainText(1500),
  category: plainText(120),
  website: safeWebsite.optional(),
  phone: z.string().trim().max(80).optional(),
  independentlyProvided: z.literal(true, { error: "Confirm these details come from your own business information." }),
}).strict();
export const claimSchema = z.object({
  placeId: placeIdSchema,
  contactName: plainText(120),
  attested: z.literal(true, { error: "Confirm that you are authorized to represent this business." }),
  ownerProfile: ownerProfileSchema.optional(),
}).strict().refine(value => !value.placeId.startsWith("google:") || !!value.ownerProfile, "Enter your own business details to claim this place.");
export const businessPatchSchema = z.object({
  name: plainText(300).optional(),
  address: plainText(1500).optional(),
  category: plainText(120).optional(),
  contactName: plainText(120).optional(),
  website: safeWebsite.optional(),
  phone: z.string().trim().max(80).optional(),
  description: z.string().trim().max(1500).optional(),
}).strict().refine(value => Object.keys(value).length > 0, "Add a detail to update.");
export const chatSchema = z.object({
  placeId: placeIdSchema.refine(isPlaceId, "Choose a valid place."),
  conversationId: z.string().uuid(),
  requestId: z.string().uuid(),
  message: plainText(2000).refine(value => Buffer.byteLength(value, "utf8") <= 8000, "This question is too long."),
  // Identity context is untrusted; it cannot grant ownership or select a plan.
  placeContext: z.object({
    name: plainText(CHAT_PLACE_NAME_LIMIT),
    address: z.string().trim().max(CHAT_PLACE_ADDRESS_LIMIT).refine(value => !value.includes("\u0000"), "Text contains an unsupported character."),
  }).strict().optional(),
}).strict();

export function requestFingerprint(request: Request): string {
  // Vercel overwrites this header. Do not trust a caller-supplied X-Forwarded-For.
  const address = process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "unknown" : "local";
  const salt = process.env.RATE_LIMIT_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!salt) throw new ApiError(503, "Chat is waiting for secure storage setup.", "setup_required");
  return createHash("sha256").update(`${salt}:${address}`).digest("hex");
}

export function boundedInteger(value: string | undefined, fallback: number, ceiling: number): number {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? Math.min(number, ceiling) : fallback;
}

export function chunkKnowledge(content: string): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < content.length; start += 2300) {
    chunks.push(content.slice(start, start + 2500));
    if (start + 2500 >= content.length) break;
  }
  return chunks;
}
