import "server-only";
import type { Response as OpenAIResponse } from "openai/resources/responses/responses";
import type { ChatReply } from "@/lib/types";

// One $0.01 search, the initial 24K-byte context plus a full 1,050K-token
// post-tool context, at 2x long-context input rates and 25% cache-write surcharge,
// plus 900 total output tokens at 1.5x, total $0.54862. Reserve $0.60 for margin.
// Search context "low" alone is not a hard token bound. Other models must not
// reuse this reservation without a new pricing review.
export const WEB_LOOKUP_RESERVE = 600_000;
export const WEB_SEARCH_MICRODOLLARS = 10_000;

export function webAnswerMetadata(response: OpenAIResponse): Pick<ChatReply, "lookup" | "webSources"> & { searchCalls: number } {
  const calls = (response.output || []).filter(item => item.type === "web_search_call");
  // Charge the budget for every hosted search tool invocation, including page
  // opens/finds and failed calls. Do not assume an action subtype is free.
  const searchCalls = calls.length;
  const webSources: NonNullable<ChatReply["webSources"]> = [];
  let offset = 0;
  for (const item of response.output || []) {
    if (item.type !== "message") continue;
    for (const content of item.content) {
      if (content.type !== "output_text") continue;
      for (const source of content.annotations) {
        if (source.type !== "url_citation") continue;
        try {
          const url = new URL(source.url);
          if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || source.url.length > 2048) continue;
          if (!Number.isInteger(source.start_index) || !Number.isInteger(source.end_index) || source.start_index < 0 || source.end_index <= source.start_index || source.end_index > content.text.length) continue;
          webSources.push({ url: url.href, title: (source.title || url.hostname).slice(0, 300), startIndex: offset + source.start_index, endIndex: offset + source.end_index });
        } catch { /* Provider URLs still need validation before linking. */ }
      }
      offset += content.text.length;
    }
  }
  return { lookup: calls.some(call => call.status === "completed") ? "web" : "unavailable", webSources: webSources.slice(0, 12), searchCalls };
}
