// SadBarz health: connects an athlete's Google Health account (Fitbit, Pixel Watch) and syncs their daily
// numbers (sleep with stages, resting heart rate, heart rate, HRV, steps, calories) into health_days.
//
// POST with the athlete's session (supabase.functions.invoke sends it):
//   { action: 'status' }                       -> { configured, connected, lastSync, error, canWrite }
//      canWrite = the athlete allowed SadBarz to save workouts in Google Health (connected after that was added)
//   { action: 'start', redirect }              -> { url }   Google's sign-in page; Google sends the athlete back to
//                                                 redirect with ?code=...&state=...
//   { action: 'finish', code, state, redirect, today } -> { ok, days }   keeps the link and syncs the last 30 days
//   { action: 'sync', today, days? }           -> { ok, days }   syncs since the last sync (2 days back at least)
//   { action: 'day', day, start, end }         -> { hours, sleep, now }   one day hour by hour, read live (not saved):
//      hours = 24 x { start, steps, calories, hrAvg, hrMin, hrMax }; sleep = the night that ended that day with its
//      stages; now = the latest heart rate (only when end is in the future, i.e. today). start/end = the athlete's
//      local midnight to midnight, as ISO times.
//   { action: 'workout', workoutId, start, end, timeline?, age? } -> { ok, pending, samples, summary, calories }
//      one workout's heart rate, from start to end (epoch ms), lined up with its timeline (the app's marks of each
//      block, set and rest) and saved in workout_heart. pending = Google has no heart rate for it yet (the watch
//      hasn't synced): nothing is saved, ask again later. samples = [seconds from start, bpm] every 5 seconds.
//   { action: 'export', workoutId, start, end, timeline?, utcOffsetMin? } -> { ok, exported, reason? }
//      saves a finished workout in Google Health as a Calisthenics session, once (workout_exports keeps which).
//      reason: 'done' (saved before), 'scope' (connected before SadBarz could write: reconnect), 'failed'.
//   { action: 'disconnect' }                   -> { ok }   forgets the link and the synced numbers
//   errors: 401 auth, 400 bad request, 409 'reconnect' (Google took the access back), 500 'failed' / 'config'
//
// Secrets (Supabase > Edge Functions > Secrets): GOOGLE_HEALTH_CLIENT_ID and GOOGLE_HEALTH_CLIENT_SECRET,
// the Web client from Google Cloud with the Google Health API on. SUPABASE_URL and the server key come from Supabase.
// One file on purpose, so it can be pasted into the Supabase dashboard editor.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const API = 'https://health.googleapis.com/v4/users/me/dataTypes';
const WRITE_SCOPE = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly';
const SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  // to save each SadBarz workout in Google Health (a copy of the training there too)
  WRITE_SCOPE,
];
const FIRST_DAYS = 30; // synced when the athlete connects
const MAX_DAYS = 90; // the most one sync reaches back
const STATE_MS = 15 * 60 * 1000; // a sign-in has this long to come back
// Where Google may send the athlete back to (it must also be an Authorized redirect URI in Google Cloud).
const REDIRECTS = [/^https:\/\/(www\.)?sadbarz\.com\/$/, /^https:\/\/[a-z0-9-]+\.vercel\.app\/$/, /^http:\/\/localhost:\d+\/$/];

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

const CLIENT_ID = Deno.env.get('GOOGLE_HEALTH_CLIENT_ID') ?? '';
const CLIENT_SECRET = Deno.env.get('GOOGLE_HEALTH_CLIENT_SECRET') ?? '';

class Reconnect extends Error {}

// ---------- Dates ----------

const DAY_MS = 86_400_000;
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const civil = (d: string) => {
  const [year, month, day] = d.split('-').map(Number);
  return { date: { year, month, day }, time: { hours: 0, minutes: 0, seconds: 0 } };
};
const pad = (n: number) => String(n).padStart(2, '0');
// Google's {year, month, day} (alone or inside a civil date-time) as YYYY-MM-DD.
function dayOf(v: unknown): string | null {
  if (!v || typeof v !== 'object') return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
  const o = v as Record<string, unknown>;
  if (o.date) return dayOf(o.date);
  if (typeof o.year === 'number' && typeof o.month === 'number' && typeof o.day === 'number') return `${o.year}-${pad(o.month)}-${pad(o.day)}`;
  return null;
}
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
};
// The first number in an object whose key matches (Google's value objects are small: { beatsPerMinute: 54, date: {...} }).
function pick(o: unknown, key: RegExp): number | null {
  if (!o || typeof o !== 'object') return null;
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (key.test(k) && num(v) !== null) return num(v);
  }
  for (const v of Object.values(o as Record<string, unknown>)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const n = pick(v, key);
      if (n !== null) return n;
    }
  }
  return null;
}
// A list answer's items: the first array in it.
const itemsOf = (r: Record<string, unknown>): Record<string, unknown>[] =>
  ((r.dataPoints ?? r.rollupDataPoints ?? Object.values(r).find(Array.isArray) ?? []) as Record<string, unknown>[]);

// ---------- Google ----------

async function token(params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...params }),
  });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (out.error === 'invalid_grant') throw new Reconnect('invalid_grant');
  if (!res.ok) throw new Error(`token ${res.status} ${String(out.error ?? '')} ${String(out.error_description ?? '')}`.trim());
  return out;
}

async function call(access: string, path: string, init?: { body?: unknown; query?: Record<string, string> }): Promise<Record<string, unknown>> {
  const url = `${API}/${path}${init?.query ? `?${new URLSearchParams(init.query)}` : ''}`;
  const res = await fetch(url, {
    method: init?.body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${access}`, Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  if (res.status === 401) throw new Reconnect('401');
  if (!res.ok) throw new Error(`${path.split('/')[0]} ${res.status} ${text.slice(0, 300)}`);
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

// Every page of a list.
async function list(access: string, type: string, filter: string, pageSize = 100): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let pageToken = '';
  for (let page = 0; page < 20; page++) {
    const r = await call(access, `${type}/dataPoints`, { query: { filter, pageSize: String(pageSize), ...(pageToken ? { pageToken } : {}) } });
    out.push(...itemsOf(r));
    pageToken = typeof r.nextPageToken === 'string' ? r.nextPageToken : '';
    if (!pageToken) break;
  }
  return out;
}

// One value per day, from..to (to not included), in chunks of at most `chunk` days.
async function daily(access: string, type: string, from: string, to: string, chunk: number): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let start = from; start < to; start = addDays(start, chunk)) {
    const end = addDays(start, chunk) < to ? addDays(start, chunk) : to;
    let pageToken = '';
    for (let page = 0; page < 10; page++) {
      const r = await call(access, `${type}/dataPoints:dailyRollUp`, {
        body: { range: { start: civil(start), end: civil(end) }, windowSizeDays: 1, ...(pageToken ? { pageToken } : {}) },
      });
      out.push(...itemsOf(r));
      pageToken = typeof r.nextPageToken === 'string' ? r.nextPageToken : '';
      if (!pageToken) break;
    }
  }
  return out;
}

type Day = {
  sleep_min?: number | null;
  sleep_deep_min?: number | null;
  sleep_rem_min?: number | null;
  sleep_light_min?: number | null;
  sleep_awake_min?: number | null;
  bed_at?: string | null;
  wake_at?: string | null;
  resting_hr?: number | null;
  avg_hr?: number | null;
  max_hr?: number | null;
  hrv_ms?: number | null;
  steps?: number | null;
  calories?: number | null;
};

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

// Reads from..to (to not included) from Google and saves it. Each data type on its own: one failing doesn't stop the rest.
async function sync(userId: string, refresh: string, from: string, to: string): Promise<{ days: number; errors: string[] }> {
  const { access_token } = await token({ grant_type: 'refresh_token', refresh_token: refresh });
  const access = String(access_token);
  const days = new Map<string, Day>();
  const at = (d: string) => days.get(d) ?? (days.set(d, {}), days.get(d)!);
  const inRange = (d: string | null): d is string => !!d && d >= from && d < to;
  const errors: string[] = [];
  const debug: Record<string, unknown> = {};

  const parts: [string, () => Promise<void>][] = [
    ['steps', async () => {
      const rows = await daily(access, 'steps', from, to, 90);
      debug.steps = rows[0];
      for (const r of rows) {
        const d = dayOf(r.civilStartTime ?? r.startTime);
        const v = pick(r.steps ?? r, /count/i);
        if (inRange(d) && v !== null) at(d).steps = Math.round(v);
      }
    }],
    ['total-calories', async () => {
      const rows = await daily(access, 'total-calories', from, to, 14);
      debug.calories = rows[0];
      for (const r of rows) {
        const d = dayOf(r.civilStartTime ?? r.startTime);
        const v = pick(r.totalCalories ?? r, /kcal/i);
        if (inRange(d) && v !== null) at(d).calories = Math.round(v);
      }
    }],
    ['heart-rate', async () => {
      const rows = await daily(access, 'heart-rate', from, to, 14);
      debug.heartRate = rows[0];
      for (const r of rows) {
        const d = dayOf(r.civilStartTime ?? r.startTime);
        const hr = (r.heartRate ?? r) as Record<string, unknown>;
        if (!inRange(d)) continue;
        const avg = pick(hr, /avg/i), max = pick(hr, /max/i);
        if (avg !== null) at(d).avg_hr = round1(avg);
        if (max !== null) at(d).max_hr = round1(max);
      }
    }],
    ['daily-resting-heart-rate', async () => {
      const rows = await list(access, 'daily-resting-heart-rate', `daily_resting_heart_rate.date >= "${from}" AND daily_resting_heart_rate.date < "${to}"`);
      debug.restingHr = rows[0];
      for (const r of rows) {
        const v = (r.dailyRestingHeartRate ?? r) as Record<string, unknown>;
        const d = dayOf(v.date ?? r.date);
        const bpm = pick(v, /beats|bpm|rate/i);
        if (inRange(d) && bpm !== null) at(d).resting_hr = round1(bpm);
      }
    }],
    ['daily-heart-rate-variability', async () => {
      const rows = await list(access, 'daily-heart-rate-variability', `daily_heart_rate_variability.date >= "${from}" AND daily_heart_rate_variability.date < "${to}"`);
      debug.hrv = rows[0];
      for (const r of rows) {
        const v = (r.dailyHeartRateVariability ?? r) as Record<string, unknown>;
        const d = dayOf(v.date ?? r.date);
        const ms = pick(v, /milli|rmssd|variability|average/i);
        if (inRange(d) && ms !== null) at(d).hrv_ms = round1(ms);
      }
    }],
    ['sleep', async () => {
      const rows = await list(access, 'sleep', `sleep.interval.civil_end_time >= "${from}T00:00:00" AND sleep.interval.civil_end_time < "${to}T00:00:00"`);
      debug.sleep = rows[0];
      // The longest sleep that ended on a day is that day's night (naps don't replace it).
      const best = new Map<string, number>();
      for (const r of rows) {
        const s = (r.sleep ?? r) as Record<string, unknown>;
        const interval = (s.interval ?? {}) as Record<string, unknown>;
        const summary = (s.summary ?? {}) as Record<string, unknown>;
        const d = dayOf(interval.civilEndTime ?? interval.endTime);
        const asleep = num(summary.minutesAsleep);
        if (!inRange(d) || asleep === null || asleep <= (best.get(d) ?? 0)) continue;
        best.set(d, asleep);
        const stage = (type: string) => {
          const st = ((summary.stagesSummary ?? []) as Record<string, unknown>[]).find((x) => x.type === type);
          return st ? num(st.minutes) : null;
        };
        Object.assign(at(d), {
          sleep_min: Math.round(asleep),
          sleep_deep_min: stage('DEEP'),
          sleep_rem_min: stage('REM'),
          sleep_light_min: stage('LIGHT'),
          sleep_awake_min: stage('AWAKE') ?? num(summary.minutesAwake),
          bed_at: typeof interval.startTime === 'string' ? interval.startTime : null,
          wake_at: typeof interval.endTime === 'string' ? interval.endTime : null,
        });
      }
    }],
  ];

  for (const [name, run] of parts) {
    try {
      await run();
    } catch (e) {
      if (e instanceof Reconnect) throw e;
      errors.push(`${name}: ${String((e as Error).message ?? e).slice(0, 300)}`);
    }
  }

  const now = new Date().toISOString();
  const rows = [...days.entries()].map(([day, v]) => ({ user_id: userId, day, source: 'google', ...v, updated_at: now }));
  if (rows.length) {
    const { error } = await db.from('health_days').upsert(rows, { onConflict: 'user_id,day,source' });
    if (error) throw new Error(`save ${error.message}`);
  }
  await db
    .from('health_links')
    .update({ last_sync_at: now, last_error: errors.length ? errors.join(' | ').slice(0, 2000) : null, debug, updated_at: now })
    .eq('user_id', userId);
  return { days: rows.length, errors };
}

// ---------- One day, hour by hour ----------

const iso = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? v : null);
// A start and end time anywhere in a small object ({ startTime, endTime } or { interval: { startTime, endTime } }).
function timesOf(o: Record<string, unknown>): { start: string | null; end: string | null } {
  const start = iso(o.startTime) ?? iso(o.start), end = iso(o.endTime) ?? iso(o.end);
  if (start && end) return { start, end };
  for (const v of Object.values(o)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const t = timesOf(v as Record<string, unknown>);
      if (t.start && t.end) return t;
    }
  }
  return { start, end };
}
const STAGES = ['AWAKE', 'LIGHT', 'DEEP', 'REM', 'ASLEEP', 'RESTLESS'];
function stageType(o: Record<string, unknown>): string | null {
  for (const v of Object.values(o)) {
    if (typeof v === 'string' && STAGES.includes(v)) return v;
    if (typeof v === 'string') {
      const hit = STAGES.find((s) => v.endsWith(`_${s}`) || v === s);
      if (hit) return hit;
    }
  }
  return null;
}

async function dayDetail(userId: string, refresh: string, day: string, start: string, end: string) {
  const { access_token } = await token({ grant_type: 'refresh_token', refresh_token: refresh });
  const access = String(access_token);
  const debug: Record<string, unknown> = {};
  const hours = Array.from({ length: 24 }, (_, i) => ({
    start: new Date(Date.parse(start) + i * 3600_000).toISOString(),
    steps: null as number | null,
    calories: null as number | null,
    hrAvg: null as number | null,
    hrMin: null as number | null,
    hrMax: null as number | null,
  }));
  const until = new Date(Math.min(Date.parse(end), Date.now())).toISOString();
  const slot = (r: Record<string, unknown>) => {
    const t = Date.parse(String(r.startTime ?? ''));
    const i = Math.floor((t - Date.parse(start)) / 3600_000);
    return Number.isFinite(i) && i >= 0 && i < 24 ? hours[i] : null;
  };
  const rollUp = async (type: string) =>
    itemsOf(await call(access, `${type}/dataPoints:rollUp`, { body: { range: { startTime: start, endTime: until }, windowSize: '3600s' } }));

  const parts: [string, () => Promise<unknown>][] = [
    ['steps', async () => {
      for (const r of await rollUp('steps')) {
        const h = slot(r), v = pick(r.steps ?? r, /count/i);
        if (h && v !== null) h.steps = Math.round(v);
      }
    }],
    ['total-calories', async () => {
      for (const r of await rollUp('total-calories')) {
        const h = slot(r), v = pick(r.totalCalories ?? r, /kcal/i);
        if (h && v !== null) h.calories = Math.round(v);
      }
    }],
    ['heart-rate', async () => {
      const rows = await rollUp('heart-rate');
      debug.hourHr = rows[0];
      for (const r of rows) {
        const h = slot(r), hr = (r.heartRate ?? r) as Record<string, unknown>;
        if (!h) continue;
        h.hrAvg = round1(pick(hr, /avg$/i));
        h.hrMin = round1(pick(hr, /min$/i));
        h.hrMax = round1(pick(hr, /max$/i));
      }
    }],
    ['sleep', async () => {
      const rows = await list(access, 'sleep', `sleep.interval.civil_end_time >= "${day}T00:00:00" AND sleep.interval.civil_end_time < "${addDays(day, 1)}T00:00:00"`);
      let best: Record<string, unknown> | null = null, bestMin = 0;
      for (const r of rows) {
        const s = (r.sleep ?? r) as Record<string, unknown>;
        const m = num(((s.summary ?? {}) as Record<string, unknown>).minutesAsleep) ?? 0;
        if (m > bestMin) (best = s), (bestMin = m);
      }
      if (!best) return null;
      const stages = ((best.stages ?? []) as Record<string, unknown>[]).flatMap((st) => {
        const t = timesOf(st), type = stageType(st);
        return t.start && t.end && type ? [{ type, start: t.start, end: t.end }] : [];
      });
      debug.dayStage = (best.stages as unknown[] | undefined)?.[0];
      const t = timesOf((best.interval ?? {}) as Record<string, unknown>);
      return { start: t.start, end: t.end, minutes: bestMin, stages };
    }],
  ];
  const out: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const [name, run] of parts) {
    try {
      const r = await run();
      if (name === 'sleep') out.sleep = r;
    } catch (e) {
      if (e instanceof Reconnect) throw e;
      errors.push(`${name}: ${String((e as Error).message ?? e).slice(0, 200)}`);
    }
  }

  // Right now: the latest minute with a heart rate in the last 30 minutes (today only).
  let now: { bpm: number; at: string } | null = null;
  if (Date.parse(end) > Date.now()) {
    try {
      const from = new Date(Date.now() - 30 * 60_000).toISOString();
      const rows = itemsOf(await call(access, 'heart-rate/dataPoints:rollUp', { body: { range: { startTime: from, endTime: new Date().toISOString() }, windowSize: '60s' } }));
      for (const r of rows) {
        const bpm = pick((r.heartRate ?? r) as Record<string, unknown>, /avg/i);
        const at = iso(r.endTime) ?? iso(r.startTime);
        if (bpm !== null && at && (!now || at > now.at)) now = { bpm: Math.round(bpm), at };
      }
    } catch (e) {
      if (e instanceof Reconnect) throw e;
      errors.push(`now: ${String((e as Error).message ?? e).slice(0, 200)}`);
    }
  }

  const { data: link } = await db.from('health_links').select('debug').eq('user_id', userId).maybeSingle();
  await db
    .from('health_links')
    .update({ debug: { ...((link?.debug as Record<string, unknown>) ?? {}), ...debug, dayErrors: errors.length ? errors : undefined } })
    .eq('user_id', userId);
  return { hours, sleep: out.sleep ?? null, now, errors: errors.length };
}

// ---------- One workout's heart rate ----------

/** A part of the workout from the app's timeline: t = seconds from the start; k = leadin, work, rest, pause or
 *  idle; b = the block's log index; n = the set or round. Each part lasts until the next one. */
export interface Mark {
  t: number;
  k: string;
  b?: number;
  n?: number;
}
type Span = Mark & { end: number };

export interface Rest {
  b?: number;
  n?: number;
  t: number; // when the rest started, seconds from the start
  sec: number; // how long it lasted
  from: number; // the heart rate as the work ended
  at60: number | null; // a minute later (rests of 55 seconds or more)
  drop: number | null; // from - at60: the higher, the faster the recovery
}

export interface HeartSummary {
  avg: number;
  min: number;
  max: number;
  coverage: number; // the share of the workout with heart rate (0 to 1)
  maxHr: number; // what the zones are counted from
  maxHrFrom: 'age' | 'session' | 'default';
  zones: number[]; // seconds in zones 1 to 5: 50-60, 60-70, 70-80, 80-90 and 90+ % of maxHr
  peak: { t: number; bpm: number; k?: string; b?: number; n?: number };
  blocks: { b: number; avg: number; max: number; workSec: number }[];
  rests: Rest[];
  recovery: { avg: number; first: number; last: number; count: number } | null;
}

const BUCKET_SEC = 5;
const MAX_WORKOUT_MS = 6 * 3600_000;
const KINDS = ['leadin', 'work', 'rest', 'pause', 'idle'];

/** The heart rate samples as [seconds from start, bpm], averaged into 5 second buckets. */
export function bucket(samples: { at: number; bpm: number }[], startMs: number, endMs: number): [number, number][] {
  const sums = new Map<number, [number, number]>();
  for (const { at, bpm } of samples) {
    if (at < startMs || at >= endMs || !(bpm > 0 && bpm < 300)) continue;
    const t = Math.floor((at - startMs) / 1000 / BUCKET_SEC) * BUCKET_SEC;
    const s = sums.get(t) ?? [0, 0];
    sums.set(t, [s[0] + bpm, s[1] + 1]);
  }
  return [...sums.entries()].sort((a, b) => a[0] - b[0]).map(([t, [sum, n]]) => [t, Math.round(sum / n)]);
}

/** The app's timeline, checked, as parts with an end. */
export function spansOf(timeline: unknown, durationSec: number): Span[] {
  if (!Array.isArray(timeline)) return [];
  const marks = timeline
    .slice(0, 2000)
    .filter((m): m is Mark => !!m && typeof m === 'object' && Number.isFinite(m.t) && KINDS.includes(m.k))
    .map((m) => ({ t: Number(m.t), k: m.k, ...(Number.isInteger(m.b) ? { b: m.b } : {}), ...(Number.isInteger(m.n) ? { n: m.n } : {}) }))
    .sort((a, b) => a.t - b.t);
  return marks.flatMap((m, i) => {
    const end = Math.min(durationSec, i + 1 < marks.length ? marks[i + 1].t : durationSec);
    return end > m.t ? [{ ...m, end }] : [];
  });
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** The numbers of one workout's heart rate: overall, zones, the peak, each block, and the recovery in each rest. */
export function heartSummary(series: [number, number][], spans: Span[], durationSec: number, age?: number): HeartSummary | null {
  if (series.length === 0) return null;
  const bpms = series.map(([, b]) => b);
  const max = Math.max(...bpms);
  const byAge = age && age >= 10 && age <= 100 ? 220 - age : null;
  const maxHr = Math.max(byAge ?? 190, max);
  const maxHrFrom = max > (byAge ?? 190) ? 'session' : byAge ? 'age' : 'default';

  const zones = [0, 0, 0, 0, 0];
  for (const [, b] of series) {
    const z = Math.floor(((b / maxHr) * 100 - 50) / 10);
    if (z >= 0) zones[Math.min(4, z)] += BUCKET_SEC;
  }

  const spanAt = (t: number) => spans.find((s) => t >= s.t && t < s.end);
  const [peakT, peakBpm] = series.reduce((best, x) => (x[1] > best[1] ? x : best));
  const ps = spanAt(peakT);
  const peak = { t: peakT, bpm: peakBpm, ...(ps ? { k: ps.k, ...(ps.b != null ? { b: ps.b } : {}), ...(ps.n != null ? { n: ps.n } : {}) } : {}) };

  const inRange = (from: number, to: number) => series.filter(([t]) => t >= from && t < to).map(([, b]) => b);
  const blockIds = [...new Set(spans.filter((s) => s.b != null).map((s) => s.b!))].sort((a, b) => a - b);
  const blocks = blockIds.flatMap((b) => {
    const work = spans.filter((s) => s.b === b && s.k === 'work');
    const vals = work.flatMap((s) => inRange(s.t, s.end));
    if (!vals.length) return [];
    return [{ b, avg: Math.round(mean(vals)), max: Math.max(...vals), workSec: Math.round(work.reduce((a, s) => a + s.end - s.t, 0)) }];
  });

  // Rests after work: inside a block (between sets or rounds) and the breaks between blocks. A rest runs
  // from the end of the work until the next work, through any pause, review screen or lead-in on the way
  // (a pause in the middle of a set isn't a rest). Labelled with the set or round it came after.
  const rests: Rest[] = [];
  spans.forEach((w, i) => {
    const next = spans[i + 1];
    if (w.k !== 'work' || !next || (next.k !== 'rest' && next.k !== 'idle')) return;
    let j = i + 1;
    while (j < spans.length && spans[j].k !== 'work') j++;
    const start = next.t;
    const end = j < spans.length ? spans[j].t : spans[j - 1].end;
    if (end - start < 15) return;
    const near = inRange(start - 10, start + 5);
    if (!near.length) return;
    const from = Math.max(...near);
    const sec = Math.round(end - start);
    const after = sec >= 55 ? inRange(start + 55, Math.min(start + 66, end)) : [];
    const at60 = after.length ? Math.round(mean(after)) : null;
    rests.push({ ...(w.b != null ? { b: w.b } : {}), ...(w.n != null ? { n: w.n } : {}), t: start, sec, from, at60, drop: at60 != null ? from - at60 : null });
  });
  const drops = rests.flatMap((r) => (r.drop != null ? [r.drop] : []));
  const recovery = drops.length ? { avg: Math.round(mean(drops)), first: drops[0], last: drops[drops.length - 1], count: drops.length } : null;

  // A sample covers the 15 seconds around it: Google sends every few seconds, so gaps mean no data.
  const covered = new Set<number>();
  for (const [t] of series) for (let x = Math.max(0, t - 5); x < t + 10; x += BUCKET_SEC) covered.add(x);
  const coverage = durationSec > 0 ? Math.min(1, Math.round(((covered.size * BUCKET_SEC) / durationSec) * 100) / 100) : 0;

  return { avg: Math.round(mean(bpms)), min: Math.min(...bpms), max, coverage, maxHr, maxHrFrom, zones, peak, blocks, rests, recovery };
}

// The time of a heart rate sample: { sampleTime: { physicalTime } } or the first time in it.
function sampleAt(o: Record<string, unknown>): number | null {
  const st = (o.sampleTime ?? o.time) as Record<string, unknown> | string | undefined;
  const direct = typeof st === 'string' ? iso(st) : st && typeof st === 'object' ? iso(st.physicalTime) : null;
  if (direct) return Date.parse(direct);
  for (const v of Object.values(o)) {
    if (iso(v)) return Date.parse(v as string);
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const t = sampleAt(v as Record<string, unknown>);
      if (t != null) return t;
    }
  }
  return null;
}

async function workoutHeart(userId: string, refresh: string, w: { id: string; start: number; end: number; timeline: unknown; age?: number }) {
  const { access_token } = await token({ grant_type: 'refresh_token', refresh_token: refresh });
  const access = String(access_token);
  const from = new Date(w.start).toISOString(), to = new Date(w.end).toISOString();
  const rows = await list(access, 'heart-rate', `heart_rate.sample_time.physical_time >= "${from}" AND heart_rate.sample_time.physical_time < "${to}"`, 10000);
  const samples = rows.flatMap((r) => {
    const hr = (r.heartRate ?? r) as Record<string, unknown>;
    const at = sampleAt(hr) ?? sampleAt(r), bpm = pick(hr, /beatsPerMinute|bpm/i);
    return at != null && bpm != null ? [{ at, bpm }] : [];
  });
  const durationSec = Math.round((w.end - w.start) / 1000);
  const series = bucket(samples, w.start, w.end);
  const summary = heartSummary(series, spansOf(w.timeline, durationSec), durationSec, w.age);

  const { data: link } = await db.from('health_links').select('debug').eq('user_id', userId).maybeSingle();
  await db.from('health_links').update({ debug: { ...((link?.debug as Record<string, unknown>) ?? {}), workoutHr: rows[0] ?? null } }).eq('user_id', userId);
  if (!summary) return { ok: true, pending: true, samples: [], summary: null, calories: null };

  let calories: number | null = null;
  try {
    const cal = itemsOf(await call(access, 'total-calories/dataPoints:rollUp', { body: { range: { startTime: from, endTime: to }, windowSize: `${durationSec}s` } }));
    const kcal = cal.reduce((a, r) => a + (pick(r.totalCalories ?? r, /kcal/i) ?? 0), 0);
    calories = kcal > 0 ? Math.round(kcal) : null;
  } catch (e) {
    if (e instanceof Reconnect) throw e;
  }

  await db.from('workout_heart').upsert(
    { user_id: userId, workout_id: w.id, started_at: from, duration_sec: durationSec, samples: series, summary, calories, updated_at: new Date().toISOString() },
    { onConflict: 'user_id,workout_id' },
  );
  return { ok: true, pending: false, samples: series, summary, calories };
}

// ---------- Saving a workout in Google Health ----------

/** A SadBarz workout as a Google Health exercise session: Calisthenics, with its pauses (from the timeline). */
export function exerciseBody(w: { start: number; end: number; timeline: unknown }, utcOffsetMin = 0) {
  const durationSec = Math.round((w.end - w.start) / 1000);
  const pauses = spansOf(w.timeline, durationSec).filter((p) => p.k === 'pause');
  const paused = pauses.reduce((a, p) => a + (p.end - p.t), 0);
  const offset = `${Math.round(utcOffsetMin * 60)}s`;
  const at = (sec: number) => new Date(w.start + Math.round(sec * 1000)).toISOString();
  const event = (sec: number, type: string) => ({ eventTime: at(sec), eventUtcOffset: offset, exerciseEventType: type });
  return {
    dataSource: { recordingMethod: 'ACTIVELY_MEASURED', platform: 'GOOGLE_WEB_API' },
    exercise: {
      interval: { startTime: at(0), startUtcOffset: offset, endTime: at(durationSec), endUtcOffset: offset },
      exerciseType: 'CALISTHENICS',
      activeDuration: `${Math.max(0, Math.round(durationSec - paused))}s`,
      exerciseEvents: [event(0, 'START'), ...pauses.flatMap((p) => [event(p.t, 'PAUSE'), event(p.end, 'RESUME')]), event(durationSec, 'STOP')],
    },
  };
}

async function exportWorkout(
  userId: string,
  link: { refresh_token: string; scopes?: string | null },
  w: { id: string; start: number; end: number; timeline: unknown; utcOffsetMin: number },
): Promise<{ ok: true; exported: boolean; reason?: 'done' | 'scope' | 'failed' }> {
  const { data: done } = await db.from('workout_exports').select('workout_id').eq('user_id', userId).eq('workout_id', w.id).maybeSingle();
  if (done) return { ok: true, exported: false, reason: 'done' };
  if (!String(link.scopes ?? '').includes(WRITE_SCOPE)) return { ok: true, exported: false, reason: 'scope' };
  const { access_token } = await token({ grant_type: 'refresh_token', refresh_token: link.refresh_token });
  let saved: Record<string, unknown>;
  try {
    saved = await call(String(access_token), 'exercise/dataPoints', { body: exerciseBody(w, w.utcOffsetMin) });
  } catch (e) {
    if (e instanceof Reconnect) throw e;
    // kept to see what Google didn't like
    const { data: l } = await db.from('health_links').select('debug').eq('user_id', userId).maybeSingle();
    await db.from('health_links').update({ debug: { ...((l?.debug as Record<string, unknown>) ?? {}), exportError: String((e as Error).message ?? e).slice(0, 500) } }).eq('user_id', userId);
    return { ok: true, exported: false, reason: 'failed' };
  }
  await db.from('workout_exports').upsert(
    { user_id: userId, workout_id: w.id, google_name: typeof saved.name === 'string' ? saved.name : null, exported_at: new Date().toISOString() },
    { onConflict: 'user_id,workout_id' },
  );
  return { ok: true, exported: true };
}

// ---------- The request ----------

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: authError } = await db.auth.getUser(jwt);
  const user = auth?.user;
  if (authError || !user) return json({ error: 'auth' }, 401);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const configured = !!(CLIENT_ID && CLIENT_SECRET);
  // Health is a Pro feature. Free accounts can still see their status and disconnect (e.g. after leaving Pro).
  const pro = user.app_metadata?.plan === 'pro' || user.app_metadata?.admin === true;
  if (!pro && body.action !== 'status' && body.action !== 'disconnect') return json({ error: 'pro' }, 403);
  const { data: link } = await db.from('health_links').select('*').eq('user_id', user.id).maybeSingle();
  const today = isDay(body.today) ? body.today : new Date().toISOString().slice(0, 10);
  const tomorrow = addDays(today, 1);

  try {
    switch (body.action) {
      case 'status':
        return json({
          configured,
          connected: !!link?.refresh_token,
          lastSync: link?.last_sync_at ?? null,
          error: link?.refresh_token ? (link.last_error ?? null) : null,
          canWrite: !!link?.refresh_token && String(link.scopes ?? '').includes(WRITE_SCOPE),
        });

      case 'start': {
        if (!configured) return json({ error: 'config' }, 500);
        const redirect = String(body.redirect ?? '');
        if (!REDIRECTS.some((r) => r.test(redirect))) return json({ error: 'redirect' }, 400);
        const state = `health.${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await db.from('health_links').upsert({ user_id: user.id, state, state_at: now, updated_at: now }, { onConflict: 'user_id' });
        const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        url.search = new URLSearchParams({
          client_id: CLIENT_ID,
          redirect_uri: redirect,
          response_type: 'code',
          scope: SCOPES.join(' '),
          access_type: 'offline',
          prompt: 'consent',
          state,
        }).toString();
        return json({ url: url.toString() });
      }

      case 'finish': {
        if (!configured) return json({ error: 'config' }, 500);
        const redirect = String(body.redirect ?? '');
        const fresh = link?.state_at && Date.now() - Date.parse(link.state_at) < STATE_MS;
        if (!link?.state || link.state !== body.state || !fresh || typeof body.code !== 'string') return json({ error: 'state' }, 400);
        if (!REDIRECTS.some((r) => r.test(redirect))) return json({ error: 'redirect' }, 400);
        const t = await token({ grant_type: 'authorization_code', code: body.code, redirect_uri: redirect });
        const refresh = typeof t.refresh_token === 'string' ? t.refresh_token : link.refresh_token;
        if (!refresh) return json({ error: 'refresh' }, 400);
        const now = new Date().toISOString();
        await db
          .from('health_links')
          .update({ refresh_token: refresh, scopes: String(t.scope ?? ''), state: null, state_at: null, connected_at: now, last_error: null, updated_at: now })
          .eq('user_id', user.id);
        const r = await sync(user.id, refresh, addDays(tomorrow, -FIRST_DAYS), tomorrow);
        return json({ ok: true, days: r.days });
      }

      case 'sync': {
        if (!configured) return json({ error: 'config' }, 500);
        if (!link?.refresh_token) return json({ error: 'reconnect' }, 409);
        // From two days before the last sync (late watch syncs fill in), at most MAX_DAYS back.
        const back = Number(body.days) > 0 ? Math.min(MAX_DAYS, Math.round(Number(body.days))) : 0;
        let from = back
          ? addDays(tomorrow, -back)
          : link.last_sync_at
            ? addDays(String(link.last_sync_at).slice(0, 10), -2)
            : addDays(tomorrow, -FIRST_DAYS);
        if (from < addDays(tomorrow, -MAX_DAYS)) from = addDays(tomorrow, -MAX_DAYS);
        if (from >= tomorrow) from = today;
        const r = await sync(user.id, link.refresh_token, from, tomorrow);
        return json({ ok: true, days: r.days });
      }

      case 'day': {
        if (!configured) return json({ error: 'config' }, 500);
        if (!link?.refresh_token) return json({ error: 'reconnect' }, 409);
        const start = iso(body.start), end = iso(body.end);
        if (!isDay(body.day) || !start || !end || Date.parse(end) - Date.parse(start) > 26 * 3600_000 || Date.parse(end) <= Date.parse(start)) {
          return json({ error: 'range' }, 400);
        }
        return json(await dayDetail(user.id, link.refresh_token, body.day, start, end));
      }

      case 'workout':
      case 'export': {
        if (!configured) return json({ error: 'config' }, 500);
        if (!link?.refresh_token) return json({ error: 'reconnect' }, 409);
        const id = typeof body.workoutId === 'string' ? body.workoutId : '';
        const start = Number(body.start), end = Number(body.end);
        if (!/^[\w-]{1,64}$/.test(id) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > MAX_WORKOUT_MS || end > Date.now() + 60_000) {
          return json({ error: 'range' }, 400);
        }
        if (body.action === 'export') {
          const offset = Number(body.utcOffsetMin);
          const utcOffsetMin = Number.isFinite(offset) && Math.abs(offset) <= 14 * 60 ? Math.round(offset) : 0;
          return json(await exportWorkout(user.id, link, { id, start, end, timeline: body.timeline, utcOffsetMin }));
        }
        const age = Number(body.age);
        return json(await workoutHeart(user.id, link.refresh_token, { id, start, end, timeline: body.timeline, age: Number.isFinite(age) ? age : undefined }));
      }

      case 'disconnect': {
        if (link?.refresh_token) {
          await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(link.refresh_token)}`, { method: 'POST' }).catch(() => {});
        }
        await db.from('health_links').delete().eq('user_id', user.id);
        await db.from('health_days').delete().eq('user_id', user.id).eq('source', 'google');
        await db.from('workout_heart').delete().eq('user_id', user.id);
        // workout_exports stays: it only says which workouts are already in Google, so a reconnect doesn't save them twice
        return json({ ok: true });
      }

      default:
        return json({ error: 'action' }, 400);
    }
  } catch (e) {
    if (e instanceof Reconnect) {
      await db.from('health_links').update({ refresh_token: null, last_error: 'reconnect', updated_at: new Date().toISOString() }).eq('user_id', user.id);
      return json({ error: 'reconnect' }, 409);
    }
    console.error('health-google', e);
    await db.from('health_links').update({ last_error: String((e as Error).message ?? e).slice(0, 2000), updated_at: new Date().toISOString() }).eq('user_id', user.id);
    return json({ error: 'failed' }, 500);
  }
});
