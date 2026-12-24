<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Openbookly conventions

- Public discovery must work without sign-in. Chat opens from a selected business card in a compact popup; there is no global corner chatbot launcher.
- Business claims require a confirmed email and an ownership declaration. Do not call these independently verified.
- Preserve server-only Supabase access, deny direct public table access, and check owner identity on every mutation.
- Never fabricate map results, analytics, AI answers, or payment success. Premium entitlement follows verified Stripe state or an audited, expiring developer override for the actual business owner.
- Operator identity comes from configuration (`lib/site.ts`, `PLATFORM_ADMIN_EMAILS`). Never hardcode a domain, support address, account, or provider resource ID.
- Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db`, and `npm run build` before delivery. Browser-test real map, claim, knowledge, and billing states as connected accounts permit.
- Secrets stay in ignored local environment files and the hosting provider's settings. Never put credentials, customer data, or raw business knowledge in source, tests, or Markdown.

## Where to start

Read `docs/ARCHITECTURE.md` for the code map and the boundaries that must be preserved, then `docs/BACKEND.md` for contracts and limits and `docs/DECISIONS.md` for the reasoning. `docs/SELF_HOSTING.md` covers provider setup. Read `SECURITY.md` before changing authentication, data access, provider integrations, dependencies, or deployment controls.

## Debugging discipline

For a nontrivial bug, or after one failed fix: observe and reproduce first, write down competing hypotheses, run one small experiment that could falsify the leading one, and only then implement a fix with a regression test. Do not repeat a rejected approach without new evidence. Keep verified evidence separate from guesses.

## Public community counter

Before any browser QA against a live deployment, send `DNT: 1`. Headless or automated browsing alone does not guarantee exclusion. Check that `/api/community` POSTs return 204 without `Set-Cookie`. Never enroll synthetic visitors or delete legitimate identities to make tests pass. Positive enrollment tests belong in isolated local fixtures or rolled-back SQL transactions. Keep `COMMUNITY_COOKIE_SECRET` stable across deployments. See `docs/ANALYTICS.md` for counting semantics.
