import type { Place } from "./types";

export const CHAT_PLACE_NAME_LIMIT = 200;
export const CHAT_PLACE_ADDRESS_LIMIT = 500;

/** Send identity from the selected card, never its full provider response. */
export function chatPlaceContext(place: Pick<Place, "name" | "address">) {
  return {
    name: place.name.trim().slice(0, CHAT_PLACE_NAME_LIMIT),
    address: place.address.trim().slice(0, CHAT_PLACE_ADDRESS_LIMIT),
  };
}
