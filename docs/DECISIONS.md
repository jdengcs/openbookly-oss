# Product and architecture decisions

These are intentional constraints, not placeholders to undo without a reason. They were recorded in September 2026; provider terms, prices, and model catalogs may have changed since.

| Decision | Why | Revisit when |
| --- | --- | --- |
| Default Google map and native business points | Visitors expect Google's familiar map and business information. Google mode turns on when its restricted keys are configured; without them the fallback is used | Provider terms, cost, or account availability change |
| Official Google Places UI Kit card with an adjacent Ask section | Google renders the familiar business card and its attribution; Openbookly adds the business-specific conversation | Stable UI Kit supports another useful configuration. Do not replace it with a bespoke imitation |
| OpenStreetMap, Photon, and Leaflet as the configuration fallback | Real worldwide places stay available without a Google account; raster rendering avoids a WebGL requirement | A contracted fallback is justified by traffic. Never mix Google data with another provider's map |
| Native Google autocomplete and Essentials search-result widgets | Matching and ranking stay with Google; viewport bias and restriction remain provider-native; the camera follows Google's result type for cities and postal codes | Widget availability or a deliberate provider or cost change |
| Separate provider data lifetimes | OpenStreetMap snapshots may use their validated cache. Google keeps IDs, transient details, and a separate 28-day coordinate cache only | Provider terms change, with a deliberate migration rather than indiscriminate caching |
| Canonical `osm:N/W/R:<number>` and `google:<placeId>` IDs | Claims and conversations attach to validated provider identity; owner profile fields for Google places are entered independently | Adding another provider requires explicit provenance and validation |
| Business-specific popup opened from its card | The place stays the interaction context; a global corner launcher was deliberately rejected | Only with a deliberate change to the consumer experience |
| Confirmed email plus self-attestation | Favors quick onboarding | Fraud rates justify stronger verification. Never claim independent verification |
| Text in Supabase Postgres | One storage platform; full-text retrieval and simple deletion | Document volume, OCR, or media creates a concrete need for object storage |
| Server-only database access with denied public grants | The application verifies Supabase Auth identity before owner-scoped service access, keeping private knowledge and billing off the public Data API | A deliberate JWT and RLS integration is designed and tested |
| Supabase Auth with native website forms | Consolidates accounts and database operations in one provider | Requirements demand another identity provider |
| Approximate IP city on first load | A useful local map without interrupting anonymous browsing with a location prompt | The visitor explicitly chooses another area or device location |
| Host traffic and speed analytics plus Supabase action aggregates | Works on free hosting tiers; custom hosted events require a paid plan | Reporting volume or analysis needs justify a dedicated analytics service |
| Direct Stripe subscription per business | Per-profile Premium with clear payment ownership | Add multi-location billing only with explicit product requirements |
| Private, expiring developer Premium override | Testing access without touching Stripe records; grants require a developer who actually owns the business | Testing requirements change. Developer membership never grants platform administration |
| Free on an inexpensive model, Premium on a stronger one | Predictable cost on the free tier and a visible quality difference for the paid one | Model IDs or pricing change; update spend reservations together |
| Explicit moderation and no model tools for claimed businesses | Model instructions alone cannot protect data and money | New action tools require separate authorization and threat modeling |
| 90-day bounded transcripts and explicit follow-up consent | Owners get interaction history and after-hours leads; an essential anonymous cookie protects visitor access; owner reads are scoped to the canonical place; contact details never enter the model | Retention or product requirements change, with updated disclosure |
| Model-only default; one read-only web lookup on explicit request for unclaimed businesses | Keeps search cost low. Only explicit lookup intent in the current message enables tools and the higher reserve. Selected identity never enables search | Grounding provider or cost policy changes |
| Selected name and address as unverified AI identity | Lets a generic question refer to the selected business. Strict per-request context allows a name of 200 characters and an address of 500 only, with no extra Google lookup or stored provider snapshot. Claimed owner profiles take precedence | Identity or context requirements change, or the provider's terms for your use do not permit it |
| Daily metadata cleanup plus hourly Google coordinate cleanup | Bounds temporary rows and enforces provider retention without another service; preserves budgets, pending reservations, billing, and audit records | Traffic exceeds the bounded batch capacity |
| Durable 150/day Google server request cap | A shared UTC-day allowance covers geocoding, text search, selected details, and Premium coordinate refresh, failing closed before outbound calls | A deliberate budget review. Browser Maps and UI Kit quotas are separate and not enforced by this counter |
| Auth and payment setup failures shown honestly | No dummy success and no paid-but-unavailable service | Real provider smoke tests prove readiness |
| Live subscriptions behind an explicit launch switch; Free tier always available | Production requires verified Stripe readiness and `BILLING_LAUNCH_ENABLED=true` | Confirm that the hosting plan permits commercial use before charging customers |
| Deployment identity from configuration | Site URL, support address, and administrators come from environment variables so a fork never points at another operator's domain, inbox, or accounts | Never. Do not reintroduce hardcoded operator identity |

## Sources consulted during implementation

- [OpenAI model catalog](https://developers.openai.com/api/docs/models): model capabilities and per-token prices used for the spend reservations.
- [Google Place Details](https://developers.google.com/maps/documentation/javascript/places-ui-kit/place-details): the official stable card, configurable content, and native point-of-interest integration.
- [Google Text Search](https://developers.google.com/maps/documentation/places/web-service/text-search): categorical location restriction differs from soft location bias.
- [Google service-specific terms](https://cloud.google.com/maps-platform/terms/maps-service-terms): ID and coordinate caching exceptions. A separate Maps Grounding permission is not a general license to forward Places data to a model. See `GOOGLE_MAPS.md`.
- [Photon API and permitted demo use](https://github.com/komoot/photon): reasonable low-volume use is allowed, with no availability guarantee and possible throttling.
- [Photon API reference](https://github.com/komoot/photon/blob/master/docs/api-v1.md): reverse category search and named-location search.
- [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/): visible attribution, browser caching and referrer, no bulk prefetch.
- [Supabase server-side Auth](https://supabase.com/docs/guides/auth/server-side/creating-a-client): request cookies, server identity verification, and session refresh.
- [Vercel custom events](https://vercel.com/docs/analytics/custom-events): custom-event reporting requires a paid plan.
- [Vercel Speed Insights pricing](https://vercel.com/docs/speed-insights/limits-and-pricing): what the free allocation includes.

Do not reuse provider descriptions as a claim that the product is compliant, independently verified, or available with an SLA. Do not copy Google Places data onto another provider's map without checking the provider's current terms.
