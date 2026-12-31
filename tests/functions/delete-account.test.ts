// delete-account, run with a fake database and a fake Google: who can delete, what gets deleted (only theirs),
// Google losing its access, and a failure stopping before the account is gone.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { appleKey, readSecret } from '../fakes/apple';
import { call, edge, setupDeno } from '../fakes/deno';
import { fake } from '../fakes/supabase';

const TABLES = ['workout_exports', 'workout_heart', 'health_days', 'health_links', 'apple_links', 'coach_messages', 'coach_notes', 'plan_redemptions', 'coach_plans', 'user_data'];

let google: string[] = [];
let forms: URLSearchParams[] = [];

beforeAll(async () => {
  setupDeno({});
  await import('../../supabase/functions/delete-account/index.ts');
});

beforeEach(() => {
  fake.reset();
  google = [];
  forms = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    google.push(String(input));
    forms.push(new URLSearchParams(String(init?.body ?? '')));
    return new Response('{}', { status: 200 });
  });
  fake.users['athlete-jwt'] = { id: 'u1', app_metadata: { plan: 'pro' } };
  fake.users['other-jwt'] = { id: 'u2', app_metadata: { plan: 'free' } };
  fake.users['admin-jwt'] = { id: 'u3', app_metadata: { admin: true } };
  // Two athletes with a row in every table.
  for (const t of TABLES) fake.tables[t] = [{ user_id: 'u1' }, { user_id: 'u2' }];
  fake.tables.health_links = [
    { user_id: 'u1', refresh_token: 'tok/1' },
    { user_id: 'u2', refresh_token: 'tok-2' },
  ];
});

describe('who can delete', () => {
  it('needs a session', async () => {
    expect(await call({ confirm: true }, 'nobody')).toEqual({ status: 401, json: { error: 'auth' } });
  });

  it('needs the confirmation', async () => {
    expect(await call({})).toEqual({ status: 400, json: { error: 'confirm' } });
    expect(fake.deleted).toEqual([]);
    expect(fake.tables.user_data).toHaveLength(2);
  });

  it("doesn't delete an admin account", async () => {
    expect(await call({ confirm: true }, 'admin-jwt')).toEqual({ status: 403, json: { error: 'admin' } });
    expect(fake.deleted).toEqual([]);
  });

  it('works for Free accounts too', async () => {
    expect(await call({ confirm: true }, 'other-jwt')).toEqual({ status: 200, json: { ok: true } });
    expect(fake.deleted).toEqual(['u2']);
  });
});

describe('deleting', () => {
  it('deletes their rows in every table and their account, and nobody else’s', async () => {
    expect(await call({ confirm: true })).toEqual({ status: 200, json: { ok: true } });
    for (const t of TABLES) expect(fake.tables[t].map((r) => r.user_id), t).toEqual(['u2']);
    expect(fake.deleted).toEqual(['u1']);
    expect(fake.users['athlete-jwt']).toBeUndefined();
  });

  it('takes back Google’s access with their token', async () => {
    await call({ confirm: true });
    expect(google).toEqual(['https://oauth2.googleapis.com/revoke?token=tok%2F1']);
  });

  it('works without a Google connection', async () => {
    fake.tables.health_links = [];
    expect((await call({ confirm: true })).status).toBe(200);
    expect(google).toEqual([]);
  });

  it('works when a table was never created', async () => {
    fake.missing.add('workout_exports');
    fake.missing.add('workout_heart');
    expect(await call({ confirm: true })).toEqual({ status: 200, json: { ok: true } });
    expect(fake.deleted).toEqual(['u1']);
  });

  it('deletes their profile photos from storage, and nobody else’s', async () => {
    fake.files.set('avatars/u1/1700000000000.jpg', 1);
    fake.files.set('avatars/u1/1800000000000.jpg', 1);
    fake.files.set('avatars/u2/1700000000000.jpg', 1);
    expect((await call({ confirm: true })).status).toBe(200);
    expect([...fake.files.keys()]).toEqual(['avatars/u2/1700000000000.jpg']);
  });

  it('works when the photo storage was never set up', async () => {
    fake.buckets.clear();
    expect(await call({ confirm: true })).toEqual({ status: 200, json: { ok: true } });
    expect(fake.deleted).toEqual(['u1']);
  });

  it('keeps the account when its data could not be deleted, and tells the athlete nothing more', async () => {
    fake.failing.add('coach_notes');
    const res = await call({ confirm: true });
    expect(res).toEqual({ status: 500, json: { error: 'failed' } });
    expect(fake.deleted).toEqual([]);
    expect(fake.users['athlete-jwt']).toBeDefined();
  });
});

describe('signed in with Apple', () => {
  beforeEach(() => {
    fake.tables.health_links = [];
    fake.tables.apple_links = [
      { user_id: 'u1', refresh_token: 'apple-1' },
      { user_id: 'u2', refresh_token: 'apple-2' },
    ];
  });

  it('tells Apple to remove SadBarz from their Apple ID, then deletes the token with the account', async () => {
    const key = await appleKey();
    Object.assign(edge.env, { APPLE_TEAM_ID: 'TEAM123456', APPLE_KEY_ID: 'KEY1234567', APPLE_PRIVATE_KEY: key.pem });
    try {
      expect(await call({ confirm: true })).toEqual({ status: 200, json: { ok: true } });
      expect(google).toEqual(['https://appleid.apple.com/auth/revoke']);
      expect(forms[0].get('token')).toBe('apple-1');
      expect(forms[0].get('token_type_hint')).toBe('refresh_token');
      expect(forms[0].get('client_id')).toBe('com.sadbarz.app');
      expect((await readSecret(forms[0].get('client_secret')!, key.publicKey)).valid).toBe(true);
      expect(fake.tables.apple_links.map((r) => r.user_id)).toEqual(['u2']);
      expect(fake.deleted).toEqual(['u1']);
    } finally {
      delete edge.env.APPLE_TEAM_ID;
      delete edge.env.APPLE_KEY_ID;
      delete edge.env.APPLE_PRIVATE_KEY;
    }
  });

  it('still deletes the account when the Apple key is not set up', async () => {
    expect(await call({ confirm: true })).toEqual({ status: 200, json: { ok: true } });
    expect(google).toEqual([]);
    expect(fake.deleted).toEqual(['u1']);
  });

  it('still deletes the account when Apple is down', async () => {
    const key = await appleKey();
    Object.assign(edge.env, { APPLE_TEAM_ID: 'T', APPLE_KEY_ID: 'K', APPLE_PRIVATE_KEY: key.pem });
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    try {
      expect(await call({ confirm: true })).toEqual({ status: 200, json: { ok: true } });
      expect(fake.deleted).toEqual(['u1']);
    } finally {
      delete edge.env.APPLE_TEAM_ID;
      delete edge.env.APPLE_KEY_ID;
      delete edge.env.APPLE_PRIVATE_KEY;
    }
  });
});
