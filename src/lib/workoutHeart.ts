// A workout's heart rate (Pro, with Google Health connected): read from the watch for the workout's time,
// lined up with its blocks, sets and rests (the workout's timeline). The health-google function reads it
// from Google and saves it in workout_heart; after that the app reads it from there.
import { enqueueExport, flushExports, type ExportBody, type SendResult } from './exportQueue';
import { fn } from './health';
import { supabase } from './supabase';
import { spans } from './timeline';
import type { Workout } from '../types';

export interface HeartRest {
  b?: number;
  n?: number;
  t: number; // seconds from the start
  sec: number;
  from: number; // bpm as the work ended
  at60: number | null; // a minute later
  drop: number | null; // from - at60
}

export interface HeartSummary {
  avg: number;
  min: number;
  max: number;
  coverage: number; // 0 to 1
  maxHr: number;
  maxHrFrom: 'age' | 'session' | 'default';
  zones: number[]; // seconds in zones 1 to 5
  peak: { t: number; bpm: number; k?: string; b?: number; n?: number };
  blocks: { b: number; avg: number; max: number; workSec: number }[];
  rests: HeartRest[];
  recovery: { avg: number; first: number; last: number; count: number } | null;
}

export interface WorkoutHeart {
  samples: [number, number][]; // [seconds from the start, bpm], every 5 seconds
  summary: HeartSummary;
  calories: number | null;
}

/** Saved heart rate for these workouts (by workout id), for the history list. */
export async function savedHeart(userId: string, workoutIds: string[]): Promise<Map<string, WorkoutHeart>> {
  const out = new Map<string, WorkoutHeart>();
  if (!supabase || workoutIds.length === 0) return out;
  const { data, error } = await supabase.from('workout_heart').select('workout_id, samples, summary, calories').eq('user_id', userId).in('workout_id', workoutIds);
  if (error) throw error;
  for (const r of data ?? []) out.set(r.workout_id as string, { samples: r.samples as [number, number][], summary: r.summary as HeartSummary, calories: (r.calories as number | null) ?? null });
  return out;
}

/**
 * Reads a finished workout's heart rate from Google (and saves it). null = not there yet: the watch hasn't
 * synced that time to Google, so ask again later.
 */
export async function fetchHeart(w: Workout, age?: number): Promise<WorkoutHeart | null> {
  if (!supabase) return previewHeart(w, age);
  const r = await fn({ action: 'workout', workoutId: w.id, start: w.startedAt, end: w.finishedAt, timeline: w.timeline ?? [], age });
  if (r.pending || !r.summary) return null;
  return { samples: r.samples as [number, number][], summary: r.summary as HeartSummary, calories: (r.calories as number | null) ?? null };
}

// ---------- For the chart ----------

/** The heart rate zone (1 to 5) of a bpm: 50-60, 60-70, 70-80, 80-90 and 90+ % of maxHr. 0 = below zone 1. */
export function zoneOf(bpm: number, maxHr: number): number {
  const z = Math.floor(((bpm / maxHr) * 100 - 50) / 10) + 1;
  return Math.max(0, Math.min(5, z));
}

/** The samples as `count` columns across the workout, each with its highest bpm (null where there's none). */
export function heartColumns(samples: [number, number][], totalSec: number, count: number): (number | null)[] {
  const cols: (number | null)[] = Array(count).fill(null);
  if (totalSec <= 0) return cols;
  for (const [t, bpm] of samples) {
    const i = Math.min(count - 1, Math.floor((t / totalSec) * count));
    if (i >= 0) cols[i] = Math.max(cols[i] ?? 0, bpm);
  }
  return cols;
}

// ---------- Preview: a made-up heart rate that follows the timeline ----------

function previewHeart(w: Workout, age = 30): WorkoutHeart | null {
  const total = Math.round((w.finishedAt - w.startedAt) / 1000);
  const parts = spans(w.timeline, total);
  if (total < 10) return null;
  const maxHr = 220 - age;
  const samples: [number, number][] = [];
  let bpm = 85;
  let seed = w.startedAt % 997;
  const noise = () => ((seed = (seed * 31 + 7) % 997) / 997 - 0.5) * 4;
  for (let t = 0; t < total; t += 5) {
    const k = parts.find((p) => t >= p.start && t < p.end)?.k ?? 'work';
    const target = k === 'work' ? maxHr * 0.86 : k === 'leadin' ? 100 : 92;
    bpm += (target - bpm) * (k === 'work' ? 0.18 : 0.12);
    samples.push([t, Math.round(bpm + noise())]);
  }
  const values = samples.map(([, b]) => b);
  const max = Math.max(...values);
  const peakAt = samples.find(([, b]) => b === max)![0];
  const zones = [0, 0, 0, 0, 0];
  for (const b of values) {
    const z = zoneOf(b, maxHr);
    if (z > 0) zones[z - 1] += 5;
  }
  const at = (t: number) => samples.find(([s]) => s >= t)?.[1] ?? null;
  const rests: HeartRest[] = parts
    .filter((p, i) => p.k === 'rest' && parts[i - 1]?.k === 'work' && p.end - p.start >= 15)
    .map((p) => {
      const from = at(p.start) ?? 0;
      const at60 = p.end - p.start >= 55 ? at(p.start + 60) : null;
      return { ...(p.b != null ? { b: p.b } : {}), ...(p.n != null ? { n: p.n } : {}), t: p.start, sec: Math.round(p.end - p.start), from, at60, drop: at60 != null ? from - at60 : null };
    });
  const drops = rests.flatMap((r) => (r.drop != null ? [r.drop] : []));
  const avg = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
  return {
    samples,
    calories: Math.round(total / 60 * 8),
    summary: {
      avg: avg(values),
      min: Math.min(...values),
      max,
      coverage: 1,
      maxHr,
      maxHrFrom: 'age',
      zones,
      peak: (() => {
        const p = parts.find((x) => peakAt >= x.start && peakAt < x.end);
        return { t: peakAt, bpm: max, ...(p ? { k: p.k, ...(p.b != null ? { b: p.b } : {}), ...(p.n != null ? { n: p.n } : {}) } : {}) };
      })(),
      blocks: w.blocks.map((_, b) => {
        const work = parts.filter((p) => p.b === b && p.k === 'work');
        const vals = samples.filter(([t]) => work.some((p) => t >= p.start && t < p.end)).map(([, v]) => v);
        return { b, avg: vals.length ? avg(vals) : 0, max: vals.length ? Math.max(...vals) : 0, workSec: Math.round(work.reduce((a, p) => a + p.end - p.start, 0)) };
      }).filter((x) => x.workSec > 0),
      rests,
      recovery: drops.length ? { avg: avg(drops), first: drops[0], last: drops[drops.length - 1], count: drops.length } : null,
    },
  };
}

const exportBody = (w: Workout): ExportBody => ({
  workoutId: w.id,
  start: w.startedAt,
  end: w.finishedAt,
  timeline: w.timeline ?? [],
  utcOffsetMin: -new Date(w.startedAt).getTimezoneOffset(),
});

async function sendExport(body: ExportBody): Promise<SendResult> {
  return fn({ action: 'export', ...body }).then(
    () => 'answered' as const,
    (e) => ((e as Error).message === 'offline' ? 'offline' : 'answered'),
  );
}

/**
 * Saves a finished workout in Google Health as a Calisthenics session (once; the server keeps which).
 * Quietly does nothing without a server, a connected watch or Pro. Without internet it waits on the
 * device and goes with retryExports when the connection is back.
 */
export async function exportToGoogle(w: Workout, userId: string): Promise<void> {
  if (!supabase) return;
  const body = exportBody(w);
  if ((await sendExport(body)) === 'offline') await enqueueExport(userId, body);
}

/** Sends the workouts that finished without internet. Returns how many still wait. */
export function retryExports(userId: string): Promise<number> {
  if (!supabase) return Promise.resolve(0);
  return flushExports(userId, sendExport);
}
