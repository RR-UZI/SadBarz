// Weekly progression of a coach plan, worked out by the app so the athlete never adds anything by hand.
// The coach writes week 1 and puts a weekly step on what should go up (item.weekly: +kg, +reps, +seconds;
// block.weeklyRounds: +rounds). Each week the numbers come from the athlete's own workouts of that plan day:
// - last week's session completed (the block done with every round and target, not "max" and not paused):
//   one step up, from what they actually did when they did more;
// - missed it, or skipped the block: the same numbers;
// - didn't finish it: the same numbers; two weeks in a row not finishing it: one step back (never under week 1).
// Deload weeks (plan.deloadWeeks) have about 40% fewer reps, rounds and sets with the same weights, and don't
// progress. Nothing is saved: the week is worked out again from the plan and the workouts each time.
import type { Block, BlockItem, BlockLog, LogEntry, Routine, WeekChange, Workout } from '../types';
import { defaultEntries } from './blocks';
import { planTiming, type MyPlan } from './coach';
import { weekday } from './profile';
import { isoDay } from './records';

const DAY = 86_400_000;
const DELOAD = 0.6; // a deload week keeps 60% of the volume

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The plan day (0 = Monday) a workout was: the day whose routine it ran, else the day whose routine has the
 * same name, else (a routine from any version of the coach plan) the day it was done on. When Uzi approves a
 * change to the plan its routines get new ids, so workouts done before the change still count.
 */
export function planDayOf(plan: MyPlan, w: Workout): number | undefined {
  const d =
    plan.days.find((x) => x.routine.id === w.routineId) ??
    plan.days.find((x) => sameName(x.routine.name, w.routineName)) ??
    (w.routineId?.startsWith('rt_coach_') ? plan.days.find((x) => x.day === weekday(new Date(w.startedAt))) : undefined);
  return d?.day;
}

/** The plan week (1 = the first) a moment falls in; 0 before the plan starts. Local calendar days. */
export function planWeekOf(plan: MyPlan, ts: number): number {
  const [sy, sm, sd] = plan.startDate.split('-').map(Number);
  const d = new Date(ts);
  const since = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(sy, sm - 1, sd)) / DAY);
  return since < 0 ? 0 : Math.floor(since / 7) + 1;
}

export const isDeload = (plan: MyPlan, week: number) => !!plan.deloadWeeks?.includes(week);

// ---------- One block ----------

const roundKg = (kg: number) => Math.round(kg * 4) / 4;
const progresses = (b: Block) => !!b.weeklyRounds || itemsOf(b).some((it) => it.weekly);

/** The block's items in the order its log entries have them (see defaultEntries). */
function itemsOf(b: Block): BlockItem[] {
  return b.format === 'sets' ? b.rows.flatMap((r) => r.items) : b.items;
}

function mapItems(b: Block, fn: (it: BlockItem, i: number) => BlockItem): Block {
  let i = 0;
  if (b.format === 'sets') return { ...b, rows: b.rows.map((r) => ({ ...r, items: r.items.map((it) => fn(it, i++)) })) };
  return { ...b, items: b.items.map((it) => fn(it, i++)) };
}

/** The log entry for the block's i-th item: the one in its place, else the first of the same exercise. */
function entryFor(entries: LogEntry[], it: BlockItem, i: number): LogEntry | undefined {
  return entries[i]?.exerciseId === it.exerciseId ? entries[i] : entries.find((e) => e.exerciseId === it.exerciseId);
}

const roundsBlock = (b: Block) => b.format === 'emom' || b.format === 'tabata' || b.format === 'circuit' || b.format === 'fortime';

type Outcome = 'done' | 'failed' | 'missed';

/** Whether a log shows the block as planned, all of it, without it being all out. */
function completed(planned: Block, log: BlockLog): boolean {
  if (log.status !== 'done' || log.paused || log.feel === 'max') return false;
  if (planned.format === 'fortime' && log.forTime && log.forTime.timeSec == null) return false; // stopped by the cap
  const items = itemsOf(planned);
  return defaultEntries(planned).every((want, i) => {
    const got = entryFor(log.entries, items[i], i);
    if (!got) return false;
    if (got.rounds < want.rounds) return false;
    if (!items[i].max && want.reps != null && (got.reps ?? 0) < want.reps) return false;
    if (want.seconds != null && (got.seconds ?? 0) < want.seconds) return false;
    if (want.weightKg != null && (got.weightKg ?? 0) < want.weightKg - 0.01) return false;
    return true;
  });
}

function outcome(planned: Block, logs: BlockLog[]): { outcome: Outcome; log?: BlockLog } {
  const done = logs.find((l) => completed(planned, l));
  if (done) return { outcome: 'done', log: done };
  if (logs.some((l) => l.status === 'done')) return { outcome: 'failed' };
  return { outcome: 'missed' };
}

/** One step up, from what they did when it was more than planned. */
function stepUp(b: Block, log: BlockLog): Block {
  const items = itemsOf(b);
  const up = mapItems(b, (it, i) => {
    if (!it.weekly) return it;
    const got = entryFor(log.entries, items[i], i);
    const next = { ...it };
    if (it.weekly.kg && it.weightKg != null) next.weightKg = roundKg(Math.max(it.weightKg, got?.weightKg ?? 0) + it.weekly.kg);
    if (it.weekly.reps && it.reps != null && !it.max) next.reps = Math.max(it.reps, got?.reps ?? 0) + it.weekly.reps;
    if (it.weekly.seconds && it.seconds != null) next.seconds = Math.max(it.seconds, got?.seconds ?? 0) + it.weekly.seconds;
    return next;
  });
  return b.weeklyRounds && roundsBlock(b) ? { ...up, rounds: b.rounds + b.weeklyRounds } : up;
}

/** One step back, never under week 1 (`base`). */
function stepDown(b: Block, base: Block): Block {
  const baseItems = itemsOf(base);
  const down = mapItems(b, (it, i) => {
    const first = baseItems[i]?.exerciseId === it.exerciseId ? baseItems[i] : undefined;
    if (!it.weekly || !first) return it;
    const next = { ...it };
    if (it.weekly.kg && it.weightKg != null) next.weightKg = Math.max(first.weightKg ?? 0, roundKg(it.weightKg - it.weekly.kg));
    if (it.weekly.reps && it.reps != null) next.reps = Math.max(first.reps ?? 1, it.reps - it.weekly.reps);
    if (it.weekly.seconds && it.seconds != null) next.seconds = Math.max(first.seconds ?? 1, it.seconds - it.weekly.seconds);
    return next;
  });
  return b.weeklyRounds && roundsBlock(b) ? { ...down, rounds: Math.max(base.rounds, b.rounds - b.weeklyRounds) } : down;
}

const less = (n: number) => Math.max(1, Math.round(n * DELOAD));

/** A deload week's version of a block: fewer reps, rounds and sets, the same weights and holds. */
function deload(b: Block): Block {
  const lighter = mapItems(b, (it) => (it.reps != null && !it.max ? { ...it, reps: less(it.reps) } : it));
  if (b.format === 'sets') return { ...lighter, rows: lighter.rows.map((r) => ({ ...r, sets: less(r.sets) })) };
  return roundsBlock(b) ? { ...lighter, rounds: less(b.rounds) } : lighter;
}

/** How `now` differs from `before` (last week), on the block and each item that progresses. */
function withChange(now: Block, before: Block, held: boolean): Block {
  const beforeItems = itemsOf(before);
  const diff = (a?: number, b?: number) => (a != null && b != null && a !== b ? roundKg(a - b) : undefined);
  const tag = (c: WeekChange): WeekChange | undefined => {
    const clean = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined && v !== false)) as WeekChange;
    if (Object.keys(clean).length) return clean;
    return held ? { held: true } : undefined;
  };
  const out = mapItems(now, (it, i) => {
    const was = beforeItems[i];
    if (!it.weekly || !was) return it;
    const change = tag({ kg: diff(it.weightKg, was.weightKg), reps: diff(it.reps, was.reps), seconds: diff(it.seconds, was.seconds) });
    return change ? { ...it, change } : it;
  });
  if (!now.weeklyRounds) return out;
  const rounds = tag({ rounds: diff(now.rounds, before.rounds) });
  return rounds ? { ...out, change: rounds } : out;
}

// ---------- The routine of one plan day, for a given week ----------

/**
 * The routine of a plan day for `week`, from its week-1 version and the workouts of that day (`byWeek`: the
 * block logs of each earlier week). Blocks that progress carry `change` (vs last week) to show it.
 */
export function routineForWeek(base: Routine, week: number, byWeek: Map<number, BlockLog[]>, deloadWeek: (w: number) => boolean): Routine {
  const blocks = base.blocks.map((first) => {
    const warmUp = base.blocks.length > 1 && base.blocks[0].id === first.id; // the warm-up isn't lightened
    const shown = (b: Block, w: number) => (deloadWeek(w) && !warmUp ? deload(b) : b);
    if (!progresses(first)) return shown(first, week);
    let cur = first;
    let before = first;
    let last: Outcome | 'deload' | undefined;
    let fails = 0;
    for (let w = 1; w < week; w++) {
      before = cur;
      if (deloadWeek(w)) {
        last = 'deload';
        continue;
      }
      // This block's logs that week: by id, else (a changed plan has new ids) by title and format.
      const logs = byWeek.get(w) ?? [];
      const mine = logs.filter((l) => l.blockId === first.id);
      const r = outcome(shown(cur, w), mine.length ? mine : logs.filter((l) => !!first.title && l.title === first.title && l.format === first.format));
      last = r.outcome;
      if (r.outcome === 'done') {
        fails = 0;
        cur = stepUp(cur, r.log!);
      } else if (r.outcome === 'failed' && ++fails >= 2) {
        fails = 0;
        cur = stepDown(cur, first);
      }
    }
    const now = week > 1 && last !== 'deload' ? withChange(cur, before, last === 'missed' || last === 'failed') : cur;
    return shown(now, week);
  });
  return { ...base, blocks };
}

/**
 * The plan with each day's routine at this week's numbers (see the top of this file). `today` is YYYY-MM-DD.
 * A plan without weekly steps or deload weeks comes back as it is.
 */
export function planForWeek(plan: MyPlan, workouts: Workout[], today: string = isoDay(Date.now())): MyPlan {
  const steps = plan.days.some((d) => d.routine.blocks.some(progresses));
  if (!steps && !plan.deloadWeeks?.length) return plan;
  const timing = planTiming(plan, today);
  const week = timing.phase === 'upcoming' ? 1 : timing.week;
  // Each day's block logs, by plan week.
  const logs = new Map<number, Map<number, BlockLog[]>>();
  for (const w of workouts) {
    const n = planWeekOf(plan, w.startedAt);
    if (n < 1 || n >= week) continue;
    const day = planDayOf(plan, w);
    if (day == null) continue;
    const byWeek = logs.get(day) ?? new Map<number, BlockLog[]>();
    byWeek.set(n, [...(byWeek.get(n) ?? []), ...w.blocks]);
    logs.set(day, byWeek);
  }
  const deloadWeek = (w: number) => isDeload(plan, w);
  return { ...plan, days: plan.days.map((d) => ({ ...d, routine: routineForWeek(d.routine, week, logs.get(d.day) ?? new Map(), deloadWeek) })) };
}
