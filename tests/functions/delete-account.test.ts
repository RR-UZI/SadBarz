// delete-account, run with a fake database and a fake Google: who can delete, what gets deleted (only theirs),
// Google losing its access, and a failure stopping before the account is gone.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { call, setupDeno } from '../fakes/deno';
import { fake } from '../fakes/supabase';

const TABLES = ['workout_exports', 'workout_heart', 'health_days', 'health_links', 'coach_messages', 'coach_notes', 'plan_redemptions', 'coach_plans', 'user_data'];

let google: string[] = [];

beforeAll(async () => {
  setupDeno({});
  await import('../../supabase/functions/delete-account/index.ts');
});

beforeEach(() => {
  fake.reset();
  google = [];
  vi.stubGlobal('fetch', async (input: string | URL) => {
    google.push(String(input));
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
