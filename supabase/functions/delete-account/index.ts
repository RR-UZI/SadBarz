// Supabase Edge Function: delete-account
//
// Deletes the signed-in athlete's account and everything saved with it (Apple requires that an app with
// accounts lets people delete them from inside the app).
//
//   POST { confirm: true } -> { ok: true }
//                          -> 400 { error: 'confirm' }   the app didn't send the confirmation
//                          -> 401 { error: 'auth' }      no valid session
//                          -> 403 { error: 'admin' }     admin accounts are not deleted from the app
//                          -> 500 { error: 'failed' }    nothing more is said to the athlete; the reason is in the logs
//
// In order: Google gets its access back (the refresh token is revoked), Apple is told to remove SadBarz from
// their Apple account when they signed in with Apple (Apple asks for this; it needs the APPLE_* secrets, the
// same as apple-link, and without them or without a kept token the account is still deleted), every row of the athlete in the
// app's tables is deleted, their profile photos in storage (bucket "avatars"), then the account itself. The tables also cascade from auth.users, so the last
// step alone would delete them; deleting them first means a table added later without a cascade can't keep
// someone's data, and a failure stops before the account is gone (the athlete can try again).
//
// What stays: exercises they suggested that an admin approved into the shared list (with no name on them),
// and nothing else. An App Store subscription is not cancelled here: Apple only lets the athlete do that.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

// --- Apple's client secret (the same code is in apple-link: each function is pasted on its own) ---

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (text: string) => b64url(new TextEncoder().encode(text));

/** The app's id at Apple and a short-lived client secret (a JWT signed with the .p8 key), or null when the key
 * isn't set up. */
async function appleClient(): Promise<{ id: string; secret: string } | null> {
  const team = Deno.env.get('APPLE_TEAM_ID')?.trim();
  const keyId = Deno.env.get('APPLE_KEY_ID')?.trim();
  const pem = Deno.env.get('APPLE_PRIVATE_KEY');
  const id = Deno.env.get('APPLE_CLIENT_ID')?.trim() || 'com.sadbarz.app';
  if (!team || !keyId || !pem) return null;
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\\n/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64urlText(JSON.stringify({ alg: 'ES256', kid: keyId }))}.${b64urlText(JSON.stringify({ iss: team, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: id }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned)));
  return { id, secret: `${unsigned}.${b64url(sig)}` };
}

/** Tells Apple to remove SadBarz from the athlete's Apple account. Never stops the deletion: Apple's own rule is
 * that the account is deleted anyway, and the athlete can remove SadBarz in their iPhone's settings. */
async function revokeApple(userId: string) {
  const { data: link } = await db.from('apple_links').select('refresh_token').eq('user_id', userId).maybeSingle();
  const token = (link as { refresh_token?: string } | null)?.refresh_token;
  if (!token) return;
  try {
    const client = await appleClient();
    if (!client) return console.error('delete-account', userId, 'apple key not set up: token not revoked');
    const res = await fetch('https://appleid.apple.com/auth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, token, token_type_hint: 'refresh_token' }),
    });
    if (!res.ok) console.error('delete-account', userId, 'apple revoke', res.status);
  } catch (e) {
    console.error('delete-account', userId, 'apple revoke', e);
  }
}

/** Every table with the athlete's rows, by the column that holds their id. Plans they made go with them,
 * and so do the redemptions of those plans' codes. */
export const TABLES = [
  'workout_exports',
  'workout_heart',
  'health_days',
  'health_links',
  'apple_links',
  'coach_messages',
  'coach_notes',
  'plan_redemptions',
  'coach_plans',
  'user_data',
] as const;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function serverKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
  return keys.default ?? Object.values(keys)[0];
}
const db = createClient(Deno.env.get('SUPABASE_URL')!, serverKey(), { auth: { persistSession: false } });

/** A table that isn't there yet (its migration was never run) has nothing of theirs in it. */
const missingTable = (e: { message?: string; code?: string }) => e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table/i.test(e.message ?? '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: authError } = await db.auth.getUser(jwt);
  const user = auth?.user;
  if (authError || !user) return json({ error: 'auth' }, 401);
  // Uzi's account runs the app (reviews, approvals): it's never deleted by a tap.
  if (user.app_metadata?.admin === true) return json({ error: 'admin' }, 403);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (body.confirm !== true) return json({ error: 'confirm' }, 400);

  try {
    // Google first, while the token is still saved: SadBarz stops having access to their Google Health.
    const { data: link } = await db.from('health_links').select('refresh_token').eq('user_id', user.id).maybeSingle();
    const token = (link as { refresh_token?: string } | null)?.refresh_token;
    if (token) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => {});
    // Apple too, while its token is still saved.
    await revokeApple(user.id);

    for (const table of TABLES) {
      const { error } = await db.from(table).delete().eq('user_id', user.id);
      if (error && !missingTable(error)) throw new Error(`${table}: ${error.message}`);
    }

    // Their profile photos, in their folder of the avatars bucket (a bucket not set up yet has none).
    const photos = db.storage.from('avatars');
    const { data: files, error: listError } = await photos.list(user.id, { limit: 1000 });
    if (listError && !/not found/i.test(listError.message)) throw new Error(`avatars: ${listError.message}`);
    if (files?.length) {
      const { error: removeError } = await photos.remove(files.map((f) => `${user.id}/${f.name}`));
      if (removeError) throw new Error(`avatars: ${removeError.message}`);
    }

    const { error } = await db.auth.admin.deleteUser(user.id);
    if (error) throw new Error(`account: ${error.message}`);
    console.log('delete-account', user.id, 'deleted');
    return json({ ok: true });
  } catch (e) {
    console.error('delete-account', user.id, e);
    return json({ error: 'failed' }, 500);
  }
});
