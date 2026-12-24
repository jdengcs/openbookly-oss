import { resolvePlace } from "@/lib/places";
import type { Place } from "@/lib/types";
import { answerQuestion } from "@/lib/server/ai";
import { consumeLimit } from "@/lib/server/db";
import { beginTurn, finishTurn, publicReply, safeStoredReply, serverHistory, visitorCapability } from "@/lib/server/conversations";
import { ApiError, apiError, assertSameOrigin, chatSchema, readBody, requestFingerprint } from "@/lib/server/security";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  let attempt: { conversationId: string; requestId: string; hash: string } | undefined;
  let authorized: { conversationId: string; requestId: string } | undefined;
  try {
    assertSameOrigin(request);
    const body = await readBody(request, chatSchema, 12_000);
    const { hash } = visitorCapability(request);
    // The row lock and permanent request ID provide cross-instance exclusion.
    // A retry reads the stored result before any model or spending reservation.
    const turn = await beginTurn(body.conversationId, body.placeId, hash, body.requestId, body.message);
    authorized = { conversationId: body.conversationId, requestId: body.requestId };
    if (turn.state === "completed") return Response.json({ ...publicReply(safeStoredReply(turn.reply)), ...authorized }, { headers: { "Cache-Control": "no-store" } });
    if (turn.state === "processing") throw new ApiError(409, "An answer is still being prepared. Check again in a moment.", "conversation_busy");
    if (turn.state === "failed") throw new ApiError(turn.errorStatus || 503, turn.errorMessage || "This answer was interrupted. Choose Ask again to send a new request.", turn.errorCode || "answer_interrupted");
    if (turn.state === "full") throw new ApiError(409, "This conversation has reached its question limit. Start a new conversation to continue.", "conversation_full");
    if (turn.state === "limited") throw new ApiError(429, "Conversations have reached today’s limit. Please try again later.", "rate_limited");
    attempt = { ...authorized, hash };
    const fingerprint = requestFingerprint(request);
    await consumeLimit(`chat-minute:${fingerprint}`, 10, 60);
    await consumeLimit(`chat-day:${fingerprint}`, 100, 86400);
    // Use the selected card's bounded identity without another provider lookup.
    // Claimed profiles still override it in answerQuestion; authorization above
    // uses canonical IDs, never these untrusted display strings.
    const place: Place | null = body.placeId.startsWith("google:") ? { id: body.placeId, name: body.placeContext?.name || "this business", address: body.placeContext?.address || "", category: "Place", latitude: 0, longitude: 0, source: "openbookly" } : await resolvePlace(body.placeId);
    if (!place) throw new ApiError(404, "Search for this place on the map to start a conversation.", "place_not_found");
    const history = await serverHistory(body.conversationId, body.requestId);
    const reply = safeStoredReply(await answerQuestion(place, history));
    const saved = await finishTurn(body.conversationId, hash, body.requestId, reply);
    if (!saved) throw new ApiError(503, "This answer was interrupted. Choose Ask again to send a new request.", "answer_interrupted");
    attempt = undefined;
    return Response.json({ ...publicReply(reply), ...authorized }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (attempt) {
      const safeError = error instanceof ApiError ? error : new ApiError(503, "This answer could not be completed. Choose Ask again to send a new request.", "answer_failed");
      // If this write is uncertain, keep the turn reserved. Reusing the request
      // ID can never trigger another paid call, even after a server timeout.
      let failureConfirmed = false;
      try { failureConfirmed = await finishTurn(attempt.conversationId, attempt.hash, attempt.requestId, null, safeError); }
      catch { console.error("Conversation completion could not be confirmed"); }
      error = failureConfirmed ? safeError : new ApiError(503,
        "We couldn’t confirm whether this answer was saved. Check the answer again before sending a new request.", "answer_unconfirmed");
    }
    const response = apiError(error);
    if (!authorized) return response;
    return Response.json({ ...await response.json(), ...authorized }, { status: response.status, headers: { "Cache-Control": "no-store", ...(error instanceof ApiError && error.code === "conversation_busy" ? { "Retry-After": "3" } : response.status === 429 ? { "Retry-After": "60" } : {}) } });
  }
}
