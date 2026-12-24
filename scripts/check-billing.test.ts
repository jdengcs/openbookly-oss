import { describe, expect, it, vi } from 'vitest';
import { checkBilling } from './check-billing.mjs';
import { reportExitCode } from './check-connections.mjs';

const env = {
  STRIPE_SECRET_KEY: ['sk', 'live', 'readonlyfixture'].join('_'),
  STRIPE_PREMIUM_PRICE_ID: 'price_fixture',
  STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_fixture',
  STRIPE_WEBHOOK_ENDPOINT_ID: 'we_fixture',
  STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
  NEXT_PUBLIC_APP_URL: 'https://openbookly.com',
  OPENAI_API_KEY: 'private-ai-fixture',
  OPENAI_PREMIUM_ENABLED: 'true',
  OPENAI_PREMIUM_MODEL: 'gpt-6-astra',
  BILLING_LAUNCH_ENABLED: 'true',
};
const events = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'];
const account = { object: 'account', charges_enabled: true, payouts_enabled: true, details_submitted: true };
const product = { object: 'product', active: true, livemode: true, id: 'prod_fixture' };
const price = {
  object: 'price', active: true, livemode: true, currency: 'usd', unit_amount: 2000,
  type: 'recurring', billing_scheme: 'per_unit', product,
  recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
};
const portal = {
  object: 'billing_portal.configuration', active: true, livemode: true,
  features: {
    invoice_history: { enabled: true }, payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: 'at_period_end' },
  },
};
const webhook = {
  id: 'we_fixture', object: 'webhook_endpoint', status: 'enabled', livemode: true,
  url: 'https://openbookly.com/api/stripe/webhook', enabled_events: events,
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

function fixtureFetch(overrides: Record<string, unknown> = {}) {
  const routes: Record<string, unknown> = {
    '/v1/account': account,
    '/v1/prices/price_fixture': price,
    '/v1/billing_portal/configurations/bpc_fixture': portal,
    '/v1/webhook_endpoints/we_fixture': webhook,
    '/v1/webhook_endpoints': { data: [webhook], has_more: false },
    '/v1/models/gpt-6-astra': { object: 'model', id: 'gpt-6-astra' },
    ...overrides,
  };
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('error');
    expect(init?.body).toBeUndefined();
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(['https://api.stripe.com', 'https://api.openai.com']).toContain(url.origin);
    expect(Object.hasOwn(routes, url.pathname)).toBe(true);
    if (url.pathname.startsWith('/v1/prices/')) expect(url.searchParams.get('expand[0]')).toBe('product');
    return json(routes[url.pathname]);
  });
}

describe('live billing readiness', () => {
  it('checks real API response contracts using only bounded read requests', async () => {
    const fetchImpl = fixtureFetch();
    const checks = await checkBilling({ env, fetchImpl });
    expect(checks).toHaveLength(9);
    expect(checks.every(check => check.status === 'ready')).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    expect(reportExitCode(checks)).toBe(0);
    expect(JSON.stringify(checks)).not.toContain(env.STRIPE_SECRET_KEY);
    expect(JSON.stringify(checks)).not.toContain(env.OPENAI_API_KEY);
    expect(checks.find(check => check.label === 'Stripe webhook signing secret')?.message).toContain('requires signed-event acceptance');
  });

  it('reports missing configuration without making network calls', async () => {
    const fetchImpl = vi.fn();
    const checks = await checkBilling({ env: {}, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(checks.every(check => check.status === 'pending')).toBe(true);
    expect(reportExitCode(checks)).toBe(2);
  });

  it('keeps the launch switch blocking by default but permits explicit preflight', async () => {
    const paused = { ...env, BILLING_LAUNCH_ENABLED: 'false' };
    expect(reportExitCode(await checkBilling({ env: paused, fetchImpl: fixtureFetch() }))).toBe(2);
    const preflight = await checkBilling({ env: paused, skipLaunchGate: true, fetchImpl: fixtureFetch() });
    expect(preflight.find(check => check.label === 'Paid subscription launch')?.status).toBe('skipped');
    expect(reportExitCode(preflight)).toBe(0);
    const stillBlocked = await checkBilling({ env: paused, skipLaunchGate: true, fetchImpl: fixtureFetch({ '/v1/account': { ...account, charges_enabled: false } }) });
    expect(reportExitCode(stillBlocked)).toBe(1);
  });

  it('rejects test or malformed secret keys before Stripe requests', async () => {
    for (const secret of ['sk_test_fixture', 'unrecognized-fixture']) {
      const fetchImpl = fixtureFetch();
      const checks = await checkBilling({ env: { ...env, STRIPE_SECRET_KEY: secret }, fetchImpl });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(new URL(String(fetchImpl.mock.calls[0][0])).hostname).toBe('api.openai.com');
      expect(checks.find(check => check.label === 'Stripe live credentials')?.status).toBe('invalid');
    }
  });

  it('rejects inconsistent configured publishable key modes', async () => {
    const checks = await checkBilling({ env: { ...env, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_fixture' }, fetchImpl: fixtureFetch() });
    expect(checks.find(check => check.label === 'Stripe live credentials')?.status).toBe('invalid');
  });

  it.each(['charges_enabled', 'payouts_enabled', 'details_submitted'])('requires Stripe account %s before launch', async field => {
    const checks = await checkBilling({ env, fetchImpl: fixtureFetch({ '/v1/account': { ...account, [field]: false, email: 'private-account@example.test' } }) });
    expect(checks.find(check => check.label === 'Stripe account')?.status).toBe('invalid');
    expect(JSON.stringify(checks)).not.toContain('private-account');
  });

  it.each([
    { unit_amount: 3000 }, { livemode: false }, { active: false },
    { recurring: { ...price.recurring, usage_type: 'metered' } },
    { recurring: { ...price.recurring, interval_count: 2 } },
    { transform_quantity: { divide_by: 2, round: 'up' } },
    { product: { ...product, active: false } }, { product: { ...product, livemode: false } },
    { product: { ...product, deleted: true } }, { product: 'prod_unexpanded' },
  ])('rejects a price or product that cannot deliver the advertised live plan (%j)', async change => {
    const checks = await checkBilling({ env, fetchImpl: fixtureFetch({ '/v1/prices/price_fixture': { ...price, ...change } }) });
    expect(checks.find(check => check.label === 'Premium price and product')?.status).toBe('invalid');
  });

  it.each([
    { active: false }, { livemode: false },
    { features: { ...portal.features, invoice_history: { enabled: false } } },
    { features: { ...portal.features, payment_method_update: { enabled: false } } },
    { features: { ...portal.features, subscription_cancel: { enabled: false } } },
    { features: { ...portal.features, subscription_cancel: { enabled: true, mode: 'immediately' } } },
  ])('requires a live portal with cancellation after the paid period (%j)', async change => {
    const checks = await checkBilling({ env, fetchImpl: fixtureFetch({ '/v1/billing_portal/configurations/bpc_fixture': { ...portal, ...change } }) });
    expect(checks.find(check => check.label === 'Stripe customer portal')?.status).toBe('invalid');
  });

  it.each([
    { url: 'https://wrong.example/api/stripe/webhook' }, { status: 'disabled' }, { livemode: false },
    ...events.map(event => ({ enabled_events: events.filter(item => item !== event) })),
  ])('requires every event on the exact enabled live endpoint (%j)', async change => {
    const checks = await checkBilling({ env, fetchImpl: fixtureFetch({ '/v1/webhook_endpoints/we_fixture': { ...webhook, ...change } }) });
    expect(checks.find(check => check.label === 'Stripe webhook endpoint')?.status).toBe('invalid');
  });

  it('discovers the endpoint when no ID is configured and accepts wildcard events', async () => {
    const checks = await checkBilling({ env: { ...env, STRIPE_WEBHOOK_ENDPOINT_ID: undefined }, fetchImpl: fixtureFetch({ '/v1/webhook_endpoints': { data: [{ ...webhook, enabled_events: ['*'] }], has_more: false } }) });
    expect(reportExitCode(checks)).toBe(0);
  });

  it.each([
    { data: [webhook, { ...webhook, id: 'we_duplicate' }], has_more: false },
    { data: [webhook], has_more: true }, { data: [], has_more: false },
  ])('never guesses a signing-secret target from an ambiguous or incomplete list (%j)', async listing => {
    const checks = await checkBilling({ env: { ...env, STRIPE_WEBHOOK_ENDPOINT_ID: undefined }, fetchImpl: fixtureFetch({ '/v1/webhook_endpoints': listing }) });
    expect(checks.find(check => check.label === 'Stripe webhook endpoint')?.status).not.toBe('ready');
  });

  it.each([
    { STRIPE_WEBHOOK_SECRET: '' }, { STRIPE_WEBHOOK_SECRET: 'not-an-endpoint-secret' },
    { NEXT_PUBLIC_APP_URL: 'https://preview.example' }, { STRIPE_WEBHOOK_URL: 'https://openbookly.com/api/stripe/webhook/' },
    { OPENAI_PREMIUM_ENABLED: 'false' }, { OPENAI_PREMIUM_MODEL: 'another-model' },
  ])('fails incomplete or mismatched application configuration (%j)', async change => {
    const checks = await checkBilling({ env: { ...env, ...change }, fetchImpl: fixtureFetch() });
    expect(reportExitCode(checks)).not.toBe(0);
  });

  it('requires exact Astra model metadata without generating a response', async () => {
    const checks = await checkBilling({ env, fetchImpl: fixtureFetch({ '/v1/models/gpt-6-astra': { object: 'model', id: 'unexpected-model' } }) });
    expect(checks.find(check => check.label === 'Premium AI configuration')?.status).toBe('invalid');
  });

  it('redacts provider error bodies and does not retry rejected or unavailable reads', async () => {
    for (const status of [401, 403, 429, 503]) {
      const fetchImpl = vi.fn(async () => json({ error: { message: `sensitive-provider-details ${env.STRIPE_SECRET_KEY}` } }, status));
      const checks = await checkBilling({ env, fetchImpl });
      expect(fetchImpl).toHaveBeenCalledTimes(5);
      expect(reportExitCode(checks)).toBe(1);
      expect(JSON.stringify(checks)).not.toContain('sensitive-provider-details');
      expect(JSON.stringify(checks)).not.toContain(env.STRIPE_SECRET_KEY);
    }
  });
});
