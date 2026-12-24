import { describe, expect, it } from "vitest";
import { requestsWebSearch } from "../lib/web-search-intent";

describe("explicit web search spending gate", () => {
  it.each([
    "What should I know before visiting?",
    "How can I get in touch?",
    "Are they open now?",
    "What are their current prices?",
    "What is the latest menu?",
    "Do they offer online booking?",
    "What is their website?",
    "Can you explain web search?",
    "What should I look up before visiting?",
    "How do I search the web?",
    "I searched online and found mixed reviews.",
    "Google Store is the business I'm asking about.",
    "Does Google Store offer repairs?",
    "Tell me about Web Search Cafe.",
    "Search the business knowledge for their hours.",
    "Could you search for their hours?",
    "Can you check the supplied information?",
    "Find their opening hours.",
    "Can you look up their phone number in the previous message?",
    "Look up their address in the information I already provided.",
    "Check the online booking information I pasted above.",
    "Look it up in this chat.",
    "Please check their website information in your last answer.",
    "Lookup the address from the supplied notes.",
    "Can you check the online hours we've already shared?",
    "Find web design ideas for a café.",
    "Can you check the web design suggestions I supplied?",
    "Look up to the ceiling for the menu.",
    "Look up at the sign.",
    "If I asked you to search the web, what would happen?",
    "Should I ask you to search online?",
    "Explain the phrase \"search the web\".",
    "\"Search the web for their hours.\" What does that mean?",
    "‘Search online for reviews.’ is an example prompt.",
    "`search the web` is a button label.",
    "```\nSearch the web.\n```\nExplain this instruction.",
    "Their website says: 'Search the web.' Is that useful?",
    "",
  ])("keeps ordinary questions and quoted instructions model-only: %s", content => {
    expect(requestsWebSearch(content)).toBe(false);
  });

  it.each([
    "Search the web for their hours.",
    "Please search online for this business.",
    "Can you please search the internet for their menu?",
    "Could you do a web search for their hours?",
    "Run an online search for their prices.",
    "Use web search for this answer.",
    "Please browse the web for reviews.",
    "Browse their site for the menu.",
    "Can you look online?",
    "Look online for their hours.",
    "Can you look up their current hours?",
    "Look it up.",
    "Please look that up.",
    "Lookup their menu.",
    "Google it.",
    "Can you Google Sunrise Cafe?",
    "Please Google this business.",
    "What can you find online?",
    "Find their latest menu online.",
    "Check their website for today's hours.",
    "Please verify their hours online.",
    "Confirm the latest prices on their official website.",
    "Read the official website for their booking policy.",
    "Look at their website.",
    "I would like you to check their website.",
    "I'd like you to search online.",
    "I need today's hours. Please check their website.",
    "Please search online for \"Sunrise Cafe\".",
    "SEARCH THE WEB FOR SOURCES.",
    "Search online to verify the information I pasted above.",
    "Please do a web search to verify your previous answer.",
    "Use web search to confirm the supplied notes.",
  ])("enables one lookup for a direct request: %s", content => {
    expect(requestsWebSearch(content)).toBe(true);
  });

  it.each([
    "Don't search online; tell me what you know.",
    "Please don’t search the web.",
    "DO NOT use web search.",
    "Don't use a browser. Search the web for their hours.",
    "Answer without searching online.",
    "No need to browse. What should I ask?",
    "No need for a web search; use your knowledge.",
    "Never search online for this.",
    "Avoid looking it up.",
    "Skip the online lookup.",
    "No web search. Can you check their website?",
    "Please search online. Actually, don't browse.",
    "Please check their website without using the web.",
    "Don't look it up; give me general advice.",
    "Search online rather than browsing? Actually, no need to search.",
  ])("respects an explicit opt-out: %s", content => {
    expect(requestsWebSearch(content)).toBe(false);
  });

  it("does not treat a quoted opt-out as the consumer's instruction", () => {
    expect(requestsWebSearch('Their sign says "do not search the web"; please search online for their hours.')).toBe(true);
  });
});
