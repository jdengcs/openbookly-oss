import { describe, expect, it, vi } from 'vitest';
import { checkConnections, failureStatus, reportExitCode, validPremiumPrice, validWebhook } from './check-connections.mjs';

const json = (value: unknown, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
const price = { object: 'price', active: true, currency: 'usd', unit_amount: 2000, type: 'recurring', billing_scheme: 'per_unit', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } };

describe('connection checker safety and readiness boundaries', () => {
  it('reports all missing credentials without attempting any network call', async () => {
    const fetchImpl = vi.fn();
    const checks = await checkConnections({ env: {}, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(checks).toHaveLength(8);
    expect(checks.every(check => check.status === 'pending')).toBe(true);
    expect(reportExitCode(checks)).toBe(2);
  });

  it('uses only GET metadata requests without the explicit AI exercise option', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(init?.method).toBe('GET');
      expect(init?.redirect).toBe('error');
      expect(url.pathname).toMatch(/^\/v1\/models\//);
      return json({ object: 'model', id: url.pathname.split('/').at(-1) });
    });
    const checks = await checkConnections({ env: { OPENAI_API_KEY: 'sensitive-test-key' }, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(checks.filter(check => check.label.startsWith('OpenAI')).every(check => check.status === 'ready')).toBe(true);
    expect(JSON.stringify(checks)).not.toContain('sensitive-test-key');
  });

  it('rejects invalid Supabase Auth keys without printing provider responses', async () => {
    const fetchImpl = vi.fn(async () => json({ message: 'Do not print sensitive-test-key' }, 401));
    const checks = await checkConnections({ env: { SUPABASE_URL: 'https://database.example', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_sensitive-test-key' }, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(checks.find(check => check.label === 'Supabase Auth')?.status).toBe('invalid');
    expect(JSON.stringify(checks)).not.toContain('sensitive-');
    expect(reportExitCode(checks)).toBe(1);
  });

  it('requires email confirmation and a configured Google provider plus application flag', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe('GET');
      expect(new URL(String(input)).pathname).toBe('/auth/v1/settings');
      return json({ external: { email: true, google: true }, disable_signup: false, mailer_autoconfirm: false });
    });
    const env = { SUPABASE_URL: 'https://database.example', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fake', SUPABASE_GOOGLE_ENABLED: 'true' };
    const checks = await checkConnections({ env, fetchImpl });
    expect(checks.filter(check => check.label.startsWith('Supabase ') && check.label !== 'Supabase storage').every(check => check.status === 'ready')).toBe(true);
    const unsafe = await checkConnections({ env, fetchImpl: vi.fn(async () => json({ external: { email: true }, mailer_autoconfirm: true })) });
    expect(unsafe.find(check => check.label === 'Supabase Auth')?.status).toBe('invalid');
  });

  it('does not retry an unavailable database or print its response', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe('GET');
      expect(new URL(String(input)).pathname).toBe('/rest/v1/businesses');
      return json({ message: 'sensitive-provider-details' }, 503);
    });
    const checks = await checkConnections({ env: { SUPABASE_URL: 'https://database.example', SUPABASE_SERVICE_ROLE_KEY: 'sensitive-test-key' }, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(checks[0].status).toBe('unavailable');
    expect(JSON.stringify(checks)).not.toContain('sensitive-');
  });

  it('rejects prices that merely look monthly but bill the wrong amount or quantity scheme', () => {
    expect(validPremiumPrice(price)).toBe(true);
    expect(validPremiumPrice({ ...price, unit_amount: 4000 })).toBe(false);
    expect(validPremiumPrice({ ...price, recurring: { ...price.recurring, usage_type: 'metered' } })).toBe(false);
    expect(validPremiumPrice({ ...price, transform_quantity: { divide_by: 10, round: 'up' } })).toBe(false);
    expect(validPremiumPrice({ ...price, recurring: { ...price.recurring, interval_count: 3 } })).toBe(false);
  });

  it('requires the real webhook URL, mode, enabled state, and all required events', () => {
    const url = 'https://openbookly.com/api/stripe/webhook';
    const endpoint = { object: 'webhook_endpoint', status: 'enabled', url, livemode: true, enabled_events: ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'] };
    expect(validWebhook(endpoint, url, true)).toBe(true);
    expect(validWebhook(endpoint, url, false)).toBe(false);
    expect(validWebhook({ ...endpoint, status: 'disabled' }, url, true)).toBe(false);
    expect(validWebhook({ ...endpoint, enabled_events: ['checkout.session.completed'] }, url, true)).toBe(false);
    expect(validWebhook(endpoint, 'https://wrong.example/api/stripe/webhook', true)).toBe(false);
  });

  it('never returns raw errors or secrets in classifications', () => {
    for (const status of [0, 400, 401, 404, 429, 500]) {
      const classified = failureStatus({ status, message: 'sensitive-test-key', stack: 'sensitive-server-key' });
      expect(JSON.stringify(classified)).not.toContain('sensitive-');
    }
  });

  it('bounds explicitly requested AI exercises and disables provider storage', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.startsWith('/v1/models/')) return json({ object: 'model', id: url.pathname.split('/').at(-1) });
      expect(init?.method).toBe('POST');
      expect(init?.redirect).toBe('error');
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      if (url.pathname === '/v1/moderations') return json({ id: 'modr_qa', results: [{ flagged: false }] });
      expect(url.pathname).toBe('/v1/responses');
      return json({ id: 'resp_qa', object: 'response', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'OK', annotations: [] }] }] });
    });
    const checks = await checkConnections({ env: { OPENAI_API_KEY: 'fake-key-used-only-with-mocked-fetch' }, exerciseAi: true, fetchImpl });
    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toMatchObject({ model: 'gpt-5.6-luna', store: false, reasoning: { effort: 'none' }, max_output_tokens: 64 });
    expect(bodies[1]).toMatchObject({ model: 'gpt-6-astra', store: false, reasoning: { effort: 'low' }, max_output_tokens: 512 });
    expect(bodies[2]).toMatchObject({ model: 'omni-moderation-latest' });
    expect(checks.filter(check => check.label.endsWith('exercise')).every(check => check.status === 'ready')).toBe(true);
  });
});
