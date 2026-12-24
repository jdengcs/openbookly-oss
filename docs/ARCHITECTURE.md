# Architecture

Openbookly is a single Next.js application. The browser talks only to the application's own routes; the application talks to Supabase, OpenAI, Stripe, and the map providers from the server. This page maps the code and lists the boundaries that changes must preserve.

## Request flow

```
Visitor browser ──► Next.js pages and /api routes ──► Supabase Postgres (service role, server-only)
        │                     │                  ├──► Supabase Auth (cookie sessions)
        │                     │                  ├──► OpenAI Responses + moderation
        │                     │                  ├──► Stripe (checkout, portal, webhooks)
        │                     │                  └──► Google Places / Geocoding, or Photon
        └──► Google Maps JavaScript and Places UI Kit, or OpenStreetMap tiles
```

The public map does not depend on authentication or session middleware, so an auth outage cannot take down search. `proxy.ts` refreshes sessions only for `/dashboard`, `/handler`, and `/platform`.

## Code map

| Area | Files |
| --- | --- |
| Deployment identity (site URL, support email) | `lib/site.ts` |
| Public map, native Google search, responsive layout | `components/discover/google-discover.tsx`, `google-search.tsx`, `google-search.css`; fallback `discover.tsx`, `discover.css`, `map-view.tsx` |
| Google map and place-card loading | `components/discover/google-map-view.tsx`, `google-maps-loader.ts`, `google-map-interactions.ts`, `google-place-card.tsx` |
| Business card, saved conversation, follow-up consent | `components/discover/place-details.tsx`, `follow-up-form.tsx`, `conversation-client.ts` |
| Owner inbox and per-business actions | `components/business/inbox-panel.tsx`, `conversation-detail.tsx`, `lib/server/conversations.ts`, `app/api/conversations/**`, `app/api/businesses/[id]/conversations/**` |
| Map providers and validated place handling | `lib/places.ts`, `lib/google-places.ts`, `lib/place-data.ts`, `lib/google-place-data.ts`, `app/api/places/**` |
| Shared public types | `lib/types.ts` |
| Owner welcome, dashboard, and forms | `components/business/**`, `app/dashboard/**` |
| Sign-in and session handling | `lib/server/auth.ts`, `auth-config.ts`, `auth-security.ts`, `proxy.ts`, `components/auth/**`, `app/api/auth/**`, `app/handler/**` |
| Approximate starting area | `components/discover/initial-area.ts`, `app/(landing-page)/page.tsx` |
| Traffic and action diagnostics | `components/website-analytics.tsx`, `lib/analytics.ts`, `lib/traffic-privacy.ts`, `app/platform/**`, `app/api/analytics/**` |
| Public visitor counter | `components/community/**`, `lib/community-client.ts`, `lib/server/community.ts`, `app/api/community/route.ts` |
| Authorization, bounded input, durable limits | `lib/server/businesses.ts`, `security.ts`, `db.ts` |
| Knowledge, chat, and cost reservations | `app/api/businesses/**`, `app/api/chat/route.ts`, `lib/server/ai.ts`, `lib/server/web-answer.ts`, `lib/chat-place-context.ts` |
| Billing | `app/api/billing/**`, `app/api/stripe/webhook/route.ts`, `lib/server/stripe.ts` |
| Complimentary developer Premium | `app/platform/testing/**`, `app/api/platform/**`, `lib/server/developer-access.ts`, `lib/platform-types.ts` |
| Public pages, metadata, crawler policy | `app/(marketing)/**`, `components/marketing/**`, `lib/public-content.ts`, `lib/seo.ts`, `app/robots.ts`, `app/sitemap.ts`, `app/llms.txt`, `app/llms-full.txt` |
| Privacy and terms | `app/privacy`, `app/terms`, `components/legal-page.tsx` |
| Data model and isolation tests | `supabase/migrations/**`, `supabase/tests/**` |

## Boundaries to preserve

**Data access**

- The Supabase service key is server-only. Every table has row-level security and direct public access is revoked. Owner identity is checked before every service-key operation.
- Store only explicitly selected public place fields in public JSON. Never spread cached or provider data into a response. Subscription status is enriched separately and never read from a client or a provider cache.
- Knowledge document titles, filenames, and identifiers are internal metadata. They stay in private storage and authorized owner views and never appear in visitor chat responses, replays, restored transcripts, or source chips. Customers see "Based on information provided by the business."

**Identity and claims**

- A claim requires a confirmed email and an explicit ownership declaration. It is self-attested. Do not describe it as independently verified.
- One business profile exists per canonical provider place (`google:<placeId>` or `osm:N|W|R:<number>`).
- Platform access always requires the administrator allowlist. Developer membership grants no administration.

**AI**

- Answers for claimed businesses have no model tools. Answers for unclaimed businesses default to model-only guidance; only an explicit lookup request in the visitor's current message enables exactly one read-only web search, with visible sources and a conservative cost reservation.
- Documents, web results, and conversation history are untrusted input. Retrieval is scoped to one business and one visitor conversation. Input and output are moderated.
- For an unclaimed Google place, the model receives only the selected card's bounded name and address as unverified identity. No other provider field enters model input.
- The model has no SQL, filesystem, booking, email, or payment authority.

**Conversations and consent**

- Transcripts and follow-up requests are retained for 90 days from conversation creation, then deleted by a bounded daily job. Reads exclude expired rows immediately.
- Anonymous visitors get an essential HttpOnly cookie that is stored only as a hash. Owners see conversations for their canonical place, including those queued before the claim.
- Signing in never shares contact details. A follow-up requires fresh, explicit consent, and contact fields never enter model input or analytics.

**Money**

- Stripe webhook signature, owner and customer mapping, price, and quantity determine entitlement. A success redirect is not payment confirmation.
- Complimentary Premium requires an active developer account, a matching business owner, and an unexpired grant. Its audit records are append-only, including for the service role.
- Live checkout requires the verified Premium model configuration and an explicitly enabled launch switch.
- Premium never silently falls back to a cheaper model.

**Maps**

- Google mode requires `NEXT_PUBLIC_GOOGLE_MAPS_ENABLED=true` and both keys. A Google outage must not place Google data on the fallback map.
- Preserve provider ranking and attribution. Gold stars mark an active Premium entitlement, not a rating or endorsement.
- Real maps and honest empty states replace sample listings. Test fixtures must never become public data or a production authentication bypass.

**Honesty**

- Never fabricate map results, analytics, AI answers, or payment success. Missing configuration returns an actionable `503`.

## Product shape worth knowing

- Chat opens from a selected business card in a compact floating conversation. There is intentionally no global chat launcher.
- Free uses `gpt-5.6-luna`; Premium uses `gpt-6-astra`. Neither visitors nor owners choose a model.
- The starting map area comes from the host's approximate IP city hint. The browser's precise location is requested only when the visitor presses the location control.
- Knowledge is text only: paste, or upload `.txt` / `.md`. There is no image, PDF, or object storage.

See [BACKEND.md](BACKEND.md) for contracts and limits, and [DECISIONS.md](DECISIONS.md) for the reasoning behind these choices.
