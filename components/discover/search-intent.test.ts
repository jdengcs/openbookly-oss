import { describe, expect, it } from "vitest";
import { consumerSearchIntent } from "./search-intent";

describe("consumer search intent", () => {
  it("keeps typed categories available for subsequent search-area requests", () => {
    expect(consumerSearchIntent("Coffee in Paris")).toEqual({ query: "Coffee in Paris", category: "coffee", nearMe: false });
    expect(consumerSearchIntent("Hotels near London").category).toBe("stays");
  });
  it("requests location only for explicit near-me intent and removes it from provider text", () => {
    expect(consumerSearchIntent("coffee near me")).toEqual({ query: "coffee", category: "coffee", nearMe: true });
    expect(consumerSearchIntent("Starbucks near me")).toEqual({ query: "Starbucks", category: "", nearMe: true });
    expect(consumerSearchIntent("near me")).toEqual({ query: "", category: "", nearMe: true });
    expect(consumerSearchIntent("Coffee in New York").nearMe).toBe(false);
    expect(consumerSearchIntent("Near Meadow Cafe").nearMe).toBe(false);
  });
});
