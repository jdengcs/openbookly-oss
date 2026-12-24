import { parseSearch } from "@/lib/place-data";

/** Location is requested only when an explicitly submitted search says near me. */
export function consumerSearchIntent(value: string) {
  const nearMe = /(?:^|\s)near\s+me\s*$/i.test(value);
  const query = (nearMe ? value.replace(/\bnear\s+me\s*$/i, "") : value).trim();
  return { query, nearMe, category: parseSearch(query).category || "" };
}
