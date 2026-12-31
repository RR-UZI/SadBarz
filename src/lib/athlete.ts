// What the athlete profile (design D) shows besides the stats: progress to the next level, the top lifts,
// each record's history, and this week's training days. Everything comes from the profile, the records
// and the workout log; nothing here is made up.
import type { Exercise, Level, MaxReps, PersonalRecord, Workout } from '../types';
import { DAY_MS, startOfDay, startOfWeek } from './util';

// ---------- Level ----------

const ORDER: Level[] = ['beginner', 'intermediate', 'advanced'];

// The max reps needed for each level (the same lines as levelFromTest in lib/profile): either enough
// muscle ups, or enough pull ups and dips together.
const NEEDS: Record<Exclude<Level, 'beginner'>, { muscleUps: number; pullUps: number; dips: number }> = {
  intermediate: { muscleUps: 1, pullUps: 6, dips: 8 },
  advanced: { muscleUps: 5, pullUps: 15, dips: 20 },
};

export interface LevelProgress {
  level: Level;
  /** null at the top level. */
  next: Level | null;
  /** 0 to 1. Unknown (null) without a max reps test. */
  progress: number | null;
  /** What's missing on the max reps test to reach `next` (only the path that is closer). */
  missing?: { muscleUps: number } | { pullUps: number; dips: number };
}

export function levelProgress(level: Level, maxReps?: MaxReps): LevelProgress {
  const next = ORDER[ORDER.indexOf(level) + 1] ?? null;
  if (!next) return { level, next: null, progress: 1 };
  if (!maxReps) return { level, next, progress: null };
  const need = NEEDS[next as Exclude<Level, 'beginner'>];
  const mu = Math.min(1, maxReps.muscleUps / need.muscleUps);
  const pd = Math.min(1, maxReps.pullUps / need.pullUps, maxReps.dips / need.dips);
  const progress = Math.max(mu, pd);
  // Show the path that's closer; muscle ups win a tie because it's one number.
  const missing =
    mu >= pd
      ? { muscleUps: Math.max(0, need.muscleUps - maxReps.muscleUps) }
      : { pullUps: Math.max(0, need.pullUps - maxReps.pullUps), dips: Math.max(0, need.dips - maxReps.dips) };
  return { level, next, progress, missing };
}

// ---------- Records ----------

/** Times are better when lower; everything else when higher. */
export function isBetter(unit: PersonalRecord['unit'], a: number, b: number) {
  return unit === 'time' ? a < b : a > b;
}

const sameRecord = (a: Pick<PersonalRecord, 'name' | 'exerciseId' | 'unit'>, b: Pick<PersonalRecord, 'name' | 'exerciseId' | 'unit'>) =>
  a.unit === b.unit && (a.exerciseId && b.exerciseId ? a.exerciseId === b.exerciseId : a.name.trim().toLowerCase() === b.name.trim().toLowerCase());

/**
 * The records on top of the profile: weighted ones first (most kilos first), then the rest, newest first.
 * When the same move is saved more than once, only its best counts.
 */
export function topRecords(records: PersonalRecord[]): PersonalRecord[] {
  const best: PersonalRecord[] = [];
  for (const r of records) {
    const i = best.findIndex((b) => sameRecord(b, r));
    if (i < 0) best.push(r);
    else if (isBetter(r.unit, r.value, best[i]!.value) || (r.value === best[i]!.value && (r.reps ?? 0) > (best[i]!.reps ?? 0))) best[i] = r;
  }
  return best.sort((a, b) => {
    if ((a.unit === 'kg') !== (b.unit === 'kg')) return a.unit === 'kg' ? -1 : 1;
    if (a.unit === 'kg' && b.unit === 'kg' && a.value !== b.value) return b.value - a.value;
    return b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt;
  });
}

export interface HistoryPoint {
  /** Noon of the day, local time. */
  at: number;
  value: number;
  reps?: number;
  /** Saved by hand, or found in a workout. */
  from: 'record' | 'workout';
  /** The record's id when it was saved by hand. */
  id?: string;
}

const noon = (day: string) => new Date(`${day}T12:00:00`).getTime();

/**
 * How a record got where it is: every time it was beaten, oldest first. It reads the records saved
 * with the same move and type, and, when the record is linked to an exercise, the sets in the log.
 */
export function recordHistory(
  rec: PersonalRecord,
  records: PersonalRecord[],
  workouts: Workout[],
  exerciseById: (id: string) => Exercise | undefined,
): HistoryPoint[] {
  const points: HistoryPoint[] = records.filter((r) => sameRecord(r, rec)).map((r) => ({ at: noon(r.date), value: r.value, reps: r.reps, from: 'record', id: r.id }));
  const kind = rec.exerciseId ? exerciseById(rec.exerciseId)?.kind : undefined;
  if (rec.exerciseId && kind && rec.unit !== 'time') {
    for (const w of workouts) {
      let best: HistoryPoint | undefined;
      for (const block of w.blocks) {
        if (block.status !== 'done') continue;
        for (const e of block.entries) {
          if (e.exerciseId !== rec.exerciseId || e.rounds <= 0) continue;
          let value: number | undefined;
          let reps: number | undefined;
          if (rec.unit === 'kg' && e.weightKg && e.weightKg > 0) [value, reps] = [e.weightKg, e.reps];
          else if (rec.unit === 'reps' && kind === 'reps' && !e.weightKg && e.reps) value = e.reps;
          else if (rec.unit === 'sec' && kind === 'hold' && e.seconds) value = e.seconds;
          if (value && (!best || value > best.value || (value === best.value && (reps ?? 0) > (best.reps ?? 0)))) {
            best = { at: w.startedAt, value, reps, from: 'workout' };
          }
        }
      }
      if (best) points.push(best);
    }
  }
  points.sort((a, b) => a.at - b.at || (a.from === 'record' ? -1 : 1));
  // Keep only the times it got better (more reps with the same weight counts too).
  const kept: HistoryPoint[] = [];
  for (const p of points) {
    const top = kept[kept.length - 1];
    if (!top || isBetter(rec.unit, p.value, top.value) || (rec.unit === 'kg' && p.value === top.value && (p.reps ?? 0) > (top.reps ?? 0))) kept.push(p);
  }
  return kept;
}

/** How much better the record is than the first time it was written down or logged (0 with one mark). */
export function recordGain(unit: PersonalRecord['unit'], history: HistoryPoint[]): number {
  if (history.length < 2) return 0;
  const first = history[0]!.value;
  const last = history[history.length - 1]!.value;
  return unit === 'time' ? first - last : last - first;
}

// ---------- This week ----------

export type DayState = 'done' | 'today' | 'planned' | 'rest';

/** Monday to Sunday of this week: trained, today, a training day still to come, or nothing. */
export function weekDays(workouts: Workout[], trainingDays: number[], now = Date.now()): { state: DayState; trained: boolean }[] {
  const monday = startOfWeek(now);
  const today = Math.round((startOfDay(now) - monday) / DAY_MS);
  const trained = new Set(workouts.filter((w) => w.startedAt >= monday).map((w) => Math.round((startOfDay(w.startedAt) - monday) / DAY_MS)));
  return Array.from({ length: 7 }, (_, i) => {
    const did = trained.has(i);
    const state: DayState = did ? 'done' : i === today ? 'today' : i > today && trainingDays.includes(i) ? 'planned' : 'rest';
    return { state, trained: did };
  });
}

/** When the first workout was logged, or null without any. */
export function trainingSince(workouts: Workout[]): number | null {
  return workouts.length ? Math.min(...workouts.map((w) => w.startedAt)) : null;
}
