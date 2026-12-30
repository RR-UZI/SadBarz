// pro-request-email (temporary): emails the person who tapped "Quiero Pro", and only them.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { call, edge, setupDeno } from '../fakes/deno';
import { fake } from '../fakes/supabase';

let sent: { url: string; body: Record<string, unknown> }[] = [];
let status = 200;

beforeAll(async () => {
  setupDeno({ RESEND_API_KEY: 're_test' });
  await import('../../supabase/functions/pro-request-email/index.ts');
});

beforeEach(() => {
  fake.reset();
  sent = [];
  status = 200;
  edge.env.RESEND_API_KEY = 're_test';
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
    return new Response('{}', { status });
  });
  fake.users['athlete-jwt'] = { id: 'u1', email: 'free@example.com', app_metadata: { plan: 'free' } };
});

describe('pro-request-email', () => {
  it('needs a session', async () => {
    expect(await call({}, 'nobody')).toEqual({ status: 401, json: { error: 'auth' } });
    expect(sent).toEqual([]);
  });

  it('emails the signed-in person that Pro opens in about 2 weeks', async () => {
    expect(await call({})).toEqual({ status: 200, json: { ok: true } });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://api.resend.com/emails');
    expect(sent[0].body.to).toEqual(['free@example.com']);
    expect(sent[0].body.subject).toMatch(/2 semanas/);
    expect(sent[0].body.text).toMatch(/paciencia/);
  });

  it('says so when Resend refuses', async () => {
    status = 422;
    expect(await call({})).toEqual({ status: 502, json: { error: 'email' } });
  });

  it('says so when the key is missing', async () => {
    delete edge.env.RESEND_API_KEY;
    expect(await call({})).toEqual({ status: 500, json: { error: 'setup' } });
    expect(sent).toEqual([]);
  });
});
