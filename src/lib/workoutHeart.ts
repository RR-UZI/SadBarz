// A workout's heart rate (Pro, with Google Health connected): read from the watch for the workout's time,
// lined up with its blocks, sets and rests (the workout's timeline). The health-google function reads it
// from Google and saves it in workout_heart; after that the app reads it from there.
import { fn } from './health';
import { supabase } from './supabase';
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
  if (!supabase) return null;
  const r = await fn({ action: 'workout', workoutId: w.id, start: w.startedAt, end: w.finishedAt, timeline: w.timeline ?? [], age });
  if (r.pending || !r.summary) return null;
  return { samples: r.samples as [number, number][], summary: r.summary as HeartSummary, calories: (r.calories as number | null) ?? null };
}
