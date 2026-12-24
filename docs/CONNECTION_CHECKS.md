# Connection readiness checks

Use Node 22 and the existing installed dependencies. The checker does not change provider resources, write database rows, create users, create checkout sessions, or charge a customer.

## Read-only check

```sh
npm run check:connections
```

The npm shortcut uses Node’s native `--env-file-if-exists=.env.local` option. The ignored file is optional; missing credentials appear as `PENDING`. Exported shell variables take precedence over the file. To require an explicit environment file:

```sh
node --env-file=.env.local scripts/check-connections.mjs
```

Keep secrets in ignored environment files or the process environment. Do not paste them into command arguments. Output contains fixed diagnostic messages, never raw provider responses, credentials, database rows, or exception stacks.

| Check | What it verifies |
| --- | --- |
| Supabase | The configured server credentials can select at most one business ID. No data is displayed and nothing is written. |
| Supabase Auth | The project accepts its publishable key at `/auth/v1/settings`; email sign-in/public signup and email confirmation are enabled. This does not send email or establish a session. |
| Supabase Google sign-in | The Supabase Google provider and `SUPABASE_GOOGLE_ENABLED=true` are enabled. A completed browser OAuth round trip remains a separate check. |
| Stripe price | The configured price is active, licensed, per-unit, USD 2,000 cents, billed every month, and in the key’s live/test mode. |
| Stripe webhook | The expected URL, enabled state, live/test mode, and checkout/subscription event types match; a signing secret is present. |
| Stripe portal | The configured customer portal is active and enables invoices, payment updates, and subscription cancellation. |
| OpenAI | Metadata retrieval succeeds for `gpt-5.6-luna` and `gpt-6-astra`. This does not prove generation, reasoning support, or sufficient billing quota. |

All network requests have a 30-second timeout and the checker does not retry them. Credential-bearing redirects are rejected. The checker uses official Stripe and OpenAI endpoints; Supabase uses the explicitly configured project URL. Do not run this against an untrusted environment file.

The webhook URL defaults to `/api/stripe/webhook` on an HTTPS `NEXT_PUBLIC_APP_URL`. When the application origin is localhost, set `STRIPE_WEBHOOK_URL` to the deployed endpoint. Optional checker-only settings:

- `STRIPE_WEBHOOK_URL`: a different complete HTTPS webhook URL.
- `STRIPE_WEBHOOK_ENDPOINT_ID`: the exact `we_…` endpoint to inspect. Otherwise, the checker finds the matching URL among the first 100 endpoints and rejects ambiguous matches.

The portal configuration is optional in the application; without `STRIPE_PORTAL_CONFIGURATION_ID`, this checker reports `PENDING` because it has not verified the account’s default portal.

Exit codes: `0` means every requested probe passed; `1` means at least one invalid configuration or unavailable provider; `2` means setup is pending and no probe failed. A ready provider check is not a release approval.

## Explicit AI exercise

This flag makes two tiny **billable OpenAI Responses requests**, plus one harmless moderation request. API charges are separate from any ChatGPT subscription. Run it only when that is intended:

```sh
npm run check:connections -- --exercise-ai
# Or with an explicit file:
node --env-file=.env.local scripts/check-connections.mjs --exercise-ai
```

Both models are asked to reply with exactly `OK`. Luna uses reasoning `none` and at most 64 output tokens. Astra uses reasoning `low` and at most 512 output tokens, allowing room for reasoning. Both set `store: false`, use a 30-second timeout, and disable SDK retries. The checker requires a completed response and the expected short answer; response text is not printed. The moderation check uses `omni-moderation-latest` with a harmless phrase. An inaccessible model is not exercised.

The checker never changes `OPENAI_PREMIUM_ENABLED` or `BILLING_LAUNCH_ENABLED`. Premium model readiness and the decision to launch paid sales are separate. Confirm that your hosting plan permits commercial use before enabling live checkout.

## Acceptance beyond this checker

This script does not exercise Google Maps, its browser referrer restrictions, or Cloud quotas. Google mode also requires `NEXT_PUBLIC_GOOGLE_MAPS_ENABLED=true`, the restricted public Maps JavaScript/UI Kit key, and the private Places/Geocoding key. Browser map and card calls bypass the server's durable 150/day request counter, and a billing alert is not a hard limit. See `GOOGLE_MAPS.md` before enabling production.

A ready report is not proof that the product works end to end. Verify these against your own accounts before relying on them:

- A real sign-in, sign-out, and password recovery, including delivery of the confirmation and recovery emails to an inbox.
- A Google OAuth round trip, if you enabled it.
- A business claim, a knowledge upload and deletion, and rejection of another account's attempt to manage that business.
- A real generated answer for a claimed business and for an unclaimed one.
- Stripe **test-mode** checkout, a signed webhook delivery, an active Premium entitlement, portal cancellation, and replay handling.
- The Google basemap, place search, official place card, and Ask popup on desktop and mobile.

Repeat the checks that matter after each deployment. Remove disposable test records afterwards, and never claim someone else's real business to test.
