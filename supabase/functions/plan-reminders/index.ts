// Supabase Edge Function: plan-reminders
//
// Emails Uzi (every admin account) when AI coach plans are waiting for his review:
// - as soon as a plan reaches 'review' (within 15 minutes): "Plan nuevo por revisar"
// - then once a day, at 9 AM Mexico City time, while any plan still waits: "Tienes N planes por revisar"
// One email covers every plan that is due, and lists all the plans waiting.
//
// The database calls it every 15 minutes (pg_cron, see supabase/migrations/20261229000000_plan_reminders.sql).
// It takes no input and needs no session: it only ever writes to the admins, and it remembers what it sent
// (coach_plans.notified_at / reminded_at), so calling it again sends nothing new.
//   POST {} -> 200 { sent: number of plans the email was about }   (0: nothing was due)
//           -> 500 { error: 'setup' }   RESEND_API_KEY is missing, or no admin has an email
//           -> 502 { error: 'email' }   Resend refused the email; it is tried again on the next call
//
// Secrets (Supabase > Edge Functions > Secrets):
//   RESEND_API_KEY      from resend.com (API Keys). Required.
//   PLAN_REMINDERS_FROM who the email is from. Default "SadBarz <onboarding@resend.dev>", which Resend only
//                       delivers to the email of the Resend account itself; with sadbarz.com verified in Resend,
//                       use something like "SadBarz <coach@sadbarz.com>".
//   PLAN_REMINDERS_TO   optional, comma separated: send here instead of to the admin accounts' emails.
// SUPABASE_URL and the server key are provided by Supabase itself.
//
// When Uzi's review is switched off later (see AGENTS.md), plans no longer wait in 'review' and this sends nothing.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const TIME_ZONE = 'America/Mexico_City';
const REMINDER_HOUR = 9; // the daily reminder, local time
const MIN_GAP_MS = 6 * 3600 * 1000; // no reminder within 6 hours of the last email about that plan
const APP_URL = 'https://sadbarz.com';

function serverKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
  return keys.default ?? Object.values(keys)[0];
}
const db = createClient(Deno.env.get('SUPABASE_URL')!, serverKey(), { auth: { persistSession: false } });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Waiting = {
  id: string;
  weeks: number;
  updated_at: string;
  notified_at: string | null;
  reminded_at: string | null;
  review_note: string | null;
  name: string | null;
  change: string | null;
};

/** Today's REMINDER_HOUR in Mexico City, as a time. */
export function reminderTime(now: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offset = localAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  return Date.UTC(parts.year, parts.month - 1, parts.day, REMINDER_HOUR) - offset;
}

/** What each waiting plan needs now: its first email, today's reminder, or nothing. */
export function due(plans: Waiting[], now: Date): { fresh: Waiting[]; remind: Waiting[] } {
  const at = reminderTime(now);
  const fresh = plans.filter((p) => !p.notified_at);
  const remind = plans.filter((p) => {
    if (!p.notified_at) return false;
    const last = Date.parse(p.reminded_at ?? p.notified_at);
    return now.getTime() >= at && last < at && now.getTime() - last >= MIN_GAP_MS;
  });
  return { fresh, remind };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const LENGTH: Record<number, string> = { 1: '1 semana', 2: '2 semanas', 4: '1 mes' };

function waitingFor(p: Waiting, now: Date): string {
  const hours = Math.floor((now.getTime() - Date.parse(p.updated_at)) / 3600_000);
  if (hours < 1) return 'recién llegado';
  if (hours < 24) return `esperando ${hours} h`;
  const days = Math.floor(hours / 24);
  return `esperando ${days} ${days === 1 ? 'día' : 'días'}`;
}

function describe(p: Waiting, now: Date): string {
  const who = p.name?.trim() || 'Un atleta';
  const what = p.change ? 'cambio pedido en el chat' : p.review_note ? 'reescrito con tu nota' : `plan de ${LENGTH[p.weeks] ?? `${p.weeks} semanas`}`;
  return `${who} · ${what} · ${waitingFor(p, now)}`;
}

export function email(all: Waiting[], fresh: Waiting[], now: Date): { subject: string; text: string; html: string } {
  const subject =
    fresh.length === 1 && all.length === 1
      ? `Plan nuevo por revisar: ${fresh[0].name?.trim() || 'un atleta'}`
      : fresh.length
        ? `${fresh.length === 1 ? '1 plan nuevo' : `${fresh.length} planes nuevos`} por revisar (${all.length} en total)`
        : `Tienes ${all.length === 1 ? '1 plan' : `${all.length} planes`} por revisar`;
  const intro = fresh.length
    ? 'El coach terminó un plan y está esperando tu revisión antes de que el atleta lo vea.'
    : 'Estos planes siguen esperando tu revisión. El atleta no los ve hasta que los apruebes.';
  const lines = all.map((p) => `${fresh.includes(p) ? '🆕 ' : ''}${describe(p, now)}`);
  const text = `${intro}\n\n${lines.map((l) => `• ${l}`).join('\n')}\n\nRevísalos en SadBarz → Inicio → Planes por revisar:\n${APP_URL}`;
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.5;color:#111">
<p>${esc(intro)}</p>
<ul style="padding-left:18px">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
<p><a href="${APP_URL}" style="display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Revisar en SadBarz</a></p>
<p style="color:#666;font-size:13px">En la app: Inicio → Planes por revisar. Recibes un correo cuando llega un plan y un recordatorio a las 9 AM mientras haya planes esperando.</p>
</div>`;
  return { subject, text, html };
}

async function recipients(): Promise<string[]> {
  const fixed = (Deno.env.get('PLAN_REMINDERS_TO') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (fixed.length) return fixed;
  const { data, error } = await db.rpc('admin_emails');
  if (error) throw new Error(`admin_emails: ${error.message}`);
  return ((data ?? []) as { email: string | null }[]).map((r) => r.email ?? '').filter(Boolean);
}

Deno.serve(async (_req) => {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) {
    console.error('plan-reminders: RESEND_API_KEY is not set');
    return json({ error: 'setup' }, 500);
  }

  const { data, error } = await db
    .from('coach_plans')
    .select('id, weeks, updated_at, notified_at, reminded_at, review_note, name:input->athlete->>name, change:input->change->>note')
    .eq('status', 'review')
    .order('updated_at', { ascending: true })
    .limit(100);
  if (error) {
    console.error('plan-reminders: reading plans', error.message);
    return json({ error: 'db' }, 500);
  }
  const all = (data ?? []) as Waiting[];
  const now = new Date();
  const { fresh, remind } = due(all, now);
  if (!fresh.length && !remind.length) return json({ sent: 0 });

  const to = await recipients().catch((e) => {
    console.error('plan-reminders:', e);
    return [] as string[];
  });
  if (!to.length) {
    console.error('plan-reminders: nobody to send to (no admin email, no PLAN_REMINDERS_TO)');
    return json({ error: 'setup' }, 500);
  }

  const message = email(all, fresh, now);
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: Deno.env.get('PLAN_REMINDERS_FROM') || 'SadBarz <onboarding@resend.dev>', to, ...message }),
  }).catch((e) => {
    console.error('plan-reminders: Resend', e);
    return null;
  });
  if (!res?.ok) {
    if (res) console.error('plan-reminders: Resend', res.status, (await res.text().catch(() => '')).slice(0, 300));
    return json({ error: 'email' }, 502);
  }

  const stamp = now.toISOString();
  for (const p of fresh) await db.from('coach_plans').update({ notified_at: stamp, reminded_at: stamp }).eq('id', p.id);
  for (const p of remind) await db.from('coach_plans').update({ reminded_at: stamp }).eq('id', p.id);
  console.log('plan-reminders: sent', { fresh: fresh.length, remind: remind.length, to: to.length });
  return json({ sent: fresh.length + remind.length });
});
