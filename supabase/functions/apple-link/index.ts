// Supabase Edge Function: apple-link
//
// Right after someone signs in with Apple on the iPhone, the app sends the one-time code Apple gave it. This
// trades it with Apple for a refresh token and keeps that token in `apple_links`, so that deleting the account
// (delete-account) can tell Apple to remove SadBarz from the person's Apple account, as Apple asks.
//
//   POST { code } -> { ok: true }
//                 -> { ok: false, error: 'setup' }  the Apple key isn't set up yet (nothing is kept; sign in still worked)
//                 -> 400 { error: 'code' }          no code sent
//                 -> 401 { error: 'auth' }          no valid session
//                 -> 403 { error: 'apple' }         the account isn't signed in with Apple, or the code is for another Apple ID
//                 -> 502 { error: 'apple' }         Apple refused the code (it lasts 5 minutes and works once; in Expo Go it's for Expo's app, not SadBarz)
//
// Secrets (Edge Functions > Secrets): APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (the whole .p8 file), and
// APPLE_CLIENT_ID only if the app's bundle ID ever stops being com.sadbarz.app. The same ones delete-account uses.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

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

// --- Apple's client secret (the same code is in delete-account: each function is pasted on its own) ---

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

/** The Apple ID (`sub`) inside an id_token that came straight from Apple. */
function subOf(idToken: unknown): string | null {
  if (typeof idToken !== 'string') return null;
  try {
    const part = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4))) as { sub?: unknown };
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: authError } = await db.auth.getUser(jwt);
  const user = auth?.user;
  if (authError || !user) return json({ error: 'auth' }, 401);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!code) return json({ error: 'code' }, 400);

  // The account's Apple ID, as Supabase saw it when they signed in.
  const identity = (user.identities ?? []).find((i: { provider?: string }) => i.provider === 'apple') as
    | { id?: string; identity_data?: Record<string, unknown> }
    | undefined;
  const appleId = (identity?.identity_data?.sub as string | undefined) ?? identity?.id;
  if (!appleId) return json({ error: 'apple' }, 403);

  const client = await appleClient().catch((e) => {
    console.error('apple-link', 'key', e);
    return null;
  });
  if (!client) return json({ ok: false, error: 'setup' });

  const res = await fetch('https://appleid.apple.com/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, code, grant_type: 'authorization_code' }),
  }).catch(() => null);
  const answer = res ? ((await res.json().catch(() => ({}))) as Record<string, unknown>) : {};
  if (!res?.ok || typeof answer.refresh_token !== 'string') {
    console.error('apple-link', user.id, 'apple refused', res?.status, answer.error);
    return json({ error: 'apple' }, 502);
  }
  // A code for another Apple ID can't be kept on this account.
  if (subOf(answer.id_token) !== appleId) return json({ error: 'apple' }, 403);

  const { error } = await db.from('apple_links').upsert({ user_id: user.id, refresh_token: answer.refresh_token, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) {
    console.error('apple-link', user.id, error.message);
    return json({ error: 'failed' }, 500);
  }
  return json({ ok: true });
});
