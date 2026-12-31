// plan-reminders, run with a fake database and a fake Resend: the first email when a plan reaches review,
// the 9 AM (Mexico City) daily reminder while it waits, and never the same email twice.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { call, edge, setupDeno } from '../fakes/deno';
import { fake } from '../fakes/supabase';

type Sent = { from: string; to: string[]; subject: string; text: string; html: string };
let sent: Sent[] = [];
let resendStatus = 200;
let mod: typeof import('../../supabase/functions/plan-reminders/index.ts');

// Mexico City is UTC-6: 9 AM there is 15:00 UTC.
const at = (iso: string) => vi.setSystemTime(new Date(iso));

const plan = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  user_id: `u-${id}`,
  status: 'review',
  weeks: 2,
  updated_at: '2026-12-29T14:00:00.000Z',
  notified_at: null,
  reminded_at: null,
  review_note: null,
  input: { athlete: { name: `Atleta ${id}` } },
  ...fields,
});

beforeAll(async () => {
  setupDeno({ RESEND_API_KEY: 're_test' });
  mod = await import('../../supabase/functions/plan-reminders/index.ts');
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-12-29T16:00:00.000Z');
  fake.reset();
  edge.env.RESEND_API_KEY = 're_test';
  delete edge.env.PLAN_REMINDERS_TO;
  fake.rpcs.admin_emails = () => [{ email: 'uzi@example.com' }];
  sent = [];
  resendStatus = 200;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    expect(String(input)).toBe('https://api.resend.com/emails');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer re_test');
    if (resendStatus !== 200) return new Response('{"message":"nope"}', { status: resendStatus });
    sent.push(JSON.parse(String(init?.body)) as Sent);
    return new Response('{"id":"e1"}', { status: 200 });
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a new plan', () => {
  it('emails the admins once, then nothing until the next reminder', async () => {
    fake.tables.coach_plans = [plan('p1')];
    expect(await call({})).toEqual({ status: 200, json: { sent: 1 } });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(['uzi@example.com']);
    expect(sent[0].from).toBe('SadBarz <onboarding@resend.dev>');
    expect(sent[0].subject).toBe('Plan nuevo por revisar: Atleta p1');
    expect(sent[0].text).toContain('Atleta p1 · plan de 2 semanas · esperando 2 h');
    expect(sent[0].text).toContain('https://sadbarz.com');
    expect(fake.tables.coach_plans[0].notified_at).toBe('2026-12-29T16:00:00.000Z');

    at('2026-12-29T16:15:00.000Z');
    expect(await call({})).toEqual({ status: 200, json: { sent: 0 } });
    expect(sent).toHaveLength(1);
  });

  it('says when the plan is a change from the chat or a rewrite after a note', async () => {
    fake.tables.coach_plans = [
      plan('p1', { input: { athlete: { name: 'Ana' }, change: { note: 'menos pierna' } } }),
      plan('p2', { review_note: 'más tubos' }),
    ];
    await call({});
    expect(sent[0].subject).toBe('2 planes nuevos por revisar (2 en total)');
    expect(sent[0].text).toContain('Ana · cambio pedido en el chat');
    expect(sent[0].text).toContain('Atleta p2 · reescrito con tu nota');
  });

  it('only counts plans waiting for review', async () => {
    fake.tables.coach_plans = [plan('p1', { status: 'approved' }), plan('p2', { status: 'writing' }), plan('p3', { status: 'returned' })];
    expect(await call({})).toEqual({ status: 200, json: { sent: 0 } });
    expect(sent).toEqual([]);
  });

  it('escapes the athlete’s name in the email', async () => {
    fake.tables.coach_plans = [plan('p1', { input: { athlete: { name: '<b>Eve</b>' } } })];
    await call({});
    expect(sent[0].html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(sent[0].html).not.toContain('<b>Eve</b>');
  });
});

describe('the daily reminder', () => {
  it('goes at 9 AM Mexico City time, once a day, while the plan waits', async () => {
    fake.tables.coach_plans = [plan('p1', { notified_at: '2026-12-29T16:00:00.000Z', reminded_at: '2026-12-29T16:00:00.000Z' })];

    at('2026-12-30T14:45:00.000Z'); // 8:45 AM there
    expect((await call({})).json).toEqual({ sent: 0 });

    at('2026-12-30T15:00:00.000Z'); // 9:00 AM
    expect((await call({})).json).toEqual({ sent: 1 });
    expect(sent[0].subject).toBe('Tienes 1 plan por revisar');
    expect(sent[0].text).toContain('esperando 1 día');

    at('2026-12-30T20:00:00.000Z');
    expect((await call({})).json).toEqual({ sent: 0 });

    at('2026-12-31T15:10:00.000Z');
    expect((await call({})).json).toEqual({ sent: 1 });
    expect(sent).toHaveLength(2);
  });

  it('waits for the next day when the first email went out just before 9', async () => {
    fake.tables.coach_plans = [plan('p1', { notified_at: '2026-12-30T14:50:00.000Z', reminded_at: '2026-12-30T14:50:00.000Z' })];
    at('2026-12-30T15:00:00.000Z');
    expect((await call({})).json).toEqual({ sent: 0 });
  });

  it('lists every waiting plan in one email, new ones too', async () => {
    fake.tables.coach_plans = [plan('old', { notified_at: '2026-12-28T16:00:00.000Z', reminded_at: '2026-12-28T16:00:00.000Z' }), plan('new')];
    expect((await call({})).json).toEqual({ sent: 2 });
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe('1 plan nuevo por revisar (2 en total)');
    expect(sent[0].text).toContain('🆕 Atleta new');
    expect(sent[0].text).toContain('• Atleta old');
  });
});

describe('setup and failures', () => {
  it('sends to PLAN_REMINDERS_TO when it is set', async () => {
    edge.env.PLAN_REMINDERS_TO = 'a@example.com, b@example.com';
    fake.tables.coach_plans = [plan('p1')];
    await call({});
    expect(sent[0].to).toEqual(['a@example.com', 'b@example.com']);
  });

  it('needs the Resend key', async () => {
    delete edge.env.RESEND_API_KEY;
    fake.tables.coach_plans = [plan('p1')];
    expect(await call({})).toEqual({ status: 500, json: { error: 'setup' } });
  });

  it('needs someone to send to', async () => {
    fake.rpcs.admin_emails = () => [];
    fake.tables.coach_plans = [plan('p1')];
    expect(await call({})).toEqual({ status: 500, json: { error: 'setup' } });
    expect(fake.tables.coach_plans[0].notified_at).toBeNull();
  });

  it('tries again next time when Resend refuses the email', async () => {
    fake.tables.coach_plans = [plan('p1')];
    resendStatus = 422;
    expect(await call({})).toEqual({ status: 502, json: { error: 'email' } });
    expect(fake.tables.coach_plans[0].notified_at).toBeNull();
    resendStatus = 200;
    expect((await call({})).json).toEqual({ sent: 1 });
  });
});

describe('reminderTime', () => {
  it('is 9 AM in Mexico City on that day there', () => {
    expect(new Date(mod.reminderTime(new Date('2026-12-30T03:00:00Z'))).toISOString()).toBe('2026-12-29T15:00:00.000Z');
    expect(new Date(mod.reminderTime(new Date('2026-07-01T20:00:00Z'))).toISOString()).toBe('2026-07-01T15:00:00.000Z');
  });
});
