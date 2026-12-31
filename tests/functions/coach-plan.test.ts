// coach-plan, run with a fake database and a fake Claude: who can ask, one plan at a time, the daily limit,
// a plan from the request to "waiting for review", and translating a plan's text.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { claude, textMessage } from '../fakes/anthropic';
import { call, settle, setupDeno } from '../fakes/deno';
import { fake } from '../fakes/supabase';

const EXERCISES = [
  { id: 'ex_pull', name: 'Pull ups', kind: 'reps', category: 'pull' },
  { id: 'ex_fondos', name: 'Fondos', kind: 'reps', category: 'push' },
  { id: 'ex_push', name: 'Push ups', kind: 'reps', category: 'push' },
  { id: 'ex_sentadilla', name: 'Sentadillas', kind: 'reps', category: 'legs' },
  { id: 'ex_dead_hang', name: 'Dead hang', kind: 'hold', category: 'pull' },
];
const PROFILE = { goal: 'strength', level: 'intermediate', trainingDays: [0, 2, 4], sessionMin: 60 };
const ASK = { weeks: 4, today: '2026-11-19', language: 'es', exercises: EXERCISES };

const day = (n: number, name: string) => ({
  day: n,
  name,
  note: 'A tu ritmo.',
  blocks: [
    { title: 'Calentamiento', format: 'circuit', items: [{ exerciseId: 'ex_push', reps: 10 }], rows: [], rounds: 2 },
    { title: 'Fuerza', format: 'sets', items: [], rows: [{ sets: 4, restSec: 120, items: [{ exerciseId: 'ex_pull', reps: 6, weightKg: 10 }] }], rounds: 1 },
  ],
});
const PLAN = { summary: 'Fuerza con lastre.', progression: 'Sube 1 rep por semana.', days: [day(0, 'Lunes · Fuerza'), day(2, 'Miércoles · Volumen'), day(4, 'Viernes · Full body')] };

beforeAll(async () => {
  setupDeno({ ANTHROPIC_API_KEY: 'test' });
  await import('../../supabase/functions/coach-plan/index.ts');
});

beforeEach(() => {
  fake.reset();
  claude.reset();
  fake.users['athlete-jwt'] = { id: 'u1', app_metadata: { plan: 'pro' }, user_metadata: { name: 'Uzi', profile: PROFILE } };
  fake.users['free-jwt'] = { id: 'u2', app_metadata: { plan: 'free' }, user_metadata: { profile: PROFILE } };
});

describe('who can ask', () => {
  it('needs a session', async () => {
    expect((await call(ASK, 'nobody')).status).toBe(401);
  });

  it('is for Pro athletes only', async () => {
    expect(await call(ASK, 'free-jwt')).toEqual({ status: 403, json: { error: 'pro' } });
  });

  it('needs the athlete profile and enough exercises', async () => {
    fake.users['athlete-jwt'].user_metadata = {};
    expect((await call(ASK)).json).toEqual({ error: 'profile' });
    expect((await call({ ...ASK, exercises: EXERCISES.slice(0, 3) })).json).toEqual({ error: 'exercises' });
  });
});

describe('a new plan', () => {
  it('goes from writing to waiting for review', async () => {
    // Claude answers only when the test says so, to see the plan while it's being written.
    let finish = () => {};
    claude.answer = () => new Promise((done) => (finish = () => done(textMessage(JSON.stringify(PLAN)))));
    const res = await call(ASK);
    expect(res.status).toBe(202);
    expect(res.json.status).toBe('writing');
    expect(fake.tables.coach_plans[0]).toMatchObject({ user_id: 'u1', status: 'writing', weeks: 4, start_date: '2026-11-19' });

    finish();
    await settle();
    const row = fake.tables.coach_plans[0] as { status: string; plan: { summary: string; days: { day: number; routine: { name: string; blocks: unknown[] } }[] } };
    expect(row.status).toBe('review');
    expect(row.plan.summary).toBe('Fuerza con lastre.');
    expect(row.plan.days.map((d) => [d.day, d.routine.name])).toEqual([
      [0, 'Lunes · Fuerza'],
      [2, 'Miércoles · Volumen'],
      [4, 'Viernes · Full body'],
    ]);
    expect(row.plan.days[0].routine.blocks).toHaveLength(2);
  });

  it('tells Claude the language, the training days and the exercises it may use', async () => {
    claude.answer = () => textMessage(JSON.stringify(PLAN));
    await call({ ...ASK, language: 'en' });
    await settle();
    const ask = JSON.stringify(claude.calls[0]);
    expect(ask).toContain('Write the routines in English');
    expect(ask).toContain('one routine for each training day (0, 2, 4)');
    expect(ask).toContain('ex_dead_hang');
  });

  it('fails the plan when Claude leaves a training day out', async () => {
    claude.answer = () => textMessage(JSON.stringify({ ...PLAN, days: PLAN.days.slice(0, 2) }));
    await call(ASK);
    await settle();
    expect(fake.tables.coach_plans[0]).toMatchObject({ status: 'failed' });
    expect(String(fake.tables.coach_plans[0].error)).toContain('2 usable days, expected 3');
  });

  it('fails the plan when Claude refuses', async () => {
    claude.answer = () => textMessage('', 'refusal');
    await call(ASK);
    await settle();
    expect(fake.tables.coach_plans[0]).toMatchObject({ status: 'failed', error: 'stop_reason refusal' });
  });
});

describe('weekly progression', () => {
  it('keeps the weekly steps and deload weeks the app applies, only where they fit', async () => {
    const strength = {
      title: 'Fuerza',
      format: 'sets',
      items: [],
      rows: [{ sets: 4, restSec: 120, items: [{ exerciseId: 'ex_pull', reps: 6, weightKg: 10, weekly: { kg: 2.5, reps: 9, seconds: 3 } }, { exerciseId: 'ex_fondos', reps: 8, weekly: { kg: 2.5 } }] }],
      rounds: 1,
    };
    const emom = { title: 'EMOM', format: 'emom', items: [{ exerciseId: 'ex_push', reps: 10, weekly: { reps: 1 } }], rows: [], rounds: 10, weeklyRounds: 1 };
    const amrap = { title: 'AMRAP', format: 'amrap', items: [{ exerciseId: 'ex_sentadilla', reps: 15 }], rows: [], rounds: 1, capSec: 600, weeklyRounds: 1 };
    const days = PLAN.days.map((d, i) => (i === 0 ? { ...d, blocks: [d.blocks[0], strength, emom, amrap] } : d));
    claude.answer = () => textMessage(JSON.stringify({ ...PLAN, days, deloadWeeks: [4, 4, 9] }));
    await call(ASK);
    await settle();
    const row = fake.tables.coach_plans[0] as { status: string; plan: { deloadWeeks: number[]; days: { routine: { blocks: Record<string, unknown>[] } }[] } };
    expect(row.status).toBe('review');
    expect(row.plan.deloadWeeks).toEqual([4]);
    const [, sets, em, am] = row.plan.days[0].routine.blocks as { rows: { items: Record<string, unknown>[] }[]; items: Record<string, unknown>[]; weeklyRounds?: number }[];
    // +kg only with added weight, reps capped at 3, no seconds on a reps target.
    expect(sets.rows[0].items[0].weekly).toEqual({ kg: 2.5, reps: 3 });
    expect(sets.rows[0].items[1].weekly).toBeUndefined();
    expect(em.items[0].weekly).toEqual({ reps: 1 });
    expect(em.weeklyRounds).toBe(1);
    expect(am.weeklyRounds).toBeUndefined();
    expect(JSON.stringify(claude.calls[0])).toContain('The app applies it by itself');
  });
});

describe('weekly steps for a plan written before them', () => {
  const old = () => ({
    summary: 'Fuerza.',
    progression: 'Cada semana +2.5 kg en las dominadas con lastre y una ronda más en el EMOM.',
    days: [
      {
        day: 0,
        routine: {
          id: 'rt_1',
          name: 'Lunes · Fuerza',
          blocks: [
            { id: 'b0', title: 'Calentamiento', format: 'circuit', items: [{ id: 'i0', exerciseId: 'ex_push', reps: 10 }], rows: [], rounds: 2 },
            { id: 'b1', title: 'Fuerza', format: 'sets', items: [], rows: [{ id: 'r1', sets: 4, restSec: 120, items: [{ id: 'i1', exerciseId: 'ex_pull', reps: 6, weightKg: 10 }] }], rounds: 1 },
            { id: 'b2', title: 'EMOM', format: 'emom', items: [{ id: 'i2', exerciseId: 'ex_fondos', reps: 10 }], rows: [], rounds: 10 },
          ],
        },
      },
    ],
  });
  beforeEach(() => {
    fake.tables.coach_plans = [{ id: 'p-old', user_id: 'u1', status: 'approved', weeks: 4, plan: old(), approved_plan: null, input: { exercises: EXERCISES } }];
  });
  const shown = () => (fake.tables.coach_plans[0] as { plan: Record<string, unknown> & { days: { routine: { blocks: { rows: { items: Record<string, unknown>[] }[]; items: Record<string, unknown>[]; weeklyRounds?: number }[] } }[] } }).plan;

  it("reads the plan's progression sentence into steps, once", async () => {
    claude.answer = () => textMessage(JSON.stringify({ items: [{ ref: 'd0.b1.i0', kg: 2.5 }, { ref: 'd0.b0.i0', kg: 2.5 }], blocks: [{ ref: 'd0.b2', rounds: 1 }], deloadWeeks: [] }));
    expect((await call({ addSteps: 'p-old' })).json).toEqual({ added: 1 });
    const plan = shown();
    expect(plan.stepsAdded).toBe(true);
    expect(plan.days[0].routine.blocks[1].rows[0].items[0].weekly).toEqual({ kg: 2.5 });
    expect(plan.days[0].routine.blocks[0].items[0].weekly).toBeUndefined(); // no added weight there
    expect(plan.days[0].routine.blocks[2].weeklyRounds).toBe(1);
    expect(JSON.stringify(claude.calls[0])).toContain('d0.b1.i0 | Pull ups 6 reps +10kg');
    // Asked again: nothing changes and Claude isn't called.
    expect((await call({ addSteps: 'p-old' })).json).toEqual({ added: 0 });
    expect(claude.calls).toHaveLength(1);
  });

  it("writes the steps in Uzi's edited version when there is one", async () => {
    (fake.tables.coach_plans[0] as Record<string, unknown>).approved_plan = old();
    claude.answer = () => textMessage(JSON.stringify({ items: [{ ref: 'd0.b1.i0', kg: 2.5 }], blocks: [], deloadWeeks: [] }));
    await call({ addSteps: 'p-old' });
    const row = fake.tables.coach_plans[0] as { plan: { stepsAdded?: boolean }; approved_plan: { stepsAdded?: boolean } };
    expect(row.approved_plan.stepsAdded).toBe(true);
    expect(row.plan.stepsAdded).toBeUndefined();
  });

  it("is only for the athlete's own approved plan", async () => {
    fake.users['other-jwt'] = { id: 'u3', app_metadata: { plan: 'pro' }, user_metadata: { profile: PROFILE } };
    expect((await call({ addSteps: 'p-old' }, 'other-jwt')).status).toBe(404);
    (fake.tables.coach_plans[0] as Record<string, unknown>).status = 'review';
    expect((await call({ addSteps: 'p-old' })).status).toBe(409);
    expect(claude.calls).toHaveLength(0);
  });
});

describe('one plan at a time', () => {
  it('answers with the plan already waiting for review instead of writing another', async () => {
    fake.tables.coach_plans = [{ id: 'p-old', user_id: 'u1', status: 'review', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }];
    expect(await call(ASK)).toEqual({ status: 200, json: { id: 'p-old', status: 'review' } });
    expect(claude.calls).toHaveLength(0);
  });

  it('gives up on a plan stuck writing and starts a new one', async () => {
    const old = new Date(Date.now() - 60 * 60_000).toISOString();
    fake.tables.coach_plans = [{ id: 'p-stuck', user_id: 'u1', status: 'writing', input: {}, created_at: old, updated_at: old }];
    claude.answer = () => textMessage(JSON.stringify(PLAN));
    const res = await call(ASK);
    expect(res.status).toBe(202);
    expect(fake.tables.coach_plans.find((r) => r.id === 'p-stuck')).toMatchObject({ status: 'failed', error: 'timed out' });
    await settle();
  });

  it('allows 3 plans a day, not counting failed ones', async () => {
    const recent = new Date(Date.now() - 3600_000).toISOString();
    const row = (id: string, status: string) => ({ id, user_id: 'u1', status, created_at: recent, updated_at: recent });
    fake.tables.coach_plans = [row('a', 'approved'), row('b', 'approved'), row('c', 'failed')];
    claude.answer = () => textMessage(JSON.stringify(PLAN));
    expect((await call(ASK)).status).toBe(202);
    await settle();
    fake.tables.coach_plans.forEach((r) => (r.status = 'approved'));
    expect(await call(ASK)).toEqual({ status: 429, json: { error: 'limit' } });
  });
});

describe('translating a plan', () => {
  const translated = (params: Record<string, unknown>) => {
    // Answers "EN: <text>" for each numbered text it was sent.
    const content = String((params.messages as { content: string }[])[0].content);
    const texts = content.split('\n').slice(1).map((line, i) => ({ n: i + 1, text: `EN: ${JSON.parse(line.replace(/^\d+\.\s/, ''))}` }));
    return textMessage(JSON.stringify({ texts }));
  };

  it('translates what it has not seen and keeps it for everyone', async () => {
    claude.answer = translated;
    const res = await call({ translate: ['Calentamiento', 'Fondos', 'Calentamiento', ''], language: 'en' });
    expect(res.json).toEqual({ map: { Calentamiento: 'EN: Calentamiento', Fondos: 'EN: Fondos' } });
    expect(claude.calls).toHaveLength(1);
    expect(claude.calls[0].model).toBe('claude-haiku-5-5');
    expect(fake.tables.text_translations).toEqual([
      expect.objectContaining({ language: 'en', source: 'Calentamiento', text: 'EN: Calentamiento' }),
      expect.objectContaining({ language: 'en', source: 'Fondos', text: 'EN: Fondos' }),
    ]);
  });

  it('uses what was translated before without asking Claude', async () => {
    fake.tables.text_translations = [{ language: 'en', source: 'Fondos', text: 'Dips' }];
    const res = await call({ translate: ['Fondos'], language: 'en' });
    expect(res.json).toEqual({ map: { Fondos: 'Dips' } });
    expect(claude.calls).toHaveLength(0);
  });

  it('still translates before the translations table exists', async () => {
    fake.missing.add('text_translations');
    claude.answer = translated;
    expect((await call({ translate: ['Pierna'], language: 'en' })).json).toEqual({ map: { Pierna: 'EN: Pierna' } });
  });

  it('answers with what it has when Claude fails', async () => {
    fake.tables.text_translations = [{ language: 'es', source: 'Legs', text: 'Pierna' }];
    claude.answer = () => {
      throw new Error('overloaded');
    };
    expect((await call({ translate: ['Legs', 'Abs'], language: 'es' })).json).toEqual({ map: { Legs: 'Pierna' } });
  });

  it('is for Pro athletes only', async () => {
    expect((await call({ translate: ['Fondos'], language: 'en' }, 'free-jwt')).status).toBe(403);
  });
});

describe("each workout's heart rate", () => {
  it('gives the plan writer what the watch measured in recent workouts', async () => {
    const startedAt = Date.now() - 2 * 86_400_000;
    const blocks = [{ title: 'Fuerza', format: 'sets', status: 'done', durationSec: 900, entries: [] }];
    fake.tables.user_data = [{ user_id: 'u1', data: { workouts: [{ id: 'wo_1', startedAt, finishedAt: startedAt + 3_000_000, routineName: 'Lunes', blocks }] } }];
    fake.tables.workout_heart = [
      {
        user_id: 'u1',
        workout_id: 'wo_1',
        started_at: new Date(startedAt).toISOString(),
        calories: null,
        summary: { avg: 140, max: 176, coverage: 0.6, maxHr: 188, zones: [60, 60, 60, 60, 0], peak: { b: 0, n: 4 }, blocks: [], rests: [{ b: 0, n: 1, from: 160, at60: 140, drop: 20 }] },
      },
    ];
    claude.answer = () => textMessage(JSON.stringify(PLAN));
    await call(ASK);
    await settle();
    const ask = JSON.stringify(claude.calls[0]);
    expect(ask).toContain('avg 140, max 176 bpm (peak: Fuerza set 4); minutes in zones of max HR 188: Z1 1, Z2 1, Z3 1, Z4 1, Z5 0; drop 1 min into each rest: after Fuerza set 1 160->140 (-20); the watch had heart rate for only 60% of it');
    expect(ask).toContain('heart in a workout of recentWorkouts is what their watch measured during it');
  });
});

describe('learning from each athlete', () => {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
  const routine = (reps: number) => ({
    id: 'rt_1',
    name: 'Lunes · Fuerza',
    blocks: [{ title: 'Fuerza', format: 'sets', items: [], rows: [{ sets: 4, restSec: 120, items: [{ exerciseId: 'ex_pull', reps, weightKg: 10 }] }], rounds: 1 }],
  });
  const saved = (reps: number, learned?: string) => ({ summary: 'Fuerza con lastre.', progression: 'Sube 1 rep.', ...(learned ? { learned } : {}), days: [{ day: 0, routine: routine(reps) }] });

  beforeEach(() => {
    const startedAt = ago(5).getTime();
    fake.tables.coach_plans = [
      {
        id: 'p-prev',
        user_id: 'u1',
        status: 'approved',
        weeks: 2,
        start_date: ago(14).toISOString().slice(0, 10),
        created_at: ago(15).toISOString(),
        updated_at: ago(15).toISOString(),
        input: {},
        plan: saved(6, '- Aguanta bien 4 series pesadas.'),
        approved_plan: saved(5),
        review_note: null,
      },
    ];
    fake.tables.user_data = [
      {
        user_id: 'u1',
        data: {
          workouts: [
            {
              id: 'wo_1',
              startedAt,
              finishedAt: startedAt + 3_600_000,
              routineId: 'plan_p-prev_0',
              routineName: 'Lunes · Fuerza',
              blocks: [{ title: 'Fuerza', format: 'sets', status: 'done', durationSec: 900, entries: [], feel: 'hard', note: 'me molestó el hombro' }],
            },
          ],
        },
      },
    ];
  });

  it('writes plans with Opus 5.6', async () => {
    claude.answer = () => textMessage(JSON.stringify(PLAN));
    await call({ ...ASK, checkIn: { lastPlan: 'hard', note: 'Muy pesado' } });
    await settle();
    expect(claude.calls[0].model).toBe('claude-opus-5-6');
  });

  it('gives the coach how the last plan went, what Uzi changed in it and what works for the athlete', async () => {
    claude.answer = () => textMessage(JSON.stringify(PLAN));
    await call(ASK);
    await settle();
    const row = fake.tables.coach_plans.find((r) => r.id !== 'p-prev') as { input: Record<string, unknown> };
    const history = row.input.planHistory as Record<string, unknown>[];
    expect(history).toHaveLength(1);
    expect(history[0].results).toEqual([{ day: 'Lunes · Fuerza', done: '1/2', blocksDone: '1/1', feel: { hard: 1 }, notes: ['Fuerza: me molestó el hombro'] }]);
    expect(history[0].uziChanged).toEqual([
      'Lunes · Fuerza: Fuerza · sets 4x [Pull ups 6 +10kg] rest 120s -> Fuerza · sets 4x [Pull ups 5 +10kg] rest 120s',
    ]);
    expect(row.input.whatWorks).toBe('- Aguanta bien 4 series pesadas.');
    expect(row.input.longTerm).toEqual([expect.objectContaining({ sessions: 1, minutes: 60, blocksDone: '1/1' })]);
    expect(JSON.stringify(claude.calls[0])).toContain('Start the summary with a short review of the last plan');
  });

  it('keeps what the coach learned about the athlete with the new plan', async () => {
    claude.answer = () => textMessage(JSON.stringify({ ...PLAN, learned: '- Menos volumen de jalón: el hombro.' }));
    await call(ASK);
    await settle();
    const row = fake.tables.coach_plans.find((r) => r.id !== 'p-prev') as { status: string; plan: { learned: string } };
    expect(row.status).toBe('review');
    expect(row.plan.learned).toBe('- Menos volumen de jalón: el hombro.');
  });

  it('asks again once when the answer does not fit the plan shape', async () => {
    let n = 0;
    claude.answer = () => (++n === 1 ? textMessage('', 'schema_enforcement_failed') : textMessage(JSON.stringify(PLAN)));
    await call(ASK);
    await settle();
    expect(claude.calls).toHaveLength(2);
    expect(fake.tables.coach_plans.find((r) => r.id !== 'p-prev')).toMatchObject({ status: 'review' });
  });

  it('fails the plan when it still does not fit', async () => {
    claude.answer = () => textMessage('', 'schema_enforcement_failed');
    await call(ASK);
    await settle();
    expect(claude.calls).toHaveLength(2);
    expect(fake.tables.coach_plans.find((r) => r.id !== 'p-prev')).toMatchObject({ status: 'failed', error: 'stop_reason schema_enforcement_failed' });
  });
});
