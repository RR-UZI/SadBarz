// coach-chat, run with a fake database and a fake Claude: who can chat, the daily limit, what the coach reads,
// the chat history it sends to Claude (a long history, coach messages in a row), its tools, Claude failing,
// and the check-in after new workouts.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { claude, textMessage, toolMessage } from '../fakes/anthropic';
import { call, setupDeno } from '../fakes/deno';
import { fake } from '../fakes/supabase';

const PROFILE = { goal: 'strength', level: 'intermediate', trainingDays: [1, 3, 5], sessionMin: 60, injuries: 'hombro izquierdo' };
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

function workout(daysAgo: number, reps = 8) {
  const startedAt = Date.now() - daysAgo * DAY;
  return {
    startedAt,
    finishedAt: startedAt + 50 * 60_000,
    routineName: 'Lunes · Fuerza',
    blocks: [{ title: 'Fuerza', format: 'sets', status: 'done', durationSec: 900, entries: [{ exerciseId: 'ex_pull', rounds: 4, reps }], feel: 'hard' }],
  };
}

/** Chat rows the way the app saved them, oldest first, a few minutes apart. */
function history(roles: ('user' | 'assistant')[], startMsAgo = 2 * DAY) {
  return roles.map((role, i) => ({
    id: `m${i}`,
    user_id: 'u1',
    role,
    content: `${role === 'user' ? 'Pregunta' : 'Respuesta'} ${i}`,
    proposal: null,
    created_at: iso(Date.now() - startMsAgo + i * 5 * 60_000),
  }));
}

type Turn = { role: string; content: unknown };

/** What the API requires of the messages: start with the athlete, take turns, nothing empty. */
function expectValidTurns(messages: Turn[]) {
  expect(messages.length).toBeGreaterThan(0);
  expect(messages[0].role).toBe('user');
  messages.forEach((m, i) => {
    if (i) expect(m.role, `turn ${i} repeats ${m.role}`).not.toBe(messages[i - 1].role);
    if (typeof m.content === 'string') expect(m.content.trim(), `turn ${i} is empty`).not.toBe('');
    else expect((m.content as unknown[]).length, `turn ${i} is empty`).toBeGreaterThan(0);
  });
  expect(messages[messages.length - 1].role).toBe('user');
}

const firstAsk = () => claude.calls[0] as { messages: Turn[]; system: { text: string }[]; tools: { name: string }[] };

beforeAll(async () => {
  setupDeno({ ANTHROPIC_API_KEY: 'test' });
  await import('../../supabase/functions/coach-chat/index.ts');
});

beforeEach(() => {
  fake.reset();
  claude.reset();
  fake.users['athlete-jwt'] = { id: 'u1', app_metadata: { plan: 'pro' }, user_metadata: { name: 'Uzi', profile: PROFILE } };
  fake.users['free-jwt'] = { id: 'u2', app_metadata: { plan: 'free' }, user_metadata: { profile: PROFILE } };
  fake.users['admin-jwt'] = { id: 'u3', app_metadata: { admin: true }, user_metadata: { profile: PROFILE } };
  fake.tables.user_data = [{ user_id: 'u1', data: { workouts: [workout(1)], exercises: [{ id: 'ex_pull', name: 'Dominadas' }] } }];
  claude.answer = () => textMessage('¡Qué onda! ¿Cómo te fue hoy?');
});

describe('who can chat', () => {
  it('needs a session', async () => {
    expect((await call({ message: 'hi' }, 'nobody')).status).toBe(401);
  });

  it('is for Pro athletes and admins', async () => {
    expect(await call({ message: 'hi' }, 'free-jwt')).toEqual({ status: 403, json: { error: 'pro' } });
    expect((await call({ message: 'hi' }, 'admin-jwt')).status).toBe(200);
  });

  it('turns away an empty or very long message without asking Claude', async () => {
    expect(await call({ message: '   ' })).toEqual({ status: 400, json: { error: 'empty' } });
    expect(await call({ message: 'x'.repeat(1001) })).toEqual({ status: 400, json: { error: 'long' } });
    expect(claude.calls).toHaveLength(0);
  });
});

describe('an answer', () => {
  it('answers "hi" and saves both messages', async () => {
    const res = await call({ message: 'hi' });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ reply: '¡Qué onda! ¿Cómo te fue hoy?', left: 29, proposal: null });
    expect(fake.tables.coach_messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'hi'],
      ['assistant', '¡Qué onda! ¿Cómo te fue hoy?'],
    ]);
    expect(res.json.id).toBe(fake.tables.coach_messages[1].id);
  });

  it('answers on Haiku with the calisthenics knowledge in the cached part, and no fallbacks', async () => {
    await call({ message: '¿Cómo saco el muscle up?' });
    const ask = claude.calls[0] as { model: string; fallbacks?: unknown; betas?: unknown; system: { text: string; cache_control?: unknown }[] };
    expect(ask.model).toBe('claude-haiku-5-5');
    expect(ask.fallbacks).toBeUndefined(); // Haiku has no server-side fallback
    expect(ask.betas).toBeUndefined();
    // The coach and its knowledge are one block, the same for every athlete, cached; the athlete comes after it.
    expect(ask.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(ask.system[0].text).toContain('## Your calisthenics knowledge');
    expect(ask.system[0].text).toContain('Muscle up (bar): prerequisites');
    expect(ask.system[0].text).not.toContain('The athlete: Uzi');
    expect(ask.system[1].text).toContain('The athlete: Uzi');
  });

  it('allows 30 messages a day, and admins have no limit', async () => {
    fake.tables.coach_messages = Array.from({ length: 30 }, (_, i) => ({ user_id: 'u1', role: 'user', content: `m${i}`, created_at: iso(Date.now() - HOUR) }));
    expect(await call({ message: 'hi' })).toEqual({ status: 429, json: { error: 'limit' } });

    fake.tables.coach_messages = fake.tables.coach_messages.map((m) => ({ ...m, created_at: iso(Date.now() - 2 * DAY) }));
    expect((await call({ message: 'hi' })).status).toBe(200);

    fake.tables.coach_messages.push(...Array.from({ length: 40 }, () => ({ user_id: 'u3', role: 'user', content: 'x', created_at: iso(Date.now()) })));
    expect((await call({ message: 'hi' }, 'admin-jwt')).json).toMatchObject({ left: null });
  });

  it('tells the coach who the athlete is: notes, answers, workouts, plan and watch', async () => {
    fake.tables.coach_notes = [{ user_id: 'u1', notes: '- Compite en Monterrey el 14 de diciembre' }];
    fake.tables.coach_plans = [
      { user_id: 'u1', status: 'approved', created_at: iso(Date.now() - DAY), plan: { summary: 'Fuerza', days: [{ day: 0, routine: { name: 'Lunes · Lastre', blocks: [{ title: 'Dominadas' }] } }] } },
    ];
    fake.tables.health_days = [{ user_id: 'u1', day: iso(Date.now() - DAY).slice(0, 10), sleep_min: 380, resting_hr: 58, hrv_ms: 41 }];
    await call({ message: 'hi' });
    const about = firstAsk().system[1].text;
    expect(about).toContain('Compite en Monterrey');
    expect(about).toContain('hombro izquierdo');
    expect(about).toContain('4x8 Dominadas');
    expect(about).toContain('lunes: Lunes · Lastre (Dominadas)');
    expect(about).toContain('"sleepMin":380');
    // With a plan, the coach may propose a change to it.
    expect(firstAsk().tools.map((t) => t.name)).toEqual(['remember', 'propose_plan_change']);
  });

  it("doesn't offer plan changes without a plan, and says when there's no watch", async () => {
    await call({ message: 'hi' });
    expect(firstAsk().tools.map((t) => t.name)).toEqual(['remember']);
    expect(firstAsk().system[1].text).toContain('No watch connected');
  });
});

describe('the chat history Claude reads', () => {
  it('sends the last 16 messages of a long chat, in order, ending with the new one', async () => {
    fake.tables.coach_messages = history(Array.from({ length: 60 }, (_, i) => (i % 2 ? 'assistant' : 'user')));
    await call({ message: 'hi' });
    const turns = firstAsk().messages;
    expectValidTurns(turns);
    expect(turns).toHaveLength(17);
    expect(turns[0].content).toBe('Pregunta 44');
    expect(turns[15].content).toBe('Respuesta 59');
    expect(turns[16].content).toBe('hi');
  });

  it('skips coach messages at the start and joins two in a row', async () => {
    // A check-in message opens the window, and two check-ins came one after another.
    fake.tables.coach_messages = history(['assistant', 'user', 'assistant', 'assistant', 'assistant']);
    await call({ message: 'hi' });
    const turns = firstAsk().messages;
    expectValidTurns(turns);
    expect(turns.map((t) => t.role)).toEqual(['user', 'assistant', 'user']);
    expect(turns[1].content).toBe('Respuesta 2\n\nRespuesta 3\n\nRespuesta 4');
  });

  it('works when the only earlier messages are from the coach', async () => {
    fake.tables.coach_messages = history(['assistant', 'assistant']);
    await call({ message: 'hi' });
    expectValidTurns(firstAsk().messages);
    expect(firstAsk().messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('joins the new message to an earlier one that never got an answer', async () => {
    fake.tables.coach_messages = history(['user', 'assistant', 'user']);
    await call({ message: 'hi' });
    const turns = firstAsk().messages;
    expectValidTurns(turns);
    expect(turns[2].content).toBe('Pregunta 2\n\nhi');
  });

  it('notes a plan change the coach already proposed', async () => {
    const rows = history(['user', 'assistant']);
    rows[1].proposal = { summary: 'Menos muscle ups', change: 'x', planId: 'p1' } as never;
    fake.tables.coach_messages = rows;
    await call({ message: 'hi' });
    expect(firstAsk().messages[1].content).toContain('[Plan change proposed: Menos muscle ups (the athlete sent it to Uzi)]');
  });

  it('keeps turns valid with a long, messy chat (random coach and athlete messages)', async () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let run = 0; run < 25; run++) {
      claude.reset();
      claude.answer = () => textMessage('ok');
      fake.tables.coach_messages = history(Array.from({ length: 5 + Math.floor(random() * 40) }, () => (random() < 0.5 ? 'user' : 'assistant')));
      expect((await call({ message: 'hi' })).status).toBe(200);
      expectValidTurns(firstAsk().messages);
    }
  });
});

describe('tools', () => {
  it('saves what the coach chose to remember at the end of its notes', async () => {
    fake.tables.coach_notes = [{ user_id: 'u1', notes: '- Entrena en la mañana' }];
    claude.answer = () => ({ ...toolMessage('Va, lo tengo en cuenta.', [{ name: 'remember', input: { note: 'Le duele el hombro en fondos' } }]), stop_reason: 'end_turn' });
    expect((await call({ message: 'me duele el hombro' })).json.reply).toBe('Va, lo tengo en cuenta.');
    expect(fake.tables.coach_notes[0].notes).toMatch(/^- Entrena en la mañana\n- \d{4}-\d{2}-\d{2}: Le duele el hombro en fondos$/);
  });

  it('goes on to write the answer when it calls a tool first', async () => {
    fake.tables.coach_plans = [{ user_id: 'u1', status: 'approved', created_at: iso(Date.now()), plan: { days: [{ day: 1, routine: { name: 'Lunes', blocks: [] } }] } }];
    const answers = [
      toolMessage('', [{ name: 'propose_plan_change', input: { summary: 'Lunes más ligero', change: 'Bajar muscle ups', details: ['Lunes · Bloque 2: muscle ups 10 → 6'] } }]),
      textMessage('Te propongo bajar los muscle ups del lunes.'),
    ];
    claude.answer = () => answers.shift()!;
    const res = await call({ message: 'el lunes es mucho' });
    expect(res.json).toMatchObject({
      reply: 'Te propongo bajar los muscle ups del lunes.',
      proposal: { summary: 'Lunes más ligero', change: 'Bajar muscle ups', details: ['Lunes · Bloque 2: muscle ups 10 → 6'] },
    });
    const second = claude.calls[1] as { messages: Turn[] };
    expect(second.messages.at(-1)).toMatchObject({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] });
  });
});

describe('when Claude fails', () => {
  it('answers 500 without the reason to an athlete, and saves nothing', async () => {
    claude.answer = () => {
      throw new Error('401 invalid x-api-key');
    };
    expect(await call({ message: 'hi' })).toEqual({ status: 500, json: { error: 'failed' } });
    expect(fake.tables.coach_messages ?? []).toEqual([]);
  });

  it('gives the admin the reason', async () => {
    claude.answer = () => {
      throw new Error('401 invalid x-api-key');
    };
    expect(await call({ message: 'hi' }, 'admin-jwt')).toEqual({ status: 500, json: { error: 'failed', detail: '401 invalid x-api-key' } });
  });

  it('says it can\'t help when Claude refuses', async () => {
    claude.answer = () => textMessage('', 'refusal');
    expect((await call({ message: 'hi', language: 'en' })).json.reply).toBe("I can't help with that one. Ask me anything about your training.");
  });
});

describe('check-in after new workouts', () => {
  const LEARNED = { notes: '- Tu progreso: 4x8 dominadas', message: '¡Buen lunes! 4x8 dominadas, se ve la fuerza.' };

  it('does nothing when there are no new workouts', async () => {
    fake.tables.coach_notes = [{ user_id: 'u1', notes: 'x', learned_until: Date.now() }];
    expect(await call({ checkIn: true })).toEqual({ status: 200, json: { message: null } });
    expect(claude.calls).toHaveLength(0);
  });

  it('updates its notes and writes to the athlete about the latest workout', async () => {
    claude.answer = () => textMessage(JSON.stringify(LEARNED));
    const res = await call({ checkIn: true });
    expect(res.json).toMatchObject({ message: { content: LEARNED.message } });
    expect(fake.tables.coach_notes[0]).toMatchObject({ notes: LEARNED.notes, learning_at: null, learned_until: (fake.tables.user_data[0].data as { workouts: { finishedAt: number }[] }).workouts[0].finishedAt });
    expect(fake.tables.coach_messages.map((m) => [m.role, m.content])).toEqual([['assistant', LEARNED.message]]);
  });

  it('learns on Sonnet, since every plan reads its notes', async () => {
    claude.answer = () => textMessage(JSON.stringify(LEARNED));
    await call({ checkIn: true });
    expect((claude.calls[0] as { model: string }).model).toBe('claude-sonnet-5-5');
  });

  it('runs one check-in at a time', async () => {
    fake.tables.coach_notes = [{ user_id: 'u1', notes: '', learned_until: 0, learning_at: iso(Date.now() - 60_000) }];
    expect(await call({ checkIn: true })).toEqual({ status: 200, json: { message: null } });
    expect(claude.calls).toHaveLength(0);
  });

  it('lets go of the lock when Claude fails', async () => {
    claude.answer = () => {
      throw new Error('overloaded');
    };
    expect(await call({ checkIn: true })).toEqual({ status: 500, json: { error: 'failed' } });
    expect(fake.tables.coach_notes[0].learning_at).toBeNull();
  });
});

describe("the athlete's date and weekday", () => {
  // Wednesday Dec 16 2026, 7:30 PM in Mexico City = Thursday 01:30 UTC.
  const EVENING_IN_MEXICO = Date.parse('2026-12-17T01:30:00Z');
  const about = () => firstAsk().system[1].text;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(EVENING_IN_MEXICO);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is the athlete's day, not the server's (UTC is already Thursday)", async () => {
    await call({ message: 'qué toca mañana?', timeZone: 'America/Mexico_City' });
    expect(about()).toContain('Today for the athlete: miércoles 2026-12-16, 19:30 (America/Mexico_City). Yesterday was martes 2026-12-15; tomorrow is jueves 2026-12-17.');
  });

  it('uses the time zone the phone sends, and Mexico City when it sends none or a bad one', async () => {
    await call({ message: 'hi', timeZone: 'Europe/Madrid' });
    expect(about()).toContain('Today for the athlete: jueves 2026-12-17, 02:30 (Europe/Madrid)');

    for (const timeZone of [undefined, 'Mars/Olympus', 42]) {
      claude.reset();
      claude.answer = () => textMessage('ok');
      await call({ message: 'hi', timeZone });
      expect(about()).toContain('Today for the athlete: miércoles 2026-12-16, 19:30 (America/Mexico_City)');
    }
  });

  it('names plan days and training days with 0 = Monday, like the app', async () => {
    fake.tables.coach_plans = [
      {
        user_id: 'u1',
        status: 'approved',
        created_at: iso(Date.now()),
        plan: { days: [0, 2, 4].map((d) => ({ day: d, routine: { name: `Rutina ${d}`, blocks: [{ title: 'B' }] } })) },
      },
    ];
    fake.users['athlete-jwt'].user_metadata = { profile: { ...PROFILE, trainingDays: [0, 2, 4] } };
    await call({ message: 'hi' });
    expect(about()).toContain('lunes: Rutina 0 (B)\nmiércoles: Rutina 2 (B)\nviernes: Rutina 4 (B)');
    expect(about()).toContain('"trainingDays":["lunes","miércoles","viernes"]');
    expect(about()).not.toContain('0=Sunday');
  });

  it("dates an evening workout on the day it was done", async () => {
    const tuesdayEvening = Date.parse('2026-12-16T01:00:00Z'); // Tuesday Dec 15, 7 PM in Mexico
    fake.tables.user_data = [{ user_id: 'u1', data: { workouts: [{ ...workout(0), startedAt: tuesdayEvening, finishedAt: tuesdayEvening + 50 * 60_000 }] } }];
    await call({ message: 'hi' });
    expect(about()).toContain('"date":"martes 2026-12-15"');
  });

  it('dates what the coach remembers on the athlete\'s day', async () => {
    claude.answer = () => ({ ...toolMessage('Va.', [{ name: 'remember', input: { note: 'Compite el sábado' } }]), stop_reason: 'end_turn' });
    await call({ message: 'compito el sábado' });
    expect(fake.tables.coach_notes[0].notes).toBe('- 2026-12-16: Compite el sábado');
  });

  it('tells the coach to use these dates, not to count weekdays itself', async () => {
    await call({ message: 'hi' });
    expect(firstAsk().system[0].text).toContain('never work out a weekday from a date yourself');
  });
});

describe("each workout's heart rate", () => {
  // What health-google saved for a workout: two sets with rests, the recovery falling off.
  const SUMMARY = {
    avg: 142,
    min: 88,
    max: 178,
    coverage: 0.96,
    maxHr: 190,
    maxHrFrom: 'age',
    zones: [300, 180, 240, 900, 60],
    peak: { t: 400, bpm: 178, k: 'work', b: 0, n: 2 },
    blocks: [{ b: 0, avg: 150, max: 178, workSec: 600 }],
    rests: [
      { b: 0, n: 1, t: 200, sec: 90, from: 165, at60: 125, drop: 40 },
      { b: 0, n: 2, t: 500, sec: 90, from: 178, at60: 156, drop: 22 },
      { b: 0, n: 3, t: 800, sec: 20, from: 170, at60: null, drop: null },
    ],
    recovery: { avg: 31, first: 40, last: 22, count: 2 },
  };

  beforeEach(() => {
    const w = { ...workout(1), id: 'wo_1' };
    fake.tables.user_data = [{ user_id: 'u1', data: { workouts: [w, { ...workout(3), id: 'wo_2' }], exercises: [{ id: 'ex_pull', name: 'Dominadas' }] } }];
    fake.tables.workout_heart = [{ user_id: 'u1', workout_id: 'wo_1', started_at: iso(w.startedAt), summary: SUMMARY, calories: 410 }];
  });

  it('tells the coach what the watch measured in each workout that has it', async () => {
    await call({ message: '¿Cómo voy?' });
    const about = firstAsk().system[1].text;
    expect(about).toContain(
      '"heart":"avg 142, max 178 bpm (peak: Fuerza set 2); minutes in zones of max HR 190: Z1 5, Z2 3, Z3 4, Z4 15, Z5 1; work heart rate: Fuerza avg 150 max 178; drop 1 min into each rest: after Fuerza set 1 165->125 (-40), after Fuerza set 2 178->156 (-22); 410 kcal"',
    );
    // the other workout has no heart rate saved: no heart for it
    expect(about.match(/"heart"/g)).toHaveLength(1);
    expect(firstAsk().system[0].text).toContain('a drop that gets smaller rest after rest = fatigue building');
  });

  it('reads it in the check-in after the workout too', async () => {
    claude.answer = () => textMessage(JSON.stringify({ notes: '- x', message: 'y' }));
    await call({ checkIn: true });
    expect(JSON.stringify(claude.calls[0])).toContain('after Fuerza set 1 165->125 (-40)');
  });

  it('gives the minute of the peak for a workout saved without set and rest times', async () => {
    const old = { ...SUMMARY, peak: { t: 4290, bpm: 175 }, blocks: [], rests: [], recovery: null };
    fake.tables.workout_heart = [{ ...fake.tables.workout_heart[0], summary: old }];
    await call({ message: '¿Cómo voy?' });
    const about = firstAsk().system[1].text;
    expect(about).toContain('avg 142, max 178 bpm (peak at minute 71:30)');
    expect(about).toContain('set and rest times were not saved for this workout');
    expect(about).not.toContain('between blocks');
  });

  it('works before the workout_heart table exists', async () => {
    fake.missing.add('workout_heart');
    expect((await call({ message: 'hi' })).status).toBe(200);
    expect(firstAsk().system[1].text).not.toContain('"heart"');
  });
});
