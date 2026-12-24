import { expect, it, vi } from "vitest";
import type { Response as OpenAIResponse } from "openai/resources/responses/responses";
vi.mock("server-only", () => ({}));
import { webAnswerMetadata } from "../../lib/server/web-answer";
it("reserves spending for every hosted search invocation, including non-search and failed actions", () => {
  const response = { output: [
    { type: "web_search_call", status: "completed", action: { type: "search" } },
    { type: "web_search_call", status: "completed", action: { type: "open_page" } },
    { type: "web_search_call", status: "failed", action: { type: "find" } },
  ] } as unknown as OpenAIResponse;
  expect(webAnswerMetadata(response)).toEqual({ lookup: "web", webSources: [], searchCalls: 3 });
});
it("preserves citation offsets across output fragments and rejects unsafe URLs or invalid ranges", () => {
  const response = { output: [{ type: "message", content: [
    { type: "output_text", text: "First. ", annotations: [] },
    { type: "output_text", text: "Second.", annotations: [
      { type: "url_citation", url: "https://example.com", title: "Source", start_index: 0, end_index: 6 },
      { type: "url_citation", url: "javascript:alert(1)", title: "Invalid", start_index: 0, end_index: 2 },
      { type: "url_citation", url: "https://example.com", title: "Invalid range", start_index: 0, end_index: 90 },
    ] },
  ] }] } as unknown as OpenAIResponse;
  expect(webAnswerMetadata(response).webSources).toEqual([{ url: "https://example.com/", title: "Source", startIndex: 7, endIndex: 13 }]);
});
