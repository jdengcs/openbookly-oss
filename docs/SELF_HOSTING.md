# Running your own instance

This guide takes a fresh clone to a working deployment that you own and pay for. Every provider is optional except the database: the public map runs with no accounts, and each feature turns on when you configure the service behind it. Unconfigured features return an explicit setup message. Nothing is simulated.

The project is not actively maintained. Provider consoles, prices, and model names change, so treat this as a map of what the code expects and check each provider's current documentation as you go.

## What each provider enables

| Provider | Needed for | Without it |
| --- | --- | --- |
| None | Public map and search through OpenStreetMap tiles and Photon | n/a |
| Supabase | Accounts, business claims, knowledge, saved conversations, limits, analytics, billing state | Owner and chat features return `503 setup_required` |
| OpenAI | AI answers and moderation | Chat explains that the assistant is not connected |
| Google Cloud (Maps Platform), recommended | Google basemap, native place search and autocomplete, official place cards | The plainer OpenStreetMap fallback is used |
| Stripe | $20/month Premium subscriptions | Premium checkout is unavailable; Free keeps working |
| An SMTP provider (for example Resend) | Reliable Supabase Auth email delivery | Supabase's limited built-in email service is used |
| Vercel | Hosting | See [Hosting elsewhere](#hosting-elsewhere) |

## 1. Local development

Use Node.js 22.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

`.env.local` is ignored by Git. Keep every credential there or in your host's environment settings, and never in a file that is committed. Variables prefixed `NEXT_PUBLIC_` are sent to browsers and fixed at build time, so never put a secret in one and rebuild after changing one.

## 2. Identity of your deployment

Set these first. They keep your instance from pointing at anyone else's domain or inbox.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_APP_URL` | Your public origin without a trailing slash, for example `https://example.com`. Used for canonical URLs, the sitemap, share links, same-origin checks on every write, and billing return URLs. Production requires HTTPS. |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | The help address shown in the interface, error messages, legal pages, and the `User-Agent` sent to OpenStreetMap services. Use an inbox you monitor. |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated, email-verified accounts that may open `/platform` and `/platform/testing`. Empty means nobody. |

## 3. Supabase

1. Create a new Supabase project that is used only for this application.
2. Apply every file in `supabase/migrations` in filename order. With the Supabase CLI, link the project and run `supabase db push` (run `supabase init` first if the CLI asks for a project configuration); you can also run the files in order in the SQL editor. The migrations enable `pg_cron` where available and schedule the cleanup jobs described in [BACKEND.md](BACKEND.md).
3. Copy the project URL, the publishable key (it must start with `sb_publishable_`), and the service role key into `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. The service role key is server-only. Never give it a `NEXT_PUBLIC_` name.
4. In Auth settings, set the site URL to your `NEXT_PUBLIC_APP_URL`, add `<your origin>/api/auth/callback**` to the redirect allowlist, and keep email confirmation required.
5. Configure custom SMTP so account emails are delivered from your own domain.

Database access is deliberately server-only. Every table has row-level security with no browser policies, and direct `anon` / `authenticated` access is revoked. Do not add public policies to silence advisor notices. `npm run test:db` proves these properties against every migration; see [TESTING.md](TESTING.md).

### Email links

The callback route at `/api/auth/callback` accepts Supabase PKCE `code` links and `token_hash` links with `type` set to `signup`, `email`, or `recovery`. If you want confirmation and recovery emails to work when opened on a different device, point your email templates at `/api/auth/callback?token_hash=…&type=…` using Supabase's template variables.

### Sign-in options

The sign-in page shows only a Google button by default. Email and password forms are present but hidden by the `EMAIL_AUTH_UI_ENABLED` constant in `components/auth/auth-form.tsx`. Set it to `true` to show them. The server routes for email accounts are active either way.

To enable Google sign-in, create a Google OAuth **web** client, add `https://<your-project-ref>.supabase.co/auth/v1/callback` as an authorized redirect URI, enable the Google provider in Supabase Auth with that client, then set `SUPABASE_GOOGLE_ENABLED=true`.

## 4. OpenAI

1. Create a dedicated project and API key, and set `OPENAI_API_KEY`.
2. Set a hard monthly budget on that project in the OpenAI console. The application keeps its own durable ceiling (`AI_MONTHLY_BUDGET_CENTS`, default $50, maximum $100), but that only bounds requests made by this application.
3. Confirm that your account can call both configured models, then set `OPENAI_PREMIUM_ENABLED=true`. Keep `OPENAI_PREMIUM_MODEL=gpt-6-astra` set explicitly, as in `.env.example`: Premium checkout refuses to start without it. `npm run check:connections -- --exercise-ai` makes two tiny billable requests to prove it.

The model IDs are pinned in `lib/server/ai.ts` together with their prices and per-request cost reservations. If those models are unavailable to you or their prices have changed, update the model IDs, prices, and reservations together and re-run the tests. The server rejects an unreviewed model override on purpose.

Chat generations are sent with `store: true`, so requests and responses are retained in your OpenAI project's logs under OpenAI's retention policy. The privacy page discloses this. If you do not want provider-side logs, change that setting in `lib/server/ai.ts` and update your privacy policy to match.

## 5. Stripe (optional)

1. Create a product with an active **USD 20.00 monthly** recurring price, billed per licensed unit. Set `STRIPE_PREMIUM_PRICE_ID`. The server verifies amount, currency, and interval against Stripe.
2. Create a webhook endpoint at `<your origin>/api/stripe/webhook` that delivers `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, and `customer.subscription.deleted`. Set `STRIPE_WEBHOOK_SECRET` to its signing secret.
3. Optionally create a customer portal configuration with invoice history, payment method updates, and cancellation at period end, and set `STRIPE_PORTAL_CONFIGURATION_ID`.
4. Set `STRIPE_SECRET_KEY`. Start with a test-mode key: test-mode checkout works as soon as the Premium model gate passes.
5. Live keys additionally require `BILLING_LAUNCH_ENABLED=true`. Run `npm run check:billing` first. It performs read-only readiness checks and never creates a charge.

Before you accept real payments, check that your hosting plan permits commercial use and that you can actually deliver the service you are selling.

## 6. Google Maps (recommended)

Google Maps is the experience the interface was designed around, and the fallback map is noticeably plainer. Google mode needs a Google Cloud project with **active billing** and two separately restricted keys. Billing is pay as you go with a monthly no-charge allowance, so a small site may never be charged, but a billing account must be open and linked to the project.

| Variable | Restrictions |
| --- | --- |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Browser key. HTTP referrers: your production origin and `http://localhost:3000/*`. APIs: Maps JavaScript API, Places UI Kit, Places API (New). |
| `GOOGLE_MAPS_API_KEY` | Server key. APIs: Places API (New) and Geocoding API. Never expose it. |
| `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` | Optional raster map ID if you want a Cloud-styled map, for example with denser place icons. |
| `NEXT_PUBLIC_GOOGLE_MAPS_ENABLED` | `true` in `.env.example`, so Google mode turns on once both keys are set. Set `false` to force the OpenStreetMap fallback. Requires a rebuild. |

Read [GOOGLE_MAPS.md](GOOGLE_MAPS.md) before enabling it. Two points matter most:

- **Cost.** Server-side Google requests share a durable cap of 150 per day. Map loads, autocomplete, place search, and place cards run in the visitor's browser and are **not** covered by that cap. A Cloud budget alert is a notification, not a spending limit.
- **Terms.** Google restricts storing and reusing Places content and using its services to build directory-style products. This code keeps only place IDs and a short-lived coordinate cache, but you are responsible for confirming that your use complies with Google's current terms.

## 7. Deploy on Vercel

1. Import your fork as a Vercel project. The framework preset is Next.js and no build settings need changing.
2. Add every variable from `.env.example` that you configured to the Production environment. Generate `COMMUNITY_COOKIE_SECRET` with `openssl rand -hex 32` and keep it stable across deployments, because changing it makes returning browsers count as new visitors.
3. Assign your domain, set `NEXT_PUBLIC_APP_URL` to it, and redeploy.
4. Optionally set `VERCEL_PROJECT_DASHBOARD_URL` to your project's Vercel URL so the private `/platform` page links to its analytics and logs.

Preview deployments use a different hostname. The Google browser key and the Supabase redirect allowlist will reject it unless you add it, which is usually the right outcome for previews.

### Hosting elsewhere

The application is a standard Next.js server, but three behaviors assume Vercel:

- Rate-limit fingerprints read `x-vercel-forwarded-for`, a header Vercel overwrites and callers cannot forge. On another host, change `requestFingerprint` in `lib/server/security.ts` to read a header your proxy sets and that callers cannot spoof.
- The starting map area reads Vercel's `x-vercel-ip-*` geolocation headers. Elsewhere it falls back to a default city.
- The public visitor counter records only on Vercel production (`VERCEL=1` and `VERCEL_ENV=production`). Action analytics record in any production build except Vercel preview and development deployments.

## 8. Before you invite real users

- [ ] `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPPORT_EMAIL`, and `PLATFORM_ADMIN_EMAILS` are your own values.
- [ ] You replaced the privacy policy (`app/privacy/page.tsx`) and terms (`app/terms/page.tsx`). They describe what this code does, but they are not legal advice and name no operator. You are the operator.
- [ ] You renamed and rebranded the product if you do not want to present it as "Openbookly". The name appears throughout the interface, metadata, legal pages, and assistant instructions, so search the code for `Openbookly`; start with `components/brand.tsx`, `public/brand`, `app/layout.tsx`, `lib/seo.ts`, and `lib/public-content.ts`.
- [ ] Each provider has a spending limit or budget that you chose, and you have read [COST_CONTROLS.md](COST_CONTROLS.md).
- [ ] `npm run lint`, `npx next typegen && npm run typecheck`, `npm test`, `npm run test:db`, and `npm run build` pass.
- [ ] `npm run check:connections` reports ready for the providers you use.
- [ ] You have tested sign-in, a business claim, a knowledge upload, a chat answer, and (if enabled) a test-mode subscription against your own accounts. A successful build proves none of these.
- [ ] You have read [SECURITY.md](../SECURITY.md).

## Administration

Accounts listed in `PLATFORM_ADMIN_EMAILS` can open:

- `/platform`: aggregate action counts for the last 7, 30, or 90 days. See [ANALYTICS.md](ANALYTICS.md).
- `/platform/testing`: enable a developer account and grant audited, expiring complimentary Premium to a business that developer has legitimately claimed. No developer account exists until an administrator enables one. Developer membership never grants administrator access.

Ownership claims are self-attested. Handle disputes yourself: there is no automated verification or transfer flow.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Google's dialog "This page can't load Google Maps correctly" with a dimmed "For development purposes only" map | Open the browser console for the exact error. `BillingNotEnabledMapError` means billing is not active on the Cloud project: the project must be linked to a billing account that is open, and a payment method on your Google account is not enough. It also happens when a Google Cloud free trial ends without upgrading to a paid account. `RefererNotAllowedMapError` means the page's origin is not in the browser key's referrer list. `ApiNotActivatedMapError` means a required API is not enabled. |
| You want the map back without paying Google | Set `NEXT_PUBLIC_GOOGLE_MAPS_ENABLED=false` and redeploy. The OpenStreetMap fallback takes over. |
| `503` with `setup_required` | The provider behind that feature is not configured. The message names which one. |
| `403 invalid_origin` on writes | The request origin does not match `NEXT_PUBLIC_APP_URL`. |
| Sign-in page says sign-in is being connected | `SUPABASE_URL` and a publishable key starting with `sb_publishable_` are required. |
| Premium checkout says paid subscriptions are coming soon | A live Stripe key is configured without `BILLING_LAUNCH_ENABLED=true`. |
| Premium checkout says Premium is being connected | `OPENAI_API_KEY` is missing, `OPENAI_PREMIUM_ENABLED` is not `true`, or `OPENAI_PREMIUM_MODEL` is not set to `gpt-6-astra`. |
| Visitor counter never increases | It counts only on Vercel production, never for browsers sending Do Not Track or Global Privacy Control, and never for automated clients. |
