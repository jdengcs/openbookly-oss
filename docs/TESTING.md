# Testing

The test suites run without any provider account. They use mocks for OpenAI, Stripe, Supabase, and Google, and an in-process PostgreSQL for the database. They never send email, call a paid API, or charge a card.

## Commands

```sh
npm run lint          # ESLint
npm run typecheck     # TypeScript, no emit (run `npx next typegen` first on a fresh clone)
npm test              # Vitest unit and route tests
npm run test:db       # every migration plus the SQL security suites on PGlite
npm run build         # production build, which must succeed with no provider secrets
```

Release hygiene:

```sh
npm run check:dependencies   # npm audit plus registry signature verification
npm run check:secrets        # Gitleaks over the full Git history and the working tree
npm run check:seo -- http://127.0.0.1:3100   # read-only crawl checks against a running production build
```

`check:secrets` needs [Gitleaks](https://github.com/gitleaks/gitleaks) 8.30.1 on your `PATH`, or its location in `GITLEAKS_BIN`. The CI workflow in `.github/workflows/verify.yml` installs a checksum-pinned copy and runs everything above on every push and pull request, including a production start with no credentials.

## What the suites cover

**Unit and route tests** (`tests/**`, plus `*.test.ts(x)` beside the code they test) cover strict input schemas, streamed body limits, same-origin checks, public field projection, verified identity, owner filters, AI moderation and budget failure, model routing and tool absence for claimed businesses, saved-turn idempotency, follow-up consent, Stripe signature verification and reconciliation, the Premium purchase gate, analytics privacy, the visitor counter, SEO metadata, and the map and search clients.

**Database tests** (`supabase/tests/*.sql`, run by `supabase/tests/run.mjs`) apply every migration to a fresh database that reproduces hosted Supabase default privileges, then execute real SQL as the `anon`, `authenticated`, and `service_role` roles. They assert row-level security and grants across the whole catalog, RPC access, owner authorization, tenant isolation in retrieval, deletion cascades, rate windows, spend reservations and refunds, retention cutoffs, webhook leases and stale-worker fencing, and entitlement rules. All synthetic data is rolled back.

## What they do not prove

Mocked and in-process tests cannot show that your accounts are configured correctly. After deploying, verify these yourself against real services:

- Sign-in, email confirmation, and password recovery, including actual delivery to an inbox.
- A business claim, a knowledge upload, and a generated answer.
- Stripe test-mode checkout, a signed webhook delivery, and portal cancellation.
- The Google basemap, search, and place card, including key referrer restrictions.
- The scheduled `pg_cron` cleanup jobs in your hosted database. The local runtime skips scheduling only.

`npm run check:connections` gives a read-only readiness report for the providers you configured; see [CONNECTION_CHECKS.md](CONNECTION_CHECKS.md). A successful build or a ready report is never evidence that chat, sign-up, or payment works end to end.

## Rules for testing against a live deployment

- Never enroll synthetic visitors in the public counter. Send `DNT: 1`, and keep positive enrollment tests in local fixtures or rolled-back SQL transactions.
- Never claim someone else's real business, send unsolicited email, or charge a real customer to test.
- Remove disposable records when you are done, and keep credentials and customer content out of logs, screenshots, and documentation.
