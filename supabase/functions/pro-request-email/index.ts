// Supabase Edge Function: pro-request-email  (TEMPORARY: only to test that emails reach people)
//
// When someone taps "Quiero Pro", the app calls this and it emails that person: Pro opens in about 2 weeks,
// thanks for waiting. Once the test shows emails arrive, delete this folder and the one call in
// src/store/Auth.tsx (markProInterest), and nothing else changes.
//
//   POST {} -> { ok: true }
//           -> 401 { error: 'auth' }   no valid session
//           -> 500 { error: 'setup' }  RESEND_API_KEY is missing
//           -> 502 { error: 'email' }  Resend refused the email (the reason is in the logs)
//
// Secrets: RESEND_API_KEY (already saved for plan-reminders). Sender: PLAN_REMINDERS_FROM if set, else
// "SadBarz <onboarding@resend.dev>", which Resend only delivers to the email of the Resend account itself.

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

/** The day Pro opens, two weeks from now, written like "13 de enero". */
export function launchDay(now = new Date()): string {
  const d = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
  return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: authError } = await db.auth.getUser(jwt);
  const user = auth?.user;
  if (authError || !user?.email) return json({ error: 'auth' }, 401);

  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) {
    console.error('pro-request-email: RESEND_API_KEY is not set');
    return json({ error: 'setup' }, 500);
  }

  const day = launchDay();
  const text = [
    '¡Gracias por querer SadBarz Pro!',
    '',
    `Pro abre en unas 2 semanas, alrededor del ${day}. Ten un poco de paciencia: te escribimos a este correo en cuanto esté listo.`,
    '',
    'Mientras tanto, sigue entrenando con tu cuenta gratis.',
    '',
    'SadBarz',
  ].join('\n');

  let res: Response | null = null;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: Deno.env.get('PLAN_REMINDERS_FROM') || 'SadBarz <onboarding@resend.dev>',
        to: [user.email],
        subject: 'SadBarz Pro abre en 2 semanas',
        text,
      }),
    });
  } catch (e) {
    console.error('pro-request-email: Resend', e);
  }
  if (!res?.ok) {
    if (res) console.error('pro-request-email: Resend', res.status, (await res.text().catch(() => '')).slice(0, 300));
    return json({ error: 'email' }, 502);
  }
  return json({ ok: true });
});
