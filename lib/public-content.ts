import { PREMIUM_REQUESTS_PER_WINDOW } from "@/lib/plan-limits";

export const publicContent = {
  businesses: {
    title: "AI assistant for local businesses",
    description: "Give customers AI answers from your business knowledge. Claim your Openbookly profile, add FAQs and services, and receive follow-up requests. Free to start.",
  },
  howItWorks: {
    title: "How Openbookly works",
    description: "Search the Openbookly map, select a local business, and ask a question without signing in. Learn where AI answers come from and how business follow-up works.",
  },
  faq: {
    title: "Frequently asked questions",
    description: "Answers about Openbookly business search, AI answers, claiming a business, text knowledge, customer follow-up, privacy, and Free and Premium plans.",
  },
} as const;

export const faqGroups = [
  { id: "exploring", title: "Finding places and getting answers" },
  { id: "businesses", title: "Managing your business" },
  { id: "plans", title: "Plans and privacy" },
] as const;

export type PublicFaq = {
  id: string;
  group: (typeof faqGroups)[number]["id"];
  question: string;
  answer: string;
};

// Shared by the visible FAQ and its machine-readable description.
// Keep this product guidance free of customer records and private knowledge.
export const publicFaqs: readonly PublicFaq[] = [
  {
    id: "what-is-openbookly",
    group: "exploring",
    question: "What is Openbookly?",
    answer: "Openbookly is a map-based business discovery service where you can find places and ask AI questions about a selected business. Business owners can claim their profile, add text knowledge for customer answers, and review conversations and optional follow-up requests in a private dashboard.",
  },
  {
    id: "search-without-account",
    group: "exploring",
    question: "Do I need an account to search or ask a question?",
    answer: "No. Public map search and standard AI conversations are free and available without signing in, subject to availability and fair-use limits. Select a business on the map or in search results, then open its conversation. An account is needed to manage a business.",
  },
  {
    id: "answer-sources",
    group: "exploring",
    question: "Where do the AI answers come from?",
    answer: "For a claimed business, the assistant uses owner-provided information when available. Answers grounded in supplied knowledge are labeled “Based on information provided by the business.” If no relevant knowledge is available, the answer is labeled AI guidance. For an unclaimed business, the assistant uses its existing model knowledge by default; those answers are not approved by the business and may lack current details. AI can make mistakes, so confirm important information directly with the business.",
  },
  {
    id: "online-lookup",
    group: "exploring",
    question: "Does every question search the web?",
    answer: "No. For an unclaimed business, an online lookup is enabled only when you explicitly ask for one in your current message, such as “search online.” Asking about current hours or prices alone does not enable a lookup. Online answers include available source links. Claimed-business answers use the owner's knowledge and do not perform web searches.",
  },
  {
    id: "follow-up",
    group: "exploring",
    question: "How do I ask a business to contact me?",
    answer: "Choose Request follow-up in the selected business conversation, provide the contact details you want to share, and give your consent. You can add details about your request. For a claimed business, the request is available in the owner's inbox. For an unclaimed listing, it waits until an owner joins. A request does not confirm a booking, send an email on your behalf, or guarantee a reply.",
  },
  {
    id: "claim-business",
    group: "businesses",
    question: "How do I claim my business on Openbookly?",
    answer: "Open the business dashboard, sign in with a confirmed email, and find your business. Enter your business details from information you are authorized to use, and confirm that you own or are authorized to manage the business. Claims use confirmed email and an ownership declaration; they are not independent verification of ownership. If your listing is already claimed by someone else, contact Openbookly for help.",
  },
  {
    id: "knowledge-files",
    group: "businesses",
    question: "What can I add to my business knowledge base?",
    answer: "Write or paste text about your services, products, menu, policies, or frequently asked questions. You can also load a plain text (.txt) or Markdown (.md) file. Each note supports up to 100,000 characters; file uploads must be under 400 KB. Each business can hold up to 50 notes and 2 million characters. Only include accurate information you have permission to share with customers.",
  },
  {
    id: "share-business",
    group: "businesses",
    question: "Can I share a link to my business?",
    answer: "Yes. Use Share on your selected business card or in your business dashboard to copy or share its Openbookly link. The link opens that business on Openbookly, where customers can ask questions without signing in. You can place the link on your website or include it in your own customer communications.",
  },
  {
    id: "plans-and-price",
    group: "plans",
    question: "How much does Openbookly cost?",
    answer: "Openbookly Free costs $0 and includes a claimed business profile, text knowledge, a customer AI assistant using GPT-5.6 Luna, and customer conversations without sign-in. Premium costs $20 USD per month for each subscribed business and adds a gold star on the map and GPT-6 Astra answers. Each business has its own plan. Applicable charges and any taxes are shown at checkout.",
  },
  {
    id: "premium-limits",
    group: "plans",
    question: "What are the Premium AI request limits?",
    answer: `Premium allows up to ${PREMIUM_REQUESTS_PER_WINDOW} AI requests per business in a 24-hour window, shared across all its customers. Each question or follow-up uses one request, and unsuccessful attempts can count. The window resets 24 hours after its first request. Monthly fair-use limits may pause answers before this ceiling is reached. When a limit is reached, answers pause and customers are asked to try later; Premium does not switch to the Free model.`,
  },
  {
    id: "gold-star",
    group: "plans",
    question: "What does the gold star on a business mean?",
    answer: "A gold star means the business has active Openbookly Premium access. It is not a customer rating, a recommendation, or independent verification of ownership. Premium does not guarantee a particular search ranking or customer response.",
  },
  {
    id: "cancel-premium",
    group: "plans",
    question: "How do I cancel Premium?",
    answer: "Open the billing section of your business dashboard and use the Stripe billing portal to cancel. Subscriptions renew monthly until canceled, and paid access normally continues through the current billing period. Each business subscription is managed separately. Deleting a knowledge note does not cancel a subscription.",
  },
  {
    id: "conversation-privacy",
    group: "plans",
    question: "Who can see my conversation and follow-up details?",
    answer: "New conversations are saved for 90 days and can be reviewed by the corresponding business owner, including after an unclaimed business joins. Follow-up contact information is shared only with your consent; signing in alone does not share your email. Separate follow-up form details are not sent to the AI model. Authorized Openbookly operators can inspect OpenAI request logs, which contain conversation context and business knowledge excerpts and are stored for at least 30 days. See the Privacy Policy for full details.",
  },
];

export const PUBLIC_FAQS = publicFaqs;

export const PUBLIC_SUMMARY = [
  "Openbookly is a map-based business discovery service. Visitors can search for businesses, select a business card, and open an AI conversation without signing in. Public discovery and standard AI chat are free, subject to availability and fair-use limits.",
  "Business owners can sign in with a confirmed email, find their business, enter their independently supplied business details, and declare that they own or are authorized to manage the business. An Openbookly claim uses confirmed email and self-attestation; it is not independent ownership verification.",
  "Owners can add text knowledge about services, products, menus, policies, and FAQs. Supported uploads are plain text (.txt) and Markdown (.md), under 400 KB, with up to 100,000 characters per note. Each business supports up to 50 notes and 2 million characters. The knowledge is intended for customer answers. Only include information you are authorized to share with customers.",
  "For a claimed business, the assistant uses owner-provided knowledge and does not search the web. Grounded answers show: Based on information provided by the business. For an unclaimed business, answers use existing model knowledge by default. A current-message explicit lookup request such as search online can enable web search with available source links. AI answers may be incorrect; confirm current hours, prices, availability, and other important details directly with the business.",
  "Openbookly Free costs $0 and provides a business profile, text knowledge, GPT-5.6 Luna answers, customer conversations, and a follow-up inbox. Premium costs $20 USD per month for each subscribed business and adds a gold map star and GPT-6 Astra answers. Each business has its own plan. Applicable charges and any taxes are shown at checkout. A gold star denotes Premium access, not a rating, endorsement, or independent ownership verification.",
  `Premium allows up to ${PREMIUM_REQUESTS_PER_WINDOW} AI requests per business in a 24-hour window shared across all its customers. Each question or follow-up uses one request, and unsuccessful attempts can count. The window resets 24 hours after its first request. Monthly fair-use limits may pause answers before the ceiling. At an allowance limit, answers pause without switching to the Free model. Premium subscriptions renew monthly until canceled through the billing portal.`,
  "Visitors can separately request follow-up and choose the contact details to share with explicit consent. Follow-up form contact details are not sent to the AI model. Requests for unclaimed businesses wait until an owner joins; no email, booking, reply, or response time is promised. Conversations and consented requests are available to the corresponding owner for 90 days. OpenAI request logs retain conversation context and knowledge excerpts for at least 30 days and are accessible to authorized Openbookly operators. See the Privacy Policy for the full data practices.",
] as const;
