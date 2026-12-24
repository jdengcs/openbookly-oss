# Provider costs and limits

Running this application can cost money at every provider. This page separates what the application enforces from what it cannot, so you can set your own limits before real traffic arrives. Prices and plan rules below reflect what was reviewed in September 2026; check each provider's current pricing before you rely on them.

| Provider | What the application enforces | What it cannot enforce |
| --- | --- | --- |
| OpenAI | Durable reservations against a monthly application budget (`AI_MONTHLY_BUDGET_CENTS`, default $50, maximum $100), a per-business Premium allowance (`AI_PREMIUM_BUSINESS_BUDGET_CENTS`, default $12), and 500 Premium requests per business per 24-hour window | Usage of the same key outside this application. Set a hard project budget in the OpenAI console as well |
| Google Maps | Every server-side Google request reserves one slot from a shared maximum of 150 per UTC day | Browser map loads, autocomplete, place search, and place cards. These are billed to your key and bypass the server counter. Google's price list includes a monthly no-charge allowance per product (10,000 map loads when last checked in December 2026) |
| Stripe | Live checkout stays off until `BILLING_LAUNCH_ENABLED=true` | Stripe's processing fees on real payments |
| Supabase | Bounded row growth through rate limits, per-record size limits, and scheduled cleanup | Plan quotas. A free project can be restricted or paused when its quotas are reached |
| Hosting | Nothing | Function, bandwidth, and build limits, and whether your plan permits commercial use |
| Auth email | Shared signup, recovery, and resend quotas | Your SMTP provider's sending limits |

Do not raise a limit merely because more usage is available. Lower the request limits before a free quota is exhausted rather than upgrading a provider automatically.

## Google safeguards and their limits

- Restrict the browser key to your production origin and `http://localhost:3000/*`, and to Maps JavaScript, Places UI Kit, and Places API (New). Preview deployment hostnames are not authorized unless you add them; verify Google features on localhost and on your production domain.
- Restrict the server key to Places API (New) and Geocoding, and keep it server-only. Each outbound request reserves one shared daily slot before calling Google. A missing database, an exhausted limit, or a provider failure does not fall back to unmetered retries.
- `GOOGLE_MAPS_DAILY_REQUESTS` can lower the 150/day maximum but never raise it. 150 × 31 = 4,650 server requests per month. This is a request ceiling, not a dollar guarantee: SKUs, optional fields, browser calls, other use of the account, and future prices have separate costs.
- **A billing budget is an alert, not a spending cap.** It notifies you; it does not stop abusive browser map loads. The Cloud console does not always let you adjust the relevant Maps quotas, and spend-cap enforcement may not cover Maps. Check what your account offers.
- A Google Cloud free trial closes when its credit or time expires unless you activate a paid account. Maps requests then fail with a billing error. Decide deliberately whether to activate paid billing, because that removes the trial's built-in ceiling.
- `NEXT_PUBLIC_GOOGLE_MAPS_ENABLED=false` disables Google in the next build and restores the OpenStreetMap fallback. Disabling the browser key in Google Cloud is the immediate provider-side stop if credentials are being abused; redeploying alone cannot revoke a key already loaded in a browser.

## Hosting and paid checkout

Check your host's terms before accepting payments. Some free hosting plans are limited to personal, non-commercial use, and a free plan can pause the site when it reaches its limits. Keep `BILLING_LAUNCH_ENABLED=false` until your hosting, Stripe account, and Premium model are all ready. Test-mode checkout works without the launch switch. Complimentary developer Premium never creates a Stripe subscription or changes paid billing records.

## AI spend per request

Every new chat question is permanently claimed by its UUID before an OpenAI call. Repeating the same question ID returns its saved answer or its safe prior failure; it cannot buy another generation. A timed-out attempt keeps its conservative budget reservation, and a visitor must explicitly choose a new request to ask again. A completed reply is acknowledged only after private transcript storage succeeds.

| Request | Maximum reservation before generation | Settlement |
| --- | --- | --- |
| Ordinary model-only answer on the free model, claimed or unclaimed | $0.008 | Actual input and output tokens, including any 25% cache-write surcharge |
| Claimed Premium business on the premium model | $0.40 | Same token accounting; the global and the per-business monthly ceilings both apply |
| Explicitly requested online lookup for an unclaimed business on the free model | $0.60 | Actual tokens plus $0.01 for each hosted `web_search_call`, including non-search actions. At most one tool invocation is requested. Whole-request long-context pricing applies above 272,000 input tokens |

Web search is disabled by default. Only explicit lookup intent in the visitor's latest message enables it; missing owner knowledge or a question about changing details does not. There is no separate paid classifier call. Model-only answers incur token charges only. A reservation is a ceiling held before generation, not a per-answer price.

The reservations were derived from the reviewed prices of $0.20 / $1.20 per million input / output tokens for the free model and $10 / $50 for the premium model, plus hosted tool pricing. Above 272,000 input tokens, the whole request costs 2× input and cache and 1.5× output. The conservative web bound includes 24,000 initial input tokens plus 1,050,000 post-tool context tokens, all at the 25% cache-write surcharge and the long-context rate, 900 output tokens, and one $0.01 search:

`(24,000 + 1,050,000) × $0.20/1M × 2 × 1.25 + 900 × $1.20/1M × 1.5 + $0.01 = $0.54862`, reserved as $0.60.

The analogous upper bound is $0.00708 for a claimed free answer, covered by $0.008, and $0.375 for Premium, covered by $0.40. Missing or malformed usage data keeps the entire reservation. An uncertain provider request never releases its reservation automatically.

If you change a model, its context size, its tools, or its price, recompute these reservations and update `lib/server/ai.ts`, `lib/server/web-answer.ts`, and their tests together. The server rejects unreviewed model IDs so that a model change cannot silently defeat spending controls. Larger reservations can pause new requests sooner when the remaining budget is small; do not raise the monthly cap to hide an accounting problem.

## Storage growth

Durable storage is bounded: 200 new conversations per day platform-wide, 20 per day per network fingerprint, 2,000 new turns per day globally, and 30 turns per conversation. Each question is at most 2,000 characters or 8,000 bytes; saved answer JSON is at most 16 KB. Follow-up contact requests are at most one per conversation, require explicit consent, and allow 5 writes per day per visitor and 200 per day globally. Activity is capped at 5,000 records per day globally and 500 per day per network fingerprint.

Transcripts and contact requests expire 90 days after conversation creation; activity expires 90 days after the event. A service-only daily job removes expired rows in bounded batches, and all reads exclude expired records immediately. Business knowledge has separate per-business limits and is kept until its owner deletes it. Pending AI reservations, all budgets, and payment idempotency history are retained.

These limits bound growth; they do not guarantee that a particular plan's storage quota can never be reached. Monitor database size as traffic grows.

## Public visitor counter

The counter uses the same database and hosting functions; it needs no additional service. Aggregate reads have 15-second shared caching. A visible, recently active browser sends at most one heartbeat per minute. Signed-cookie issuance and new enrollment have conservative per-network and global bounds (2,000 new browsers per day), with bounded retries and no writes for excluded traffic. Presence rows are cleaned hourly in batches; small hashed identities are retained to prevent recounting.

## References

- [Google Maps pricing](https://developers.google.com/maps/billing-and-pricing/pricing)
- [Google Cloud free trial](https://cloud.google.com/free/docs/free-cloud-features)
- [Google Cloud budget alerts](https://cloud.google.com/billing/docs/how-to/budgets)
- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing)
- [Vercel plans](https://vercel.com/docs/plans)
