# Openbookly

A business map where anyone can ask an AI assistant about a place, and business owners can supply the knowledge that grounds those answers.

> **Project status: not actively maintained.** This repository is published as-is so that anyone can run, study, or fork their own instance. Issues and pull requests may not receive a response. Nothing here is a hosted service, and you operate your own deployment at your own cost and responsibility.

## What it does

- **Public map and search.** Visitors explore a map and search businesses, cities, postal codes, and addresses without an account. Google Maps is the primary provider; an OpenStreetMap, Photon, and Leaflet fallback works with no provider account at all.
- **Ask about a place.** Selecting a business opens its card with an "Ask" section, which opens a compact conversation tied to that business. There is no global chatbot launcher.
- **Owner knowledge.** A business owner signs in, confirms their email, declares that they represent the business, then pastes text or uploads `.txt` / `.md` files. Answers for a claimed business are grounded in that knowledge. Claims are self-attested, not independently verified.
- **Owner inbox.** Owners review saved conversations for their place, see follow-up requests that visitors explicitly consented to share, and track a simple activity feed.
- **Free and Premium plans.** Free uses an inexpensive model. Premium is a $20/month Stripe subscription per business with a stronger model and a gold map marker. Entitlement follows verified Stripe state, never a redirect URL.
- **Operator tools.** A private `/platform` page shows aggregate, privacy-preserving action counts, and an administrator can grant audited, expiring complimentary Premium for testing.

## How it is built

| Area | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19, TypeScript |
| Hosting | Built for Vercel on Node.js 22; it relies on Vercel request headers for approximate location and rate-limit fingerprints |
| Data and auth | Supabase Postgres and Supabase Auth. Database access is server-only: every table has row-level security and direct `anon` / `authenticated` access is revoked |
| AI | OpenAI Responses API with explicit moderation, durable budget reservations, and no model tools for claimed businesses |
| Payments | Stripe Checkout, customer portal, and signed webhooks |
| Maps | Google Maps JavaScript and Places UI Kit, or OpenStreetMap tiles with Photon search |
| Tests | Vitest unit tests, plus SQL security suites that run every migration on an in-process PostgreSQL (PGlite) |

Start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the code map and the boundaries that must not be weakened.

## Run it locally

Use Node.js 22.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. With an empty `.env.local` the public map already works through the OpenStreetMap fallback. Add your two Google Maps keys to get the full Google map, search, and place cards. Sign-in, business claims, knowledge, AI answers, and billing each stay unavailable with an explicit setup message until you configure the provider behind them. Nothing is faked.

## Run your own instance

[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) walks through each provider, every environment variable, the database migrations, and a checklist to complete before you invite real users. Read it before deploying. In particular:

- Set `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_SUPPORT_EMAIL` to your own domain and inbox.
- For the best experience, configure Google Maps with your own keys. It is the map the interface was designed around; the OpenStreetMap fallback is a plainer no-account mode. See [docs/GOOGLE_MAPS.md](docs/GOOGLE_MAPS.md).
- Nobody is a platform administrator until you set `PLATFORM_ADMIN_EMAILS`.
- The privacy policy and terms in `app/privacy` and `app/terms` describe how this code behaves. They are starting points, not legal advice. Replace them with your own before going live.
- Provider usage costs money. See [docs/COST_CONTROLS.md](docs/COST_CONTROLS.md) for what the application limits and what it cannot limit.

## Checks

```sh
npm run lint
npx next typegen      # once on a fresh clone: generates route and environment types
npm run typecheck
npm test
npm run test:db
npm run build
```

`npm run check:dependencies` audits packages and registry signatures, and `npm run check:secrets` scans the Git history and working tree with [Gitleaks](https://github.com/gitleaks/gitleaks). Provider tests use mocks and never charge Stripe or OpenAI. See [docs/TESTING.md](docs/TESTING.md).

## Documentation

| Document | Covers |
| --- | --- |
| [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) | Provider setup, configuration, deployment, go-live checklist, troubleshooting |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Code map and critical boundaries |
| [docs/BACKEND.md](docs/BACKEND.md) | API contracts, storage, authorization, limits, billing |
| [docs/GOOGLE_MAPS.md](docs/GOOGLE_MAPS.md) | Google integration and provider data boundaries |
| [docs/ANALYTICS.md](docs/ANALYTICS.md) | What is counted, what is never collected, retention |
| [docs/COST_CONTROLS.md](docs/COST_CONTROLS.md) | Spending safeguards and their limits |
| [docs/CONNECTION_CHECKS.md](docs/CONNECTION_CHECKS.md) | Read-only provider readiness checks |
| [docs/SEO.md](docs/SEO.md) | Public pages, metadata, crawler policy |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Product and architecture decisions and why they were made |
| [docs/TESTING.md](docs/TESTING.md) | Test suites and what they do and do not prove |
| [SECURITY.md](SECURITY.md) | Reporting a vulnerability and the engineering rules behind the design |

## License

[MIT](LICENSE). The project began from Stack Auth's MIT-licensed Next.js Multi-tenant Starter Template, whose copyright notice is retained in the license file. Map data, place content, and AI output come from third-party providers under their own terms, which you are responsible for following in your deployment.
