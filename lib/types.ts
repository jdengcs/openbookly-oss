export type MapBounds = { north: number; south: number; east: number; west: number };
export type SearchViewport = {
  center: { latitude: number; longitude: number };
  bounds?: MapBounds;
  zoom?: number;
  label?: string;
};
export type PlacesSearchResult = { places: Place[]; source: string; viewport?: SearchViewport; message?: string; intent?: "area" | "places" };

export type Place = {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  category: string;
  website?: string;
  phone?: string;
  source: "openstreetmap" | "openbookly" | "google";
  googleMapsUrl?: string;
  attributions?: { name: string; uri?: string }[];
  viewport?: MapBounds;
  businessId?: string;
  claimed?: boolean;
  premium?: boolean;
};

export type Business = Omit<Place, "id" | "latitude" | "longitude"> & {
  latitude: number | null;
  longitude: number | null;
  id: string;
  placeId: string;
  contactName: string;
  claimStatus: string;
  subscriptionStatus: string;
  subscriptionPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
  premiumSource?: "stripe" | "complimentary" | null;
  complimentaryUntil?: string | null;
  knowledgeCount?: number;
  chatCount?: number;
  createdAt: string;
};

export type KnowledgeDocument = {
  id: string;
  title: string;
  content: string;
  createdAt: string;
};

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ChatReply = {
  answer: string;
  sources: { id: string; title: string }[];
  grounding: "business" | "general";
  conversationId?: string;
  requestId?: string;
  lookup?: "web" | "unavailable" | "not_requested";
  webSources?: { url: string; title: string; startIndex: number; endIndex: number }[];
};
export type PublicChatReply = Pick<ChatReply, "answer" | "grounding" | "lookup" | "webSources" | "conversationId" | "requestId">;

export type FollowUpStatus = "requested" | "contacted" | "closed";
export type ConversationMessage = {
  id: string; requestId?: string; role: "user" | "assistant"; content: string; createdAt: string;
  status?: "completed" | "processing" | "failed"; errorCode?: string;
  grounding?: "business" | "general"; sources?: { id: string; title: string }[];
  lookup?: ChatReply["lookup"]; webSources?: ChatReply["webSources"];
};
export type ConversationSummary = {
  id: string; placeId: string; createdAt: string; updatedAt: string; messageCount: number;
  lastMessagePreview: string; followUpStatus: FollowUpStatus | null;
};
export type FollowUp = {
  id: string; conversationId: string; status: FollowUpStatus; name: string;
  email: string | null; phone: string | null; source: "manual" | "profile";
  details: string;
  consentVersion: "2026-09-13"; consentAt: string; createdAt: string; updatedAt: string;
};
export type BusinessActivity = {
  id: string; event: "business_card_open" | "chat_open" | "directions_click" | "business_website_click"; createdAt: string;
};
