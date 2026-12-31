// apple-link, run with a fake database and a fake Apple: the one-time code from the iPhone is traded for a
// refresh token that's kept for deleting the account, with a client secret signed with the .p8 key.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { appleKey, idToken, readSecret } from '../fakes/apple';
import { call, edge, setupDeno } from '../fakes/deno';
import { fake } from '../fakes/supabase';

let key: Awaited<ReturnType<typeof appleKey>>;
let sent: { url: string; form: URLSearchParams }[] = [];
let answer: { status: number; body: Record<string, unknown> };

const KEYS = () => ({ APPLE_TEAM_ID: 'TEAM123456', APPLE_KEY_ID: 'KEY1234567', APPLE_PRIVATE_KEY: key.pem });

beforeAll(async () => {
  key = await appleKey();
  setupDeno(KEYS());
  await import('../../supabase/functions/apple-link/index.ts');
});

beforeEach(() => {
  fake.reset();
  Object.assign(edge.env, KEYS());
  delete edge.env.APPLE_CLIENT_ID;
  sent = [];
  answer = { status: 200, body: { refresh_token: 'apple-refresh', access_token: 'a', id_token: idToken('apple-sub-1') } };
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    sent.push({ url: String(input), form: new URLSearchParams(String(init?.body ?? '')) });
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
  fake.users['athlete-jwt'] = { id: 'u1', app_metadata: { provider: 'apple' }, identities: [{ provider: 'apple', id: 'apple-sub-1', identity_data: { sub: 'apple-sub-1' } }] };
  fake.users['email-jwt'] = { id: 'u2', app_metadata: { provider: 'email' }, identities: [{ provider: 'email', id: 'u2' }] };
  fake.tables.apple_links = [];
});

describe('keeping the token', () => {
  it('trades the code with Apple and keeps the refresh token', async () => {
    expect(await call({ code: 'one-time' })).toEqual({ status: 200, json: { ok: true } });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://appleid.apple.com/auth/token');
    expect(sent[0].form.get('client_id')).toBe('com.sadbarz.app');
    expect(sent[0].form.get('code')).toBe('one-time');
    expect(sent[0].form.get('grant_type')).toBe('authorization_code');
    expect(fake.tables.apple_links).toEqual([expect.objectContaining({ user_id: 'u1', refresh_token: 'apple-refresh' })]);
  });

  it('signs the client secret the way Apple asks (ES256, team, key, app, 5 minutes)', async () => {
    await call({ code: 'one-time' });
    const secret = await readSecret(sent[0].form.get('client_secret')!, key.publicKey);
    expect(secret.valid).toBe(true);
    expect(secret.header).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(secret.payload).toMatchObject({ iss: 'TEAM123456', aud: 'https://appleid.apple.com', sub: 'com.sadbarz.app' });
    expect(secret.payload.exp - secret.payload.iat).toBe(300);
  });

  it('reads a key pasted with \\n instead of line breaks', async () => {
    edge.env.APPLE_PRIVATE_KEY = key.pem.replace(/\n/g, '\\n');
    expect((await call({ code: 'one-time' })).json).toEqual({ ok: true });
  });

  it('replaces the token from an earlier sign in', async () => {
    fake.tables.apple_links = [{ user_id: 'u1', refresh_token: 'old' }];
    await call({ code: 'one-time' });
    expect(fake.tables.apple_links.map((r) => r.refresh_token)).toEqual(['apple-refresh']);
  });
});

describe('refusing', () => {
  it('needs a session and a code', async () => {
    expect((await call({ code: 'x' }, 'nobody')).status).toBe(401);
    expect(await call({})).toEqual({ status: 400, json: { error: 'code' } });
    expect(sent).toEqual([]);
  });

  it('only for accounts signed in with Apple', async () => {
    expect(await call({ code: 'x' }, 'email-jwt')).toEqual({ status: 403, json: { error: 'apple' } });
    expect(sent).toEqual([]);
  });

  it("doesn't keep a code from another Apple ID", async () => {
    answer.body.id_token = idToken('someone-else');
    expect(await call({ code: 'x' })).toEqual({ status: 403, json: { error: 'apple' } });
    expect(fake.tables.apple_links).toEqual([]);
  });

  it('says so when Apple refuses the code (used, expired, or made in Expo Go)', async () => {
    answer = { status: 400, body: { error: 'invalid_grant' } };
    expect(await call({ code: 'x' })).toEqual({ status: 502, json: { error: 'apple' } });
    expect(fake.tables.apple_links).toEqual([]);
  });

  it('keeps nothing until the Apple key is set up', async () => {
    delete edge.env.APPLE_PRIVATE_KEY;
    expect(await call({ code: 'x' })).toEqual({ status: 200, json: { ok: false, error: 'setup' } });
    expect(sent).toEqual([]);
  });
});
