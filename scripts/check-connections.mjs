#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import OpenAI from 'openai';

const TIMEOUT = 30_000;
const MODELS = [
  { label: 'OpenAI free model', id: 'gpt-5.6-luna', setting: 'OPENAI_FREE_MODEL', effort: 'none', output: 64 },
  { label: 'OpenAI premium model', id: 'gpt-6-astra', setting: 'OPENAI_PREMIUM_MODEL', effort: 'low', output: 512 },
];
const WEBHOOK_EVENTS = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'];
const result = (status, message) => ({ status, message });
const ready = message => result('ready', message);
const pending = message => result('pending', message);
const invalid = message => result('invalid', message);

// Provider messages and exception stacks can contain request URLs or credentials.
// Only static, actionable classifications are allowed into the report.
export function failureStatus(error) {
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  if (status === 401 || status === 403) return invalid('Credentials were rejected or lack access. Refresh the key and confirm its project and permissions.');
  if (status === 404) return invalid('The configured resource was not found. Confirm its ID, project, and live/test mode.');
  if (status === 429) return result('unavailable', 'Quota or rate limit reached. Check provider billing and limits, then retry later.');
  if (status >= 500) return result('unavailable', 'The provider returned a server error. Retry later.');
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || error?.name === 'APIConnectionTimeoutError') return result('unavailable', 'The provider did not finish within 30 seconds. Check connectivity and retry later.');
  if (status >= 400) return invalid('The provider rejected the request. Check the configured resource and supported API settings.');
  return result('unavailable', 'The connection could not be verified. Check connectivity, the configured URL, and provider availability.');
}

function required(env, names) {
  const missing = names.filter(name => !env[name]?.trim());
  return missing.length ? pending(`Set ${missing.join(', ')}.`) : null;
}

function secureUrl(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return null;
    return url;
  } catch { return null; }
}

export function validPremiumPrice(price) {
  return price?.object === 'price' && price.active === true && price.currency === 'usd' && price.unit_amount === 2000 &&
    price.type === 'recurring' && price.recurring?.interval === 'month' && price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed' && price.billing_scheme === 'per_unit' && !price.transform_quantity;
}

export function validWebhook(endpoint, expectedUrl, livemode) {
  return endpoint?.object === 'webhook_endpoint' && endpoint.status === 'enabled' && endpoint.url === expectedUrl &&
    (livemode === undefined || endpoint.livemode === livemode) && Array.isArray(endpoint.enabled_events) &&
    (endpoint.enabled_events.includes('*') || WEBHOOK_EVENTS.every(event => endpoint.enabled_events.includes(event)));
}

/** All probes are read-only unless exerciseAi is explicitly true. No secrets,
 * customer data, provider response bodies, or arbitrary error text are returned.
 * @param {{env?: Record<string, string | undefined>, exerciseAi?: boolean, fetchImpl?: typeof fetch}} options
 */
export async function checkConnections({ env = process.env, exerciseAi = false, fetchImpl = globalThis.fetch } = {}) {
  const checks = [];
  const run = async (label, probe) => {
    let outcome;
    try { outcome = await probe(); } catch (error) { outcome = failureStatus(error); }
    checks.push({ label, ...outcome });
    return outcome;
  };
  const safeFetch = (url, init = {}) => fetchImpl(url, { ...init, redirect: 'error', signal: init.signal || AbortSignal.timeout(TIMEOUT) });
  const getJson = async (url, headers) => {
    const response = await safeFetch(url, { method: 'GET', headers, cache: 'no-store' });
    if (!response.ok) throw { status: response.status };
    const body = await response.json();
    return body;
  };

  await run('Supabase storage', async () => {
    const missing = required(env, ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
    if (missing) return missing;
    const url = secureUrl(env.SUPABASE_URL);
    if (!url) return invalid('SUPABASE_URL must be a complete HTTPS project URL without embedded credentials.');
    const db = createClient(url.href, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: safeFetch },
    });
    const { error, status } = await db.from('businesses').select('id').limit(1).retry(false);
    if (error) {
      if (['42P01', 'PGRST205'].includes(error.code)) return pending('Apply the Openbookly migrations; the businesses table is unavailable.');
      if (error.code === '42501') return invalid('The database key cannot read the server tables. Use this project’s service-role key.');
      throw { status };
    }
    return ready('Service credentials can read the businesses table; no row data was printed.');
  });

  const authUrl = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
  const authKey = env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  let authSettings;
  const authCheck = await run('Supabase Auth', async () => {
    if (!authUrl || !authKey) return pending('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (NEXT_PUBLIC_ equivalents are supported).');
    const url = secureUrl(authUrl);
    if (!url || url.pathname !== '/') return invalid('Configure the complete HTTPS Supabase project URL.');
    if (!authKey.startsWith('sb_publishable_')) return invalid('Use the project’s publishable key for sign-in; never use its privileged database key.');
    authSettings = await getJson(new URL('/auth/v1/settings', url).href, { apikey: authKey });
    if (authSettings?.external?.email !== true || authSettings?.disable_signup === true) return invalid('Enable Supabase email sign-in and public sign-up for this project.');
    if (authSettings?.mailer_autoconfirm !== false) return invalid('Enable confirmation emails before businesses can claim profiles.');
    return ready('Auth settings accepted the publishable key; email sign-in and email confirmation are enabled. Email delivery and completed sign-in still need verification.');
  });
  await run('Supabase Google sign-in', async () => {
    if (authCheck.status !== 'ready') return pending('Connect Supabase Auth before verifying Google sign-in.');
    if (authSettings?.external?.google !== true) return pending('Configure the Google OAuth client in Supabase Auth.');
    if (env.SUPABASE_GOOGLE_ENABLED !== 'true') return pending('Google is enabled in Supabase; verify its callback and set SUPABASE_GOOGLE_ENABLED=true.');
    return ready('Google provider and the application flag are enabled. A browser OAuth round-trip is still required.');
  });

  const stripeMissing = required(env, ['STRIPE_SECRET_KEY']);
  const stripeGet = path => getJson(`https://api.stripe.com/v1/${path}`, { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` });
  const livemode = /^(?:sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || '') ? true : /^(?:sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || '') ? false : undefined;
  await run('Stripe premium price', async () => {
    if (stripeMissing) return stripeMissing;
    const missing = required(env, ['STRIPE_PREMIUM_PRICE_ID']);
    if (missing) return missing;
    if (!/^price_[A-Za-z0-9]+$/.test(env.STRIPE_PREMIUM_PRICE_ID)) return invalid('STRIPE_PREMIUM_PRICE_ID must identify a Stripe price.');
    const price = await stripeGet(`prices/${env.STRIPE_PREMIUM_PRICE_ID}`);
    if (!validPremiumPrice(price) || (livemode !== undefined && price.livemode !== livemode)) return invalid('Configure an active, licensed, per-unit USD $20 price billed once per month in the matching key mode.');
    return ready(`Active USD $20/month price verified (${price.livemode ? 'live' : 'test'} mode). No checkout or payment was created.`);
  });

  await run('Stripe webhook endpoint', async () => {
    if (stripeMissing) return stripeMissing;
    // Without an explicit URL, the endpoint is expected on the deployment's own HTTPS origin.
    const appUrl = secureUrl(env.NEXT_PUBLIC_APP_URL || '');
    const defaultUrl = appUrl?.protocol === 'https:' ? `${appUrl.origin}/api/stripe/webhook` : '';
    if (!env.STRIPE_WEBHOOK_URL && !defaultUrl) return pending('Set STRIPE_WEBHOOK_URL, or an HTTPS NEXT_PUBLIC_APP_URL, to identify the webhook endpoint.');
    const expectedUrl = secureUrl(env.STRIPE_WEBHOOK_URL || defaultUrl)?.href;
    if (!expectedUrl) return invalid('STRIPE_WEBHOOK_URL must be a complete HTTPS endpoint without credentials or query parameters.');
    let endpoint;
    if (env.STRIPE_WEBHOOK_ENDPOINT_ID) {
      if (!/^we_[A-Za-z0-9]+$/.test(env.STRIPE_WEBHOOK_ENDPOINT_ID)) return invalid('STRIPE_WEBHOOK_ENDPOINT_ID must identify a Stripe webhook endpoint.');
      endpoint = await stripeGet(`webhook_endpoints/${env.STRIPE_WEBHOOK_ENDPOINT_ID}`);
    } else {
      const endpoints = await stripeGet('webhook_endpoints?limit=100');
      const matches = endpoints?.data?.filter(item => item.url === expectedUrl && (livemode === undefined || item.livemode === livemode)) || [];
      if (matches.length > 1) return invalid('Multiple matching webhooks exist. Set STRIPE_WEBHOOK_ENDPOINT_ID to the intended endpoint.');
      endpoint = matches[0];
      if (!endpoint) return pending(endpoints?.has_more ? 'Set STRIPE_WEBHOOK_ENDPOINT_ID; the endpoint was not found in the first 100 entries.' : 'Create the Openbookly webhook at the expected URL with checkout and subscription events.');
    }
    if (!validWebhook(endpoint, expectedUrl, livemode)) return invalid('Enable the expected webhook URL and all checkout/subscription events in the matching live/test mode.');
    if (!env.STRIPE_WEBHOOK_SECRET?.trim()) return pending('The endpoint exists; set STRIPE_WEBHOOK_SECRET from that exact endpoint.');
    return ready('Endpoint URL, mode, status, and events match; a signing secret is set. Its correctness requires a real signed event.');
  });

  await run('Stripe customer portal', async () => {
    if (stripeMissing) return stripeMissing;
    const missing = required(env, ['STRIPE_PORTAL_CONFIGURATION_ID']);
    if (missing) return pending('Set STRIPE_PORTAL_CONFIGURATION_ID, or separately verify the account’s default customer portal.');
    if (!/^bpc_[A-Za-z0-9]+$/.test(env.STRIPE_PORTAL_CONFIGURATION_ID)) return invalid('STRIPE_PORTAL_CONFIGURATION_ID must identify a portal configuration.');
    const portal = await stripeGet(`billing_portal/configurations/${env.STRIPE_PORTAL_CONFIGURATION_ID}`);
    if (!portal?.active || (livemode !== undefined && portal.livemode !== livemode) || !portal.features?.invoice_history?.enabled || !portal.features?.payment_method_update?.enabled || !portal.features?.subscription_cancel?.enabled) return invalid('Enable this portal in the matching key mode with invoices, payment updates, and subscription cancellation.');
    return ready('Configured portal is active with invoice history, payment updates, and cancellation.');
  });

  const modelResults = [];
  for (const model of MODELS) {
    modelResults.push(await run(model.label, async () => {
      const missing = required(env, ['OPENAI_API_KEY']);
      if (missing) return missing;
      if (env[model.setting] && env[model.setting] !== model.id) return invalid(`Set ${model.setting} to ${model.id}; the application’s spending controls expect that model.`);
      const metadata = await getJson(`https://api.openai.com/v1/models/${model.id}`, { Authorization: `Bearer ${env.OPENAI_API_KEY}` });
      if (metadata?.object !== 'model' || typeof metadata.id !== 'string') return invalid('The model metadata response was not valid. Confirm access in the Openbookly OpenAI project.');
      return ready(`${model.id} metadata is accessible. Generation, reasoning, and billing are not proven by this read.`);
    }));
  }

  if (exerciseAi) {
    const client = env.OPENAI_API_KEY ? new OpenAI({ apiKey: env.OPENAI_API_KEY, baseURL: 'https://api.openai.com/v1', timeout: TIMEOUT, maxRetries: 0, fetch: safeFetch }) : null;
    for (const [index, model] of MODELS.entries()) {
      await run(`${model.label} exercise`, async () => {
        if (!client) return pending('Set OPENAI_API_KEY before running paid generation checks.');
        if (modelResults[index].status !== 'ready') return pending('Fix model metadata access/settings before exercising this model.');
        const response = await client.responses.create({ model: model.id, input: 'Reply with exactly OK.', reasoning: { effort: model.effort }, max_output_tokens: model.output, store: false });
        if (response.status !== 'completed' || response.output_text?.trim() !== 'OK') return invalid('The tiny response did not complete with the expected answer. Check model settings and account billing before enabling it.');
        return ready('Tiny response completed with the expected answer; provider storage disabled. This request was billable.');
      });
    }
    await run('OpenAI moderation exercise', async () => {
      if (!client) return pending('Set OPENAI_API_KEY before exercising moderation.');
      const response = await client.moderations.create({ model: 'omni-moderation-latest', input: 'A coffee shop serves tea.' });
      if (!response.results?.length || response.results.some(item => item.flagged)) return invalid('The harmless moderation check did not return the expected unflagged result.');
      return ready('omni-moderation-latest accepted a harmless text input.');
    });
  }
  return checks;
}

export function reportExitCode(checks) {
  if (checks.some(check => ['invalid', 'unavailable'].includes(check.status))) return 1;
  return checks.some(check => check.status === 'pending') ? 2 : 0;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('Usage: node --env-file=.env.local scripts/check-connections.mjs [--exercise-ai]');
    console.log('Default: read-only metadata checks. --exercise-ai adds two tiny billable Responses calls and one moderation call.');
    return;
  }
  if (args.some(arg => arg !== '--exercise-ai')) {
    console.error('Unsupported option. Use --help or --exercise-ai.');
    process.exitCode = 1;
    return;
  }
  const exerciseAi = args.includes('--exercise-ai');
  console.log(`Openbookly connection check — ${exerciseAi ? 'explicit AI exercise enabled' : 'read-only; no model generation'}`);
  const checks = await checkConnections({ exerciseAi });
  for (const check of checks) console.log(`${check.status.toUpperCase().padEnd(11)} ${check.label}: ${check.message}`);
  const count = status => checks.filter(check => check.status === status).length;
  console.log(`\n${count('ready')} ready; ${count('pending')} pending; ${count('invalid')} invalid; ${count('unavailable')} unavailable.`);
  if (!exerciseAi) console.log('AI generation and moderation were not exercised. Use --exercise-ai only when you intend to incur the small API charges.');
  if (process.env.OPENAI_PREMIUM_ENABLED !== 'true') console.log('Premium checkout remains disabled by OPENAI_PREMIUM_ENABLED. This checker never changes that gate.');
  console.log('Passing checks do not replace Google/email sign-in, claims, knowledge retrieval, or signed-payment end-to-end tests.');
  process.exitCode = reportExitCode(checks);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Connection checker could not finish. No provider error details were printed.'); process.exitCode = 1; });
}
