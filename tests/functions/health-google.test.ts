// health-google, run with a fake database and a fake Google (fetch is replaced): who can use it, connecting,
// syncing a day's numbers into health_days, Google taking the access back, and disconnecting.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { call, setupDeno } from '../fakes/deno';

type Fn = typeof import('../../supabase/functions/health-google/index.ts');
let hg: Fn;
import { fake } from '../fakes/supabase';

// ---- A fake Google: answers by URL, and remembers what was asked ----

type Answer = { status?: number; body: unknown };
let google: { calls: { url: string; body?: string }[]; answer: (url: string, body?: string) => Answer };

const DAY = (y: number, m: number, d: number) => ({ year: y, month: m, day: d });
const SLEEP = {
  sleep: {
    interval: { startTime: '2026-11-18T05:10:00Z', endTime: '2026-11-18T12:40:00Z', civilEndTime: { date: DAY(2026, 11, 18) } },
    summary: {
      minutesAsleep: 412,
      stagesSummary: [
        { type: 'DEEP', minutes: 70 },
        { type: 'REM', minutes: 95 },
        { type: 'LIGHT', minutes: 247 },
        { type: 'AWAKE', minutes: 38 },
      ],
    },
  },
};
const NAP = { sleep: { interval: { civilEndTime: { date: DAY(2026, 11, 18) } }, summary: { minutesAsleep: 25 } } };

function googleData(url: string): Answer {
  if (url.startsWith('https://oauth2.googleapis.com/token')) return { body: { access_token: 'access-1', refresh_token: 'refresh-1', scope: 'sleep activity' } };
  if (url.startsWith('https://oauth2.googleapis.com/revoke')) return { body: {} };
  const type = url.split('/dataTypes/')[1]?.split('/')[0];
  switch (type) {
    case 'steps':
      return { body: { rollupDataPoints: [{ civilStartTime: { date: DAY(2026, 11, 18) }, steps: { countSum: '9876' } }] } };
    case 'total-calories':
      return { body: { rollupDataPoints: [{ civilStartTime: { date: DAY(2026, 11, 18) }, totalCalories: { kcalSum: 2310.4 } }] } };
    case 'heart-rate':
      return { body: { rollupDataPoints: [{ civilStartTime: { date: DAY(2026, 11, 18) }, heartRate: { beatsPerMinuteAvg: 71.26, beatsPerMinuteMax: 162 } }] } };
    case 'daily-resting-heart-rate':
      return { body: { dataPoints: [{ dailyRestingHeartRate: { date: DAY(2026, 11, 18), beatsPerMinute: 54 } }] } };
    case 'daily-heart-rate-variability':
      return { body: { dataPoints: [{ dailyHeartRateVariability: { date: DAY(2026, 11, 18), averageHeartRateVariabilityMilliseconds: 48.37 } }] } };
    case 'sleep':
      return { body: { dataPoints: [SLEEP, NAP] } }; // the nap comes after the night
  }
  return { status: 404, body: { error: 'not found' } };
}

const SECRETS = { GOOGLE_HEALTH_CLIENT_ID: 'client-id', GOOGLE_HEALTH_CLIENT_SECRET: 'client-secret' };
const PRO = { id: 'u1', app_metadata: { plan: 'pro' } };
const LINKED = { user_id: 'u1', refresh_token: 'refresh-1', last_sync_at: null, last_error: null };

beforeAll(async () => {
  setupDeno(SECRETS);
  hg = await import('../../supabase/functions/health-google/index.ts');
});

beforeEach(() => {
  fake.reset();
  fake.users['athlete-jwt'] = PRO;
  fake.users['free-jwt'] = { id: 'u2', app_metadata: { plan: 'free' } };
  fake.users['admin-jwt'] = { id: 'u3', app_metadata: { admin: true } };
  google = { calls: [], answer: googleData };
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? String(init.body) : undefined;
    google.calls.push({ url, body });
    const a = google.answer(url, body);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('who can use it', () => {
  it('needs a session', async () => {
    expect((await call({ action: 'status' }, 'nobody')).status).toBe(401);
  });

  it('is for Pro: Free accounts only see their status and can disconnect', async () => {
    expect(await call({ action: 'start', redirect: 'https://sadbarz.com/' }, 'free-jwt')).toEqual({ status: 403, json: { error: 'pro' } });
    expect((await call({ action: 'sync', today: '2026-11-19' }, 'free-jwt')).status).toBe(403);
    expect((await call({ action: 'status' }, 'free-jwt')).status).toBe(200);
    expect((await call({ action: 'disconnect' }, 'free-jwt')).status).toBe(200);
  });

  it('lets an admin in', async () => {
    expect((await call({ action: 'start', redirect: 'https://sadbarz.com/' }, 'admin-jwt')).status).toBe(200);
  });

  it('rejects an unknown action', async () => {
    expect(await call({ action: 'nope' })).toEqual({ status: 400, json: { error: 'action' } });
  });
});

describe('connecting', () => {
  it('says whether it is set up and connected', async () => {
    expect((await call({ action: 'status' })).json).toEqual({ configured: true, connected: false, lastSync: null, error: null, canWrite: false });
    fake.tables.health_links = [{ ...LINKED, last_sync_at: '2026-11-18T10:00:00Z', last_error: 'sleep: 500' }];
    expect((await call({ action: 'status' })).json).toEqual({ configured: true, connected: true, lastSync: '2026-11-18T10:00:00Z', error: 'sleep: 500', canWrite: false });
  });

  it("sends the athlete to Google's sign-in, only back to SadBarz", async () => {
    const res = await call({ action: 'start', redirect: 'https://sadbarz.com/' });
    const url = new URL(String(res.json.url));
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('client_id')).toBe('client-id');
    expect(url.searchParams.get('redirect_uri')).toBe('https://sadbarz.com/');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('state')).toBe(fake.tables.health_links[0].state);

    for (const redirect of ['https://evil.com/', 'https://sadbarz.com.evil.com/', 'http://sadbarz.com/', 'https://sadbarz.com/x']) {
      expect(await call({ action: 'start', redirect })).toEqual({ status: 400, json: { error: 'redirect' } });
    }
    expect((await call({ action: 'start', redirect: 'https://sadbarz-git-tests.vercel.app/' })).status).toBe(200);
    expect((await call({ action: 'start', redirect: 'http://localhost:8081/' })).status).toBe(200);
  });

  it('finishes only with the state it gave, then keeps the link and syncs', async () => {
    await call({ action: 'start', redirect: 'https://sadbarz.com/' });
    const state = fake.tables.health_links[0].state;
    expect(await call({ action: 'finish', code: 'c', state: 'health.other', redirect: 'https://sadbarz.com/' })).toEqual({ status: 400, json: { error: 'state' } });

    const res = await call({ action: 'finish', code: 'code-1', state, redirect: 'https://sadbarz.com/', today: '2026-11-19' });
    expect(res).toEqual({ status: 200, json: { ok: true, days: 1 } });
    expect(fake.tables.health_links[0]).toMatchObject({ refresh_token: 'refresh-1', state: null, last_error: null });
    const exchange = new URLSearchParams(google.calls[0].body);
    expect(Object.fromEntries(exchange)).toMatchObject({ grant_type: 'authorization_code', code: 'code-1', client_secret: 'client-secret' });
  });

  it("doesn't accept a sign-in that took too long", async () => {
    fake.tables.health_links = [{ user_id: 'u1', state: 'health.old', state_at: new Date(Date.now() - 20 * 60_000).toISOString() }];
    expect((await call({ action: 'finish', code: 'c', state: 'health.old', redirect: 'https://sadbarz.com/' })).json).toEqual({ error: 'state' });
  });
});

describe('syncing', () => {
  beforeEach(() => {
    fake.tables.health_links = [{ ...LINKED }];
  });

  it("saves a day's sleep, heart and activity numbers", async () => {
    expect(await call({ action: 'sync', today: '2026-11-19' })).toEqual({ status: 200, json: { ok: true, days: 1 } });
    expect(fake.tables.health_days).toEqual([
      expect.objectContaining({
        user_id: 'u1',
        day: '2026-11-18',
        source: 'google',
        steps: 9876,
        calories: 2310,
        avg_hr: 71.3,
        max_hr: 162,
        resting_hr: 54,
        hrv_ms: 48.4,
        // the night, not the nap
        sleep_min: 412,
        sleep_deep_min: 70,
        sleep_rem_min: 95,
        sleep_light_min: 247,
        sleep_awake_min: 38,
        bed_at: '2026-11-18T05:10:00Z',
        wake_at: '2026-11-18T12:40:00Z',
      }),
    ]);
    expect(fake.tables.health_links[0]).toMatchObject({ last_error: null });
    expect(fake.tables.health_links[0].last_sync_at).toBeTruthy();
  });

  it('updates the same day instead of adding it twice', async () => {
    await call({ action: 'sync', today: '2026-11-19' });
    await call({ action: 'sync', today: '2026-11-19' });
    expect(fake.tables.health_days).toHaveLength(1);
  });

  it('goes back 30 days the first time, and two days before the last sync after that', async () => {
    await call({ action: 'sync', today: '2026-11-19' });
    const firstSteps = google.calls.find((c) => c.url.includes('/steps/'))!;
    expect(JSON.parse(firstSteps.body!).range.start.date).toEqual(DAY(2026, 10, 21));

    fake.tables.health_links[0].last_sync_at = '2026-11-15T08:00:00Z';
    google.calls = [];
    await call({ action: 'sync', today: '2026-11-19' });
    const steps = google.calls.find((c) => c.url.includes('/steps/'))!;
    expect(JSON.parse(steps.body!).range).toMatchObject({ start: { date: DAY(2026, 11, 13) }, end: { date: DAY(2026, 11, 20) } });
  });

  it("keeps the rest when one kind of data fails, and notes what failed", async () => {
    google.answer = (url) => (url.includes('/sleep/') ? { status: 500, body: { error: 'boom' } } : googleData(url));
    expect((await call({ action: 'sync', today: '2026-11-19' })).json).toEqual({ ok: true, days: 1 });
    expect(fake.tables.health_days[0]).toMatchObject({ steps: 9876 });
    expect(fake.tables.health_days[0].sleep_min).toBeUndefined();
    expect(String(fake.tables.health_links[0].last_error)).toMatch(/^sleep: sleep 500/);
  });

  it('asks to reconnect when Google took the access back', async () => {
    google.answer = (url) =>
      url.includes('oauth2.googleapis.com/token') ? { status: 400, body: { error: 'invalid_grant' } } : googleData(url);
    expect(await call({ action: 'sync', today: '2026-11-19' })).toEqual({ status: 409, json: { error: 'reconnect' } });
    expect(fake.tables.health_links[0]).toMatchObject({ refresh_token: null, last_error: 'reconnect' });
  });

  it('needs a connection first', async () => {
    fake.tables.health_links = [];
    expect(await call({ action: 'sync', today: '2026-11-19' })).toEqual({ status: 409, json: { error: 'reconnect' } });
  });
});

describe('one day, hour by hour', () => {
  beforeEach(() => {
    fake.tables.health_links = [{ ...LINKED }];
  });

  it('checks the range', async () => {
    const day = { action: 'day', day: '2026-11-18' };
    expect((await call({ ...day, start: '2026-11-18T06:00:00Z', end: '2026-11-17T06:00:00Z' })).json).toEqual({ error: 'range' });
    expect((await call({ ...day, start: '2026-11-18T06:00:00Z', end: '2026-11-20T06:00:00Z' })).json).toEqual({ error: 'range' });
    expect((await call({ ...day, day: 'yesterday', start: '2026-11-18T06:00:00Z', end: '2026-11-19T06:00:00Z' })).json).toEqual({ error: 'range' });
  });

  it('puts each hour in its place and finds the night', async () => {
    google.answer = (url) => {
      if (url.includes('/steps/dataPoints:rollUp')) return { body: { rollupDataPoints: [{ startTime: '2026-11-18T08:00:00Z', steps: { countSum: 420 } }] } };
      if (url.includes('/heart-rate/dataPoints:rollUp'))
        return { body: { rollupDataPoints: [{ startTime: '2026-11-18T08:00:00Z', heartRate: { beatsPerMinuteAvg: 80, beatsPerMinuteMin: 61, beatsPerMinuteMax: 120 } }] } };
      return googleData(url);
    };
    const res = await call({ action: 'day', day: '2026-11-18', start: '2026-11-18T06:00:00Z', end: '2026-11-19T06:00:00Z' });
    expect(res.status).toBe(200);
    const hours = res.json.hours as Record<string, unknown>[];
    expect(hours).toHaveLength(24);
    expect(hours[2]).toMatchObject({ start: '2026-11-18T08:00:00.000Z', steps: 420, hrAvg: 80, hrMin: 61, hrMax: 120 });
    expect(hours[3]).toMatchObject({ steps: null, hrAvg: null });
    expect(res.json.sleep).toMatchObject({ minutes: 412, start: '2026-11-18T05:10:00Z', end: '2026-11-18T12:40:00Z' });
    expect(res.json.now).toBeNull(); // a past day has no "right now"
  });
});

describe('disconnecting', () => {
  it("revokes Google's access and forgets the link and the synced numbers", async () => {
    fake.tables.health_links = [{ ...LINKED }];
    fake.tables.health_days = [
      { user_id: 'u1', day: '2026-11-18', source: 'google', steps: 1 },
      { user_id: 'u1', day: '2026-11-18', source: 'manual', steps: 2 },
      { user_id: 'u9', day: '2026-11-18', source: 'google', steps: 3 },
    ];
    expect(await call({ action: 'disconnect' })).toEqual({ status: 200, json: { ok: true } });
    expect(google.calls.map((c) => c.url)).toEqual(['https://oauth2.googleapis.com/revoke?token=refresh-1']);
    expect(fake.tables.health_links).toEqual([]);
    expect(fake.tables.health_days.map((d) => d.steps)).toEqual([2, 3]);
  });
});

describe("one workout's heart rate", () => {
  // A workout of two sets with a 70 second rest between them, then a cool down before saving.
  const START = Date.parse('2026-12-16T18:00:00Z');
  const TIMELINE = [
    { t: 0, k: 'leadin', b: 0 },
    { t: 10, k: 'work', b: 0, n: 1 },
    { t: 50, k: 'rest', b: 0, n: 1 },
    { t: 120, k: 'work', b: 0, n: 2 },
    { t: 160, k: 'idle' },
  ];
  const WORKOUT = { action: 'workout', workoutId: 'wo_abc_123', start: START, end: START + 180_000, timeline: TIMELINE, age: 30 };
  // The watch's heart rate every 5 seconds: up in the sets, down in the rest.
  const bpmAt = (t: number) => (t < 10 ? 95 : t < 50 ? 120 + (t - 10) * 1.2 : t < 120 ? 168 - (t - 50) * 0.6 : t < 160 ? 130 + (t - 120) * 1.4 : 186 - (t - 160) * 0.8);
  const SAMPLES = Array.from({ length: 36 }, (_, i) => ({
    heartRate: { sampleTime: { physicalTime: new Date(START + i * 5000).toISOString() }, beatsPerMinute: Math.round(bpmAt(i * 5)) },
  }));
  let samples: unknown[];

  beforeEach(() => {
    fake.tables.health_links = [{ ...LINKED }];
    samples = SAMPLES;
    google.answer = (url) => {
      if (url.includes('/heart-rate/dataPoints?')) return { body: { dataPoints: samples } };
      if (url.includes('/total-calories/dataPoints:rollUp')) return { body: { rollupDataPoints: [{ totalCalories: { kcalSum: 31.6 } }] } };
      return googleData(url);
    };
  });

  it("asks Google for the heart rate samples in the workout's time", async () => {
    await call(WORKOUT);
    const ask = google.calls.find((c) => c.url.includes('/heart-rate/dataPoints?'))!;
    const q = new URL(ask.url).searchParams;
    expect(q.get('filter')).toBe('heart_rate.sample_time.physical_time >= "2026-12-16T18:00:00.000Z" AND heart_rate.sample_time.physical_time < "2026-12-16T18:03:00.000Z"');
    expect(q.get('pageSize')).toBe('10000');
  });

  it('works out the session numbers and saves them with the samples', async () => {
    const { status, json } = await call(WORKOUT);
    expect(status).toBe(200);
    expect(json).toMatchObject({ ok: true, pending: false, calories: 32 });
    const summary = json.summary as Record<string, any>;
    expect(summary).toMatchObject({ max: 186, min: 95, coverage: 1, maxHr: 190, maxHrFrom: 'age' });
    // the peak is the start of the cool down, right after set 2
    expect(summary.peak).toEqual({ t: 160, bpm: 186, k: 'idle' });
    expect(summary.blocks).toEqual([{ b: 0, avg: 148, max: 179, workSec: 80 }]);
    // the rest: from the end of set 1, a minute later (the pause in a set doesn't count, and the 20 s
    // cool down after set 2 is too short for a minute's drop)
    expect(summary.rests).toEqual([
      { b: 0, n: 1, t: 50, sec: 70, from: 168, at60: 132, drop: 36 },
      { b: 0, n: 2, t: 160, sec: 20, from: 186, at60: null, drop: null },
    ]);
    expect(summary.recovery).toEqual({ avg: 36, first: 36, last: 36, count: 1 });
    expect(summary.zones.reduce((a: number, b: number) => a + b, 0)).toBe(180);

    expect(json.samples).toHaveLength(36);
    expect((json.samples as number[][])[2]).toEqual([10, 120]);
    expect(fake.tables.workout_heart).toEqual([
      expect.objectContaining({ user_id: 'u1', workout_id: 'wo_abc_123', started_at: '2026-12-16T18:00:00.000Z', duration_sec: 180, calories: 32, samples: json.samples, summary }),
    ]);
  });

  it('saves the same workout once, however often it is asked', async () => {
    await call(WORKOUT);
    await call(WORKOUT);
    expect(fake.tables.workout_heart).toHaveLength(1);
  });

  it("says it's pending, and saves nothing, while the watch hasn't synced", async () => {
    samples = [];
    expect(await call(WORKOUT)).toEqual({ status: 200, json: { ok: true, pending: true, samples: [], summary: null, calories: null } });
    expect(fake.tables.workout_heart ?? []).toEqual([]);
  });

  it('keeps the first sample in the debug notes, to check what Google sends', async () => {
    await call(WORKOUT);
    expect(fake.tables.health_links[0].debug).toMatchObject({ workoutHr: SAMPLES[0] });
  });

  it('checks the workout it is asked for', async () => {
    for (const bad of [
      { ...WORKOUT, workoutId: '' },
      { ...WORKOUT, workoutId: 'a/b' },
      { ...WORKOUT, end: START },
      { ...WORKOUT, end: START + 7 * 3600_000 },
      { ...WORKOUT, start: Date.now() + 3600_000, end: Date.now() + 7200_000 },
      { ...WORKOUT, start: 'soon' },
    ]) {
      expect((await call(bad)).status).toBe(400);
    }
  });

  it('needs a connection, and Pro', async () => {
    expect((await call(WORKOUT, 'free-jwt')).status).toBe(403);
    fake.tables.health_links = [];
    expect(await call(WORKOUT)).toEqual({ status: 409, json: { error: 'reconnect' } });
  });

  it('forgets the workouts heart rate on disconnect', async () => {
    await call(WORKOUT);
    await call({ action: 'disconnect' });
    expect(fake.tables.workout_heart).toEqual([]);
  });
});

describe('the session numbers', () => {
  it('averages samples into 5 second buckets and drops what is outside the workout or not a heart rate', () => {
    const at = (s: number) => 1_000_000 + s * 1000;
    expect(
      hg.bucket(
        [
          { at: at(-1), bpm: 100 },
          { at: at(0), bpm: 100 },
          { at: at(3), bpm: 110 },
          { at: at(7), bpm: 120 },
          { at: at(8), bpm: 0 },
          { at: at(30), bpm: 130 },
        ],
        at(0),
        at(30),
      ),
    ).toEqual([
      [0, 105],
      [5, 120],
    ]);
  });

  it("reads the app's timeline carefully: sorted, only known parts, each until the next", () => {
    expect(hg.spansOf([{ t: 30, k: 'rest', b: 0, n: 1 }, { t: 0, k: 'work', b: 0, n: 1 }, { t: 10, k: 'dance' }, 'x', null], 60)).toEqual([
      { t: 0, k: 'work', b: 0, n: 1, end: 30 },
      { t: 30, k: 'rest', b: 0, n: 1, end: 60 },
    ]);
    expect(hg.spansOf('nope', 60)).toEqual([]);
  });

  it('counts the zones from the age, or from a higher heart rate seen in the session', () => {
    const series: [number, number][] = [
      [0, 100],
      [5, 150],
      [10, 175],
    ];
    expect(hg.heartSummary(series, [], 15, 40)).toMatchObject({ maxHr: 180, maxHrFrom: 'age', zones: [5, 0, 0, 5, 5] });
    expect(hg.heartSummary(series, [], 15, 60)).toMatchObject({ maxHr: 175, maxHrFrom: 'session' });
    expect(hg.heartSummary(series, [], 15)).toMatchObject({ maxHr: 190, maxHrFrom: 'default' });
    expect(hg.heartSummary([], [], 15, 30)).toBeNull();
  });

  it('tracks how the recovery changes from the first rest to the last', () => {
    const series: [number, number][] = [];
    // three sets of 30 s, each followed by 60 s of rest that recovers less each time
    const spans = [0, 1, 2].flatMap((i) => [
      { t: i * 90, k: 'work', b: 0, n: i + 1, end: i * 90 + 30 },
      { t: i * 90 + 30, k: 'rest', b: 0, n: i + 1, end: i * 90 + 90 },
    ]);
    for (let t = 0; t < 270; t += 5) {
      const i = Math.floor(t / 90), inSet = t % 90 < 30;
      series.push([t, inSet ? 170 : 170 - (40 - i * 10)]);
    }
    expect(hg.heartSummary(series, spans, 270, 30)!.recovery).toEqual({ avg: 30, first: 40, last: 20, count: 3 });
  });

  it('counts the break between blocks as a rest, through the review screen and the lead-in', () => {
    const spans = [
      { t: 0, k: 'work', b: 0, n: 3, end: 30 },
      { t: 30, k: 'idle', end: 50 },
      { t: 50, k: 'rest', end: 80 },
      { t: 80, k: 'leadin', b: 1, end: 90 },
      { t: 90, k: 'work', b: 1, n: 1, end: 120 },
    ];
    const series: [number, number][] = [];
    for (let t = 0; t < 120; t += 5) series.push([t, t < 30 || t >= 90 ? 170 : 130]);
    expect(hg.heartSummary(series, spans, 120, 30)!.rests).toEqual([{ b: 0, n: 3, t: 30, sec: 60, from: 170, at60: 130, drop: 40 }]);
  });
});

describe('saving a workout in Google Health', () => {
  const WRITE = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly';
  const START = Date.parse('2026-12-16T18:00:00Z');
  // 10 s get ready, a set, a 30 s pause, the rest of it
  const TIMELINE = [
    { t: 0, k: 'leadin', b: 0 },
    { t: 10, k: 'work', b: 0, n: 1 },
    { t: 60, k: 'pause', b: 0 },
    { t: 90, k: 'work', b: 0, n: 1 },
    { t: 600, k: 'idle' },
  ];
  const EXPORT = { action: 'export', workoutId: 'wo_abc_123', start: START, end: START + 1_200_000, timeline: TIMELINE, utcOffsetMin: -360 };

  beforeEach(() => {
    fake.tables.health_links = [{ ...LINKED, scopes: `openid ${WRITE}` }];
    google.answer = (url) =>
      url.includes('/exercise/dataPoints') ? { body: { name: 'users/me/dataTypes/exercise/dataPoints/123' } } : googleData(url);
  });

  it('asks Google for the new write permission when connecting', async () => {
    fake.tables.health_links = [];
    const { json } = await call({ action: 'start', redirect: 'https://sadbarz.com/' });
    expect(new URL(json.url as string).searchParams.get('scope')).toContain(WRITE);
  });

  it('says whether the athlete has allowed it', async () => {
    expect((await call({ action: 'status' })).json).toMatchObject({ connected: true, canWrite: true });
    fake.tables.health_links = [{ ...LINKED, scopes: 'openid' }];
    expect((await call({ action: 'status' })).json).toMatchObject({ connected: true, canWrite: false });
  });

  it('saves it as a Calisthenics session in their time zone, with its pause', async () => {
    expect(await call(EXPORT)).toEqual({ status: 200, json: { ok: true, exported: true } });
    const sent = google.calls.find((c) => c.url.endsWith('/exercise/dataPoints'))!;
    expect(JSON.parse(sent.body!)).toEqual({
      dataSource: { recordingMethod: 'ACTIVELY_MEASURED', platform: 'GOOGLE_WEB_API' },
      exercise: {
        interval: { startTime: '2026-12-16T18:00:00.000Z', startUtcOffset: '-21600s', endTime: '2026-12-16T18:20:00.000Z', endUtcOffset: '-21600s' },
        exerciseType: 'CALISTHENICS',
        activeDuration: '1170s',
        exerciseEvents: [
          { eventTime: '2026-12-16T18:00:00.000Z', eventUtcOffset: '-21600s', exerciseEventType: 'START' },
          { eventTime: '2026-12-16T18:01:00.000Z', eventUtcOffset: '-21600s', exerciseEventType: 'PAUSE' },
          { eventTime: '2026-12-16T18:01:30.000Z', eventUtcOffset: '-21600s', exerciseEventType: 'RESUME' },
          { eventTime: '2026-12-16T18:20:00.000Z', eventUtcOffset: '-21600s', exerciseEventType: 'STOP' },
        ],
      },
    });
    expect(fake.tables.workout_exports).toEqual([expect.objectContaining({ user_id: 'u1', workout_id: 'wo_abc_123', google_name: 'users/me/dataTypes/exercise/dataPoints/123' })]);
  });

  it('saves each workout once', async () => {
    await call(EXPORT);
    expect(await call(EXPORT)).toEqual({ status: 200, json: { ok: true, exported: false, reason: 'done' } });
    expect(google.calls.filter((c) => c.url.endsWith('/exercise/dataPoints'))).toHaveLength(1);
  });

  it("doesn't try without the permission: the athlete needs to reconnect", async () => {
    fake.tables.health_links = [{ ...LINKED, scopes: 'openid' }];
    expect(await call(EXPORT)).toEqual({ status: 200, json: { ok: true, exported: false, reason: 'scope' } });
    expect(google.calls).toEqual([]);
  });

  it('notes what Google answered when it refuses, and can try again later', async () => {
    google.answer = (url) => (url.includes('/exercise/dataPoints') ? { status: 400, body: { error: { message: 'bad exerciseEvents' } } } : googleData(url));
    expect(await call(EXPORT)).toEqual({ status: 200, json: { ok: true, exported: false, reason: 'failed' } });
    expect(String((fake.tables.health_links[0].debug as Record<string, unknown>).exportError)).toContain('bad exerciseEvents');
    expect(fake.tables.workout_exports ?? []).toEqual([]);
  });

  it('keeps which workouts were saved after a disconnect, so a reconnect does not save them twice', async () => {
    await call(EXPORT);
    await call({ action: 'disconnect' });
    expect(fake.tables.workout_exports).toHaveLength(1);
  });

  it('a workout without a timeline is all active time', () => {
    expect(hg.exerciseBody({ start: START, end: START + 60_000, timeline: undefined }).exercise.activeDuration).toBe('60s');
  });
});
