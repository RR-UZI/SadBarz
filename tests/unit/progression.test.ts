import { describe, expect, it } from 'vitest';

import type { MyPlan } from '../../src/lib/coach';
import { planForWeek, planWeekOf } from '../../src/lib/progression';
import type { Block, BlockLog, Routine } from '../../src/types';
import { at, workout } from './helpers';

// Monday Nov 2 2026 is the plan's first day; the plan day is Monday (0).
const START = '2026-11-02';
const monday = (week: number) => at(2026, 11, 2 + (week - 1) * 7, 18);
const today = (week: number) => `2026-11-${String(3 + (week - 1) * 7).padStart(2, '0')}`; // the Tuesday of that week

const warmUp: Block = { id: 'warm', title: 'Calentamiento', format: 'circuit', items: [{ id: 'w1', exerciseId: 'squat', reps: 20 }], rows: [], intervalSec: 60, rounds: 2, perRound: 'all', workSec: 20, restSec: 10 };
const dips: Block = {
  id: 'dips',
  title: 'Fondos con lastre',
  format: 'sets',
  items: [],
  rows: [{ id: 'r1', sets: 5, restSec: 120, items: [{ id: 'i1', exerciseId: 'dip', reps: 5, weightKg: 20, weekly: { kg: 2.5 } }] }],
  intervalSec: 60,
  rounds: 1,
  perRound: 'all',
  workSec: 20,
  restSec: 10,
};
const emom: Block = { id: 'emom', title: 'EMOM dominadas', format: 'emom', items: [{ id: 'i2', exerciseId: 'pullup', reps: 6, weekly: { reps: 1 } }], rows: [], intervalSec: 60, rounds: 10, perRound: 'all', workSec: 20, restSec: 10, weeklyRounds: 1 };

const routine: Routine = { id: 'plan_p_0', name: 'Lunes · Lastre', blocks: [warmUp, dips, emom], createdAt: 0, updatedAt: 0 };
const plan = (extra: Partial<MyPlan> = {}): MyPlan => ({ id: 'p', weeks: 4, startDate: START, progression: '', days: [{ day: 0, routine }], ...extra });

/** The dips block as logged: `sets` sets of `reps` with `kg`. */
const dipsLog = (kg: number, sets = 5, reps = 5, extra: Partial<BlockLog> = {}): BlockLog => ({
  blockId: 'dips',
  title: 'Fondos con lastre',
  format: 'sets',
  status: 'done',
  durationSec: 600,
  entries: [{ exerciseId: 'dip', rounds: sets, reps, weightKg: kg }],
  ...extra,
});
const session = (week: number, blocks: BlockLog[]) => workout(monday(week), blocks, { routineId: 'plan_p_0', routineName: 'Lunes · Lastre' });

const dipsOf = (p: MyPlan) => p.days[0].routine.blocks[1].rows[0].items[0];
const emomOf = (p: MyPlan) => p.days[0].routine.blocks[2];

describe('planForWeek', () => {
  it('shows week 1 as the coach wrote it', () => {
    const p = planForWeek(plan(), [], today(1));
    expect(dipsOf(p).weightKg).toBe(20);
    expect(dipsOf(p).change).toBeUndefined();
  });

  it('goes up a step after a completed week', () => {
    const p = planForWeek(plan(), [session(1, [dipsLog(20)])], today(2));
    expect(dipsOf(p)).toMatchObject({ weightKg: 22.5, change: { kg: 2.5 } });
  });

  it('keeps going up week after week', () => {
    const p = planForWeek(plan(), [session(1, [dipsLog(20)]), session(2, [dipsLog(22.5)]), session(3, [dipsLog(25)])], today(4));
    expect(dipsOf(p).weightKg).toBe(27.5);
  });

  it('repeats the same numbers after a missed week', () => {
    const p = planForWeek(plan(), [session(1, [dipsLog(20)])], today(3));
    expect(dipsOf(p)).toMatchObject({ weightKg: 22.5, change: { held: true } });
  });

  it('repeats the same numbers when the session was not finished', () => {
    const p = planForWeek(plan(), [session(1, [dipsLog(20, 3)])], today(2));
    expect(dipsOf(p)).toMatchObject({ weightKg: 20, change: { held: true } });
  });

  it('does not go up when the block was all out or paused', () => {
    expect(dipsOf(planForWeek(plan(), [session(1, [dipsLog(20, 5, 5, { feel: 'max' })])], today(2))).weightKg).toBe(20);
    expect(dipsOf(planForWeek(plan(), [session(1, [dipsLog(20, 5, 5, { paused: true })])], today(2))).weightKg).toBe(20);
  });

  it('a skipped block counts as missed', () => {
    const p = planForWeek(plan(), [session(1, [dipsLog(20)]), session(2, [{ ...dipsLog(0), status: 'skipped', entries: [] }])], today(3));
    expect(dipsOf(p).weightKg).toBe(22.5);
  });

  it('goes a step back after two weeks in a row not finishing it, never under week 1', () => {
    const p = planForWeek(plan(), [session(1, [dipsLog(20)]), session(2, [dipsLog(22.5, 2)]), session(3, [dipsLog(22.5, 2)])], today(4));
    expect(dipsOf(p)).toMatchObject({ weightKg: 20, change: { kg: -2.5 } });
    const first = planForWeek(plan(), [session(1, [dipsLog(20, 2)]), session(2, [dipsLog(20, 2)])], today(3));
    expect(dipsOf(first).weightKg).toBe(20);
  });

  it('starts from what they did when they did more', () => {
    const p = planForWeek(plan(), [session(1, [dipsLog(25)])], today(2));
    expect(dipsOf(p).weightKg).toBe(27.5);
  });

  it('adds reps and rounds to an EMOM', () => {
    const log: BlockLog = { blockId: 'emom', title: 'EMOM dominadas', format: 'emom', status: 'done', durationSec: 600, entries: [{ exerciseId: 'pullup', rounds: 10, reps: 6 }] };
    const b = emomOf(planForWeek(plan(), [session(1, [log])], today(2)));
    expect(b.rounds).toBe(11);
    expect(b.change).toEqual({ rounds: 1 });
    expect(b.items[0]).toMatchObject({ reps: 7, change: { reps: 1 } });
  });

  it('finds the block by its title when the plan was changed and its ids are new', () => {
    const p = planForWeek(plan(), [session(1, [{ ...dipsLog(20), blockId: 'old_id' }])], today(2));
    expect(dipsOf(p).weightKg).toBe(22.5);
  });

  it('lightens a deload week, keeps the weights and the warm-up, and does not progress it', () => {
    const deload = plan({ deloadWeeks: [2] });
    const w2 = planForWeek(deload, [session(1, [dipsLog(20)])], today(2));
    expect(w2.days[0].routine.blocks[1].rows[0].sets).toBe(3);
    expect(dipsOf(w2)).toMatchObject({ weightKg: 22.5, reps: 3 });
    expect(emomOf(w2).rounds).toBe(6);
    expect(w2.days[0].routine.blocks[0]).toEqual(warmUp);
    // The deload session done at deload numbers doesn't move it; week 3 is back to full volume.
    const w3 = planForWeek(deload, [session(1, [dipsLog(20)]), session(2, [dipsLog(22.5, 3, 3)])], today(3));
    expect(dipsOf(w3)).toMatchObject({ weightKg: 22.5, reps: 5 });
    expect(dipsOf(w3).change).toBeUndefined();
  });

  it('leaves a plan without steps as it is', () => {
    const flat = plan({ days: [{ day: 0, routine: { ...routine, blocks: [warmUp] } }] });
    expect(planForWeek(flat, [], today(3))).toBe(flat);
  });
});

describe('planWeekOf', () => {
  it('counts plan weeks from the start date', () => {
    const p = plan();
    expect(planWeekOf(p, at(2026, 11, 1))).toBe(0);
    expect(planWeekOf(p, at(2026, 11, 2))).toBe(1);
    expect(planWeekOf(p, at(2026, 11, 8, 23))).toBe(1);
    expect(planWeekOf(p, at(2026, 11, 9))).toBe(2);
  });
});
