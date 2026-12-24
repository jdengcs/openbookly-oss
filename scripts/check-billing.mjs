#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import Stripe from 'stripe';
import { failureStatus, reportExitCode, validPremiumPrice, validWebhook } from './check-connections.mjs';

const TIMEOUT = 30_000;
const PREMIUM_MODEL = 'gpt-6-astra';
const outcome = (status, message) => ({ status, message });
const ready = message => outcome('ready', message);
const pending = message => outcome('pending', message);
const invalid = message => outcome('invalid', message);

/** The deployment's public HTTPS origin from NEXT_PUBLIC_APP_URL, or null. */
function productionOrigin(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) return null;
    return url.origin;
  } catch { return null; }
}

/** Read-only production readiness. Never creates a checkout, customer, payment,
 * subscription, model response, or provider configuration. Report messages are
 * static: account details, resource metadata, and provider errors stay private.
 * @param {{env?: Record<string, string | undefined>, skipLaunchGate?: boolean, fetchImpl?: typeof fetch}} options
 */
export async function checkBilling({ env = process.env, skipLaunchGate = false, fetchImpl = globalThis.fetch } = {}) {
  const secret = env.STRIPE_SECRET_KEY || '';
  const origin = productionOrigin(env.NEXT_PUBLIC_APP_URL);
  const webhookUrl = origin ? `${origin}/api/stripe/webhook` : null;
  const liveKey = /^(?:sk|rk)_live_[A-Za-z0-9]+$/.test(secret);
  const keyProblem = !secret ? pending('Set STRIPE_SECRET_KEY.') : !liveKey ? invalid('Real subscriptions require a live Stripe secret or restricted key.') : null;
  const safeFetch = (input, init = {}) => {
    const url = new URL(String(input));
    if (init.method !== 'GET' || !['https://api.stripe.com', 'https://api.openai.com'].includes(url.origin)) {
      throw new Error('ReadOnlyProviderRequestRequired');
    }
    return fetchImpl(input, { ...init, redirect: 'error', cache: 'no-store', signal: init.signal || AbortSignal.timeout(TIMEOUT) });
  };
  const stripe = liveKey ? new Stripe(secret, {
    timeout: TIMEOUT, maxNetworkRetries: 0, telemetry: false,
    httpClient: Stripe.createFetchHttpClient(safeFetch),
  }) : null;
  const run = async (label, probe) => {
    try { return { label, ...await probe() }; }
    catch (error) { return { label, ...failureStatus(error) }; }
  };

  return Promise.all([
    run('Stripe live credentials', async () => {
      if (keyProblem) return keyProblem;
      const publicKeys = [env.STRIPE_PUBLISHABLE_KEY, env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY].filter(Boolean);
      if (publicKeys.some(key => !/^pk_live_[A-Za-z0-9]+$/.test(key))) return invalid('Any configured Stripe publishable key must also use live mode.');
      return ready('Secret key uses live mode; any configured publishable keys agree. Retrieved Stripe objects are checked independently.');
    }),
    run('Production origin', async () => {
      if (!env.NEXT_PUBLIC_APP_URL) return pending('Set NEXT_PUBLIC_APP_URL to the public HTTPS origin of this deployment.');
      if (!origin) return invalid('Live checkout return URLs require a public HTTPS origin without credentials, a path, or a query.');
      return ready('Checkout return URLs use the configured HTTPS origin.');
    }),
    run('Stripe account', async () => {
      if (keyProblem) return keyProblem;
      const account = await stripe.accounts.retrieve();
      if (account.object !== 'account') return invalid('Stripe account readiness could not be confirmed.');
      const blocked = ['charges_enabled', 'payouts_enabled', 'details_submitted'].filter(field => account[field] !== true);
      if (blocked.length) return invalid(`Complete Stripe account setup: ${blocked.join(', ')} must be true.`);
      return ready('Stripe confirms charges, payouts, and submitted account details are enabled.');
    }),
    run('Premium price and product', async () => {
      if (keyProblem) return keyProblem;
      if (!env.STRIPE_PREMIUM_PRICE_ID) return pending('Set STRIPE_PREMIUM_PRICE_ID.');
      if (!/^price_[A-Za-z0-9]+$/.test(env.STRIPE_PREMIUM_PRICE_ID)) return invalid('STRIPE_PREMIUM_PRICE_ID must identify a Stripe price.');
      const price = await stripe.prices.retrieve(env.STRIPE_PREMIUM_PRICE_ID, { expand: ['product'] });
      if (!validPremiumPrice(price) || price.livemode !== true) return invalid('Configure an active live USD $20 price, billed per licensed unit every month without quantity transforms.');
      const product = price.product;
      if (typeof product !== 'object' || product?.object !== 'product' || product.deleted || product.active !== true || product.livemode !== true) {
        return invalid('The Premium price must belong to an active live Stripe product.');
      }
      return ready('Active live product and licensed USD $20/month price verified.');
    }),
    run('Stripe customer portal', async () => {
      if (keyProblem) return keyProblem;
      if (!env.STRIPE_PORTAL_CONFIGURATION_ID) return pending('Set STRIPE_PORTAL_CONFIGURATION_ID to the intended live customer portal.');
      if (!/^bpc_[A-Za-z0-9]+$/.test(env.STRIPE_PORTAL_CONFIGURATION_ID)) return invalid('STRIPE_PORTAL_CONFIGURATION_ID must identify a Stripe portal configuration.');
      const portal = await stripe.billingPortal.configurations.retrieve(env.STRIPE_PORTAL_CONFIGURATION_ID);
      if (portal.object !== 'billing_portal.configuration' || portal.active !== true || portal.livemode !== true ||
        portal.features?.invoice_history?.enabled !== true || portal.features?.payment_method_update?.enabled !== true ||
        portal.features?.subscription_cancel?.enabled !== true || portal.features.subscription_cancel.mode !== 'at_period_end') {
        return invalid('Enable the live portal with invoices, payment method updates, and cancellation at the end of the paid period.');
      }
      return ready('Live portal supports invoices, payment method updates, and cancellation at the end of the paid period.');
    }),
    run('Stripe webhook endpoint', async () => {
      if (keyProblem) return keyProblem;
      if (!webhookUrl) return pending('Set NEXT_PUBLIC_APP_URL so the expected webhook URL is known.');
      if (env.STRIPE_WEBHOOK_URL && env.STRIPE_WEBHOOK_URL !== webhookUrl) return invalid('STRIPE_WEBHOOK_URL must exactly match /api/stripe/webhook on the NEXT_PUBLIC_APP_URL origin.');
      let endpoint;
      if (env.STRIPE_WEBHOOK_ENDPOINT_ID) {
        if (!/^we_[A-Za-z0-9]+$/.test(env.STRIPE_WEBHOOK_ENDPOINT_ID)) return invalid('STRIPE_WEBHOOK_ENDPOINT_ID must identify a Stripe webhook endpoint.');
        endpoint = await stripe.webhookEndpoints.retrieve(env.STRIPE_WEBHOOK_ENDPOINT_ID);
      } else {
        const endpoints = await stripe.webhookEndpoints.list({ limit: 100 });
        // Without an explicit ID, a partial list cannot establish an unambiguous
        // signing-secret target. Ask for the intended ID instead of guessing.
        if (endpoints.has_more) return pending('Set STRIPE_WEBHOOK_ENDPOINT_ID; the endpoint listing exceeds 100 entries.');
        const matches = endpoints.data.filter(item => item.url === webhookUrl && item.livemode === true);
        if (matches.length > 1) return invalid('Multiple live Openbookly webhooks exist. Set STRIPE_WEBHOOK_ENDPOINT_ID to the intended endpoint.');
        endpoint = matches[0];
      }
      if (!validWebhook(endpoint, webhookUrl, true)) return invalid('Enable the exact production webhook in live mode with checkout completion and subscription created, updated, and deleted events.');
      return ready('Registered live webhook URL, enabled status, and all required checkout/subscription events match.');
    }),
    run('Stripe webhook signing secret', async () => {
      if (!env.STRIPE_WEBHOOK_SECRET) return pending('Set STRIPE_WEBHOOK_SECRET from the intended production webhook.');
      if (!/^whsec_[A-Za-z0-9]+$/.test(env.STRIPE_WEBHOOK_SECRET)) return invalid('STRIPE_WEBHOOK_SECRET must be a Stripe endpoint signing secret.');
      return ready('A signing secret is configured. Stripe does not return existing secrets; matching it to the live endpoint requires signed-event acceptance.');
    }),
    run('Premium AI configuration', async () => {
      if (!env.OPENAI_API_KEY) return pending('Set OPENAI_API_KEY for the Openbookly project.');
      if (env.OPENAI_PREMIUM_ENABLED !== 'true' || env.OPENAI_PREMIUM_MODEL !== PREMIUM_MODEL) return invalid('Set OPENAI_PREMIUM_ENABLED=true and OPENAI_PREMIUM_MODEL=gpt-6-astra.');
      const response = await safeFetch(`https://api.openai.com/v1/models/${PREMIUM_MODEL}`, {
        method: 'GET', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
      });
      if (!response.ok) throw { status: response.status };
      const model = await response.json();
      if (model?.object !== 'model' || model.id !== PREMIUM_MODEL) return invalid('The configured project did not return the required Premium model metadata.');
      return ready('Premium is enabled and the configured project can read Astra metadata. No model generation or AI charge was requested.');
    }),
    run('Paid subscription launch', async () => {
      if (skipLaunchGate) return outcome('skipped', 'Launch switch excluded for preflight. All account, provider, and Premium checks still apply.');
      if (env.BILLING_LAUNCH_ENABLED !== 'true') return pending('Set BILLING_LAUNCH_ENABLED=true only after completing the live subscription launch checks.');
      return ready('BILLING_LAUNCH_ENABLED=true.');
    }),
  ]);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('Usage: npm run check:billing -- [--skip-launch-gate]');
    console.log('Read-only live subscription readiness. --skip-launch-gate checks prerequisites before enabling paid checkout.');
    return;
  }
  if (args.some(arg => arg !== '--skip-launch-gate')) {
    console.error('Unsupported option. Use --help or --skip-launch-gate.');
    process.exitCode = 1;
    return;
  }
  console.log('Openbookly live subscription readiness — read-only provider metadata');
  const checks = await checkBilling({ skipLaunchGate: args.includes('--skip-launch-gate') });
  for (const check of checks) console.log(`${check.status.toUpperCase().padEnd(11)} ${check.label}: ${check.message}`);
  console.log('Passing checks do not prove a customer payment, signed webhook delivery, or successful Premium activation. This command changes no settings.');
  process.exitCode = reportExitCode(checks);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Billing readiness could not finish. No provider error details were printed.'); process.exitCode = 1; });
}
