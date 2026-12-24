# Website traffic and action reporting

Openbookly is a responsive website for mobile and desktop. Its map starts near the visitor’s approximate city using Vercel’s request geolocation headers. No external IP lookup or automatic device-location prompt is used. The server reads only the city and latitude/longitude hints, rounds coordinates to two decimal places, and renders the landing page for each request without a shared page cache. Missing, malformed, local, or non-Vercel hints use a clearly labeled New York starting area. Precise device location remains an explicit browser-permission action.

## Private platform report

Open `/platform` and sign in with a verified administrator account. `PLATFORM_ADMIN_EMAILS` is a comma-separated list of complete email addresses. There is no default administrator: an empty or missing value denies everyone. Authorization checks the server-verified Supabase `auth.getUser()` result and confirmed email status. User-editable metadata never grants access. Both the page and `GET /api/analytics/report?days=7|30|90` enforce this check before reading data and are not publicly cached.

The report includes:

- 7-, 30-, or 90-day UTC windows, including the current partial day.
- Map page views, submitted searches, business cards opened, and conversations started.
- Daily map traffic, accessible exact-count tables, and totals for every allowlisted event.
- Activity steps presented as counts, without implying unique visitors, cohorts, or conversion rates.
- Direct links to the project’s Vercel Web Analytics and runtime logs. `VERCEL_PROJECT_DASHBOARD_URL` optionally changes the Vercel project URL; only `https://vercel.com` URLs are accepted.

Vercel Web Analytics remains the source for traffic/referrer/device reporting. Its custom event feature requires Pro or Enterprise, so Openbookly’s action counts use the application's own Supabase project and do not add a paid analytics service. References: [Vercel custom events](https://vercel.com/docs/analytics/custom-events), [request geolocation headers](https://vercel.com/docs/headers/request-headers).

## What is collected

`lib/analytics.ts` contains the complete typed event allowlist. The client sends only `{ "event": "search_submit" }` to the same-origin `POST /api/analytics/events` endpoint. It does not send search text, chat content, knowledge, business IDs, addresses, coordinates, email, account/session identifiers, cookies, or a referrer. Unknown event names and extra properties are rejected. Do Not Track and Global Privacy Control suppress collection on both the client and server.

Only production activity is persisted. Development/test clients do not send action events; the server also ignores local-development and Vercel preview/development activity. Production views by staff or automated clients can still count; these metrics are approximate usage diagnostics, not audited billing data. Ad blockers, dropped requests, privacy settings, and duplicate visits can make Vercel and Openbookly totals differ.

The server accepts at most 256 body bytes, requires JSON and the configured same-origin request, and rate-limits valid events to 120 per minute using the existing salted request fingerprint. Rate-limit records are separate operational records retained for two days; raw IP addresses are not stored in the analytics table. Collection is best-effort, with a three-second client timeout and no client retries. A diagnostics failure does not interrupt browsing or chat.

`public.website_event_daily` contains exactly three columns: UTC `day`, allowlisted `event`, and aggregate `count`. Each accepted event atomically increments its day/event counter. There are no raw event or visitor/session rows. The table has RLS enabled and all access is revoked from `public`, `anon`, and `authenticated`. Only the server’s service role can read it or execute the security-invoker counter/cleanup functions.

## Retention and verification

Migration `20260913064832_website_analytics.sql` creates the aggregate table, RPCs, and a separate daily cleanup job at 03:35 UTC. It retains today plus the preceding 364 calendar days, deleting older rows in batches of at most 10,000. The job also bounds its own cron execution-log retention. Existing cleanup jobs, billing idempotency, spending ledgers, knowledge, and business records are unaffected. Hosted `pg_cron` scheduling must be verified after applying the migration; the local database test runtime skips unsupported scheduling.

Run:

```sh
npm run test:db
npx vitest run tests/backend/website-analytics.test.ts lib/analytics.test.ts components/discover/initial-area.test.ts
```

Tests verify service-only access, RLS, UTC counters, increments, invalid event rejection, retention boundaries and batch bounds, request/body/privacy limits, verified administrator access, pagination beyond the default 1,000-row response cap, and location isolation between visitors. A live administrator login and production traffic check remain deployment checks. No report shows invented sample traffic when the database is empty or unavailable.

## Corresponding business inbox and actions

The owner dashboard has a Conversations section with saved transcript history, follow-up requests, status changes and a separate chronological activity list. These are separate from the anonymous platform aggregate report described above.

`lib/business-interactions.ts` sends only a canonical place ID and one of business_card_open, chat_open, directions_click or business_website_click to POST /api/interactions. No user ID, cookie, contact, query text or referrer is sent. DNT/GPC suppress both client and server activity collection. New rows retain event/place/time for90days, with a global5000/day cap and authenticated owner-only reads. Google UI Kit's private internal controls do not expose every click; only Openbookly-observable actions can be recorded. Counts represent recorded actions, not every possible interaction or unique visitors.

Conversation creation and chat persistence are essential service operations, independent of analytics preferences. They retain a hashed anonymous cookie binding and bounded transcript for90days from creation. Contact form values are never analytics or LLM input. The corresponding current or future claimant can see that place's conversations and any explicitly consented contact. Business inbox endpoints verify confirmed owner identity before using service-role database access. See BACKEND.md for contracts, retention and replay behavior.

## Public community milestone

The public map includes website presence and a 10,000-visitor community goal. These are **unique browser estimates**, not page views, identified people, or physical foot traffic. Counting starts at this feature's database migration; existing analytics are not backfilled. The site-wide provider sends no page paths, queries, account identity or contact details. The counter is visible above both supported map variants.

`GET /api/community` returns only `uniqueVisitors`, `hereNow`, `goal`, `startedAt` and `asOf`, with short shared caching. The client never adds one optimistically. A failed read shows unavailable or retains visibly stale previous totals. A browser may read public totals while opting out of collection.

`POST /api/community` accepts only an empty JSON object from the configured origin. A separate, signed HttpOnly/Secure cookie first establishes an identity without incrementing the total. Confirmation after a minimum ten-second cookie age can enroll that browser. Web Locks serialize first-time requests across tabs. The database's unique hash and atomic enrollment make retries and repeat tabs idempotent. Cookie-blocked browsers stop retrying after a bounded number of pending responses; browsers without Web Locks use read-only totals. Counts can undercount privacy-conscious/unsupported clients and overcount separate browsers, devices, profiles or cleared cookies. Known automation is excluded; anonymous counting cannot prove distinct humans or detect every bot.

Visible, recently active pages heartbeat at most once per minute. Hiding or suspending a page restarts qualification; five minutes without activity stops presence updates. `hereNow` counts distinct browser hashes seen within five minutes, calculated at query time rather than relying on cleanup. Shared response caching and heartbeat cadence make it a near-live estimate. DNT/GPC, known automated clients and deployments outside Vercel production cause no community cookie, limit write or enrollment.

The dedicated `COMMUNITY_COOKIE_SECRET` must remain stable across deployments. It signs random cookie IDs and derives one-way stored hashes; never expose it publicly or recycle the chat/auth cookie. The cookie rolls for a year. Permanent dedupe rows remain for the lifetime of this milestone, while separate presence rows are cleaned hourly in bounded batches after ten minutes. Network abuse limits use a keyed exact IPv4 or IPv6 /64 hash; raw addresses are not stored. Issuance and enrollment are separately bounded, with a 2,000/day enrollment ceiling and per-network bounds. These are conservative abuse safeguards, not a guarantee against determined automation.

Only server service-role access can read or mutate community tables and RPCs; RLS and explicit grants deny anonymous and authenticated direct access. The public endpoint reveals no hashes or individual timestamps. The invitation copies only the site's home URL (from `NEXT_PUBLIC_APP_URL`) after an explicit click and confirms success only once clipboard writing succeeds.

Verification must **never inflate the public goal**. Use local isolated fixtures and rollback database transactions for positive enrollment tests. Production smoke tests may read aggregates and submit excluded DNT/bot requests, verifying unchanged totals. Do not insert seeds or exercise a genuine accepted visitor POST against production for QA. No paid analytics plan is needed.

First-visit timing: the browser first waits for ten uninterrupted visible seconds, then confirms the issued cookie after another minimum ten seconds. Returning qualified browsers need only the visible dwell. Public refreshes run about once a minute and may use a briefly cached server snapshot. These conservative thresholds deliberately exclude short bounces and avoid treating page requests as verified visitors.
