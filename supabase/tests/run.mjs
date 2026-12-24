// Usage: node supabase/tests/run.mjs [absolute/path/to/pglite/dist/index.js]
// Optional isolated runtime: npm install --prefix /tmp/openbookly-database-qa
//   --no-save --ignore-scripts @electric-sql/pglite@0.3.14
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
const runtime = process.argv[2] ? pathToFileURL(process.argv[2]).href : "@electric-sql/pglite";
const { PGlite } = await import(runtime);
const database = new PGlite();
try {
  await database.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  // Match the live Supabase defaults for every client role too. Migrations must
  // revoke inherited exposure, and narrow grants must remove unwanted rights.
  await database.exec("alter default privileges in schema public grant all on tables to anon,authenticated,service_role;");
  await database.exec("alter default privileges in schema public grant all on functions to anon,authenticated,service_role;");
  await database.exec("alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;");
  const directory = new URL("../migrations/", import.meta.url);
  const migrations = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  for (const migration of migrations) await database.exec(await readFile(new URL(migration, directory), "utf8"));
  await database.exec(await readFile(new URL("security.sql", import.meta.url), "utf8"));
  await database.exec(await readFile(new URL("billing-reconciliation.sql", import.meta.url), "utf8"));
  console.log("PASS: fenced subscription reconciliation, owner/customer/mapping isolation, internal audit/replay, preserved Stripe event watermark and replacement after cancellation.");
  await database.exec(await readFile(new URL("retention.sql", import.meta.url), "utf8"));
  await database.exec(await readFile(new URL("website-analytics.sql", import.meta.url), "utf8"));
  await database.exec(await readFile(new URL("google-owner-profiles.sql", import.meta.url), "utf8"));
  await database.exec(await readFile(new URL("developer-premium.sql", import.meta.url), "utf8"));
  await database.exec(await readFile(new URL("developer-premium-automatic.sql", import.meta.url), "utf8"));
  await database.exec(await readFile(new URL("conversations.sql", import.meta.url), "utf8"));
  await database.exec(await readFile(new URL("follow-up-details.sql", import.meta.url), "utf8"));
  await database.exec(await readFile(new URL("community.sql", import.meta.url), "utf8"));
  console.log("PASS: separate community identities, lifetime dedupe, monotonic totals, network/global enrollment bounds, five-minute active window and ephemeral-only cleanup.");
  console.log("PASS: private saved conversations, capability and tenant isolation, durable turn idempotency, bounded growth, explicit follow-up consent, status ownership and fixed 90-day cascading retention.");
  console.log("PASS: bounded multiline follow-up details, private RPC access, visitor isolation, legacy update preservation, explicit clearing, retry idempotency and cascading expiry.");
  console.log(`PASS: ${migrations.length} migration(s); RLS and RPC grants, owner authorization, tenant retrieval isolation, deletion cascade, rate windows, AI spending, analytics idempotency, Stripe replay and ownership.`);
  console.log(`Test source: ${fileURLToPath(new URL("security.sql", import.meta.url))}`);
  console.log("PASS: bounded metadata retention, cutoff boundaries, pending reservations, budgets and billing records preserved. pg_cron scheduling requires hosted verification.");
  console.log("PASS: aggregate-only website counts, UTC day, atomic increments, event allowlist, service-only permissions, and bounded 365-day retention.");
  console.log("PASS: independently supplied Google business profiles, no permanent Google snapshots, nullable owner coordinates, service-only location cache, 28-day TTL and bounded expiry cleanup.");
  console.log("PASS: private developer allowlist, audited per-business complimentary grants, immediate disable, expiry/ownership boundaries, and preserved Stripe billing state.");
  console.log("PASS: automatic 30-day Premium for current and future developer claims, owner isolation, longer grants preserved, no renewal on reads/edits, and atomic claim/enable rollback on audit failure.");
} finally {
  await database.close();
}
