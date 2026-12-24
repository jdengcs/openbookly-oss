# Security

## Reporting a vulnerability

Please report security problems privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue or pull request that describes an exploitable problem.

This project is not actively maintained, so a response or a fix is not guaranteed. A private report still lets the problem be assessed and disclosed responsibly for the benefit of people running their own instances.

If you operate a deployment, you are responsible for its security: keeping dependencies patched, protecting your credentials, and reviewing changes before you deploy them. This file records the engineering requirements the code was written to meet. It is not a guarantee that no vulnerabilities exist.

## Access and data boundaries

- Keep the Supabase service key in server-only modules. Authenticate with a verified `auth.getUser()` result; never grant authority from user-editable metadata or a client-supplied owner, plan, or role.
- Check the current verified owner before every business, knowledge, inbox, or billing operation. Visitor conversation access requires its HttpOnly capability cookie. UUIDs alone do not authorize access.
- Keep public discovery available without sign-in and return explicitly selected public fields. Knowledge is intended for customer answers; never upload credentials or confidential material to that corpus.
- Require configured-origin checks on browser mutations, bounded streamed bodies, strict schemas, and durable limits before provider calls. A Content-Length check or a size check after `request.text()` is insufficient.
- Verify Stripe signatures against the unchanged raw body before database work. Premium requires current owner, customer, subscription, price, and quantity checks, or an audited, expiring developer grant. A return URL never proves payment.
- Keep follow-up contact consent separate from sign-in. Contact form fields do not enter AI prompts or analytics. Enforce retention on reads as well as cleanup jobs.
- Operator identity comes from configuration. The site URL, support address, and administrator list are environment variables; there is no default administrator. Do not reintroduce a hardcoded account, domain, or inbox.

## Supabase migrations

- Every public application table must have RLS and deny direct `PUBLIC`, `anon`, and `authenticated` access. No-policy RLS is intentional; do not add public policies to silence informational advisors.
- Inspect table and column grants, TRUNCATE, sequences, views, every RPC overload, inherited PUBLIC execution, schema CREATE rights, and default privileges. RLS alone does not cover these boundaries.
- Application views and functions use invoker security; functions use an empty `search_path` and qualified object names. Preserve append-only entitlement audit permissions.
- Test the entire resulting catalog, not a hardcoded list of original objects. Disposable tests must reproduce hosted defaults before applying migrations. Verify that deliberately unsafe future objects fail the security suite.
- Keep safe default privileges for future migration-created objects. Schema-level REVOKE cannot remove PostgreSQL's role-global PUBLIC function EXECUTE default; verify the effective privileges of a newly created function.

## AI and other providers

- Pin the OpenAI endpoint and supported models. New model, context, tool, or pricing changes require a fresh reservation calculation and settlement tests against current official pricing.
- Reserve conservatively before generation, including cache-write surcharges, long-context whole-request multipliers, all model passes, bounded output, and hosted tool charges. Keep reservations for uncertain requests; do not increase monthly caps to repair accounting.
- A single moderation input must return exactly one explicit boolean classification. Empty, missing, or malformed results are provider failures, never approval. Test both input and output failures.
- Treat owner documents, web pages, model output, and conversation history as untrusted. Claimed-business answers have no tools; unclaimed lookup has at most one read-only hosted search. Never give the model SQL, email, payment, or booking authority.
- Render model and customer text through React escaping and validate HTTP(S) links without embedded credentials. Never execute or render generated HTML.
- Chat generations use OpenAI `store:true`, which the privacy page discloses. Change the setting and the disclosure together. Connection probes remain unstored. Never log raw prompts, customer records, credentials, provider error bodies, or authentication cookies in application diagnostics or documentation.
- Hidden email UI does not disable Supabase email routes. Maintain shared signup, recovery, and resend quotas. SMTP authentication proves connection access, not inbox delivery.
- Google browser requests are outside the application's server-call counter, and budget alerts are not hard caps. Keep keys restricted, keep the explicit live-billing launch switch, and do not raise provider budgets as a side effect of another change.

## Release checks

Run `npm run check:dependencies`, `npm run check:secrets`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db`, and `npm run build`. The secret check requires Gitleaks 8.30.1 or `GITLEAKS_BIN`; never silently skip it. Scan both the full reachable history and current non-ignored files, with output fully redacted. Registry signatures and zero known advisories do not prove packages are harmless.

Keep the lockfile, full action commit pins, read-only CI permissions, disabled persisted checkout credentials, and builds without provider secrets. Scan final browser assets for private credential values without printing those values. Never commit `.env` files, credentials, customer data, or raw business knowledge.

Send `DNT: 1` from any browser used for production QA and confirm that excluded community POSTs return 204 without setting a cookie. Test malicious input and payment or AI failures in disposable fixtures. Do not send unsolicited email, fabricate claims, enroll synthetic public visitors, or charge real customers while testing.
