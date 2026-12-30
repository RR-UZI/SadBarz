import { describe, expect, it } from 'vitest';

import { levelProgress, recordGain, recordHistory, topRecords, trainingSince, weekDays } from '../../src/lib/athlete';
import type { Exercise, PersonalRecord } from '../../src/types';
import { at, block, workout } from './helpers';

const rec = (p: Partial<PersonalRecord>): PersonalRecord => ({ id: 'r', name: 'Fondos', unit: 'kg', value: 50, date: '2026-10-25', updatedAt: 0, ...p });
const exercises: Record<string, Exercise> = {
  ex_dip: { id: 'ex_dip', name: 'Fondos', kind: 'reps' } as Exercise,
  ex_hang: { id: 'ex_hang', name: 'Dead hang', kind: 'hold' } as Exercise,
};
const byId = (id: string) => exercises[id];

describe('levelProgress', () => {
  it('says how many pull ups and dips are missing for the next level', () => {
    const p = levelProgress('intermediate', { pullUps: 12, dips: 15, pushUps: 40, muscleUps: 1 });
    expect(p.next).toBe('advanced');
    expect(p.missing).toEqual({ pullUps: 3, dips: 5 });
    expect(p.progress).toBeCloseTo(0.75);
  });

  it('uses muscle ups when they are closer', () => {
    const p = levelProgress('intermediate', { pullUps: 6, dips: 8, pushUps: 20, muscleUps: 4 });
    expect(p.missing).toEqual({ muscleUps: 1 });
    expect(p.progress).toBeCloseTo(0.8);
  });

  it('has no next level at the top and no progress without a test', () => {
    expect(levelProgress('advanced')).toMatchObject({ next: null, progress: 1 });
    expect(levelProgress('beginner')).toMatchObject({ next: 'intermediate', progress: null });
  });
});

describe('topRecords', () => {
  it('puts the heaviest weighted records first and keeps one per move', () => {
    const list = topRecords([
      rec({ id: 'a', name: 'Pull ups', value: 70 }),
      rec({ id: 'b', name: 'Fondos', value: 90, date: '2026-09-01' }),
      rec({ id: 'c', name: 'Fondos', value: 100 }),
      rec({ id: 'd', name: 'Dead hang', unit: 'sec', value: 20, date: '2026-11-23' }),
    ]);
    expect(list.map((r) => r.id)).toEqual(['c', 'a', 'd']);
  });
});

describe('recordHistory', () => {
  it('joins saved records and logged sets, keeping only the times it got better', () => {
    const r = rec({ id: 'c', exerciseId: 'ex_dip', value: 100 });
    const older = rec({ id: 'b', exerciseId: 'ex_dip', value: 80, date: '2026-08-02' });
    const workouts = [
      workout(at(2026, 8, 20), [block([{ exerciseId: 'ex_dip', rounds: 3, reps: 2, weightKg: 85 }])]),
      workout(at(2026, 9, 1), [block([{ exerciseId: 'ex_dip', rounds: 3, reps: 5, weightKg: 70 }])]),
      workout(at(2026, 9, 12), [block([{ exerciseId: 'ex_dip', rounds: 1, reps: 1, weightKg: 90 }])]),
    ];
    const h = recordHistory(r, [r, older], workouts, byId);
    expect(h.map((p) => p.value)).toEqual([80, 85, 90, 100]);
    expect(h.map((p) => p.from)).toEqual(['record', 'workout', 'workout', 'record']);
    expect(recordGain('kg', h)).toBe(20);
  });

  it('counts a faster time as better', () => {
    const a = rec({ id: 'a', name: 'Califest', unit: 'time', value: 300, date: '2026-05-01' });
    const b = rec({ id: 'b', name: 'Califest', unit: 'time', value: 280, date: '2026-09-01' });
    const h = recordHistory(b, [a, b], [], byId);
    expect(h.map((p) => p.value)).toEqual([300, 280]);
    expect(recordGain('time', h)).toBe(20);
  });
});

describe('weekDays', () => {
  it('marks trained days, today and the training days still to come', () => {
    // Wednesday Dec 30 2026; trained Monday; trains Mon, Wed, Fri, Sat.
    const now = at(2026, 12, 30, 16);
    const days = weekDays([workout(at(2026, 12, 28), [])], [0, 2, 4, 5], now);
    expect(days.map((d) => d.state)).toEqual(['done', 'rest', 'today', 'rest', 'planned', 'planned', 'rest']);
  });

  it('ignores last week', () => {
    const days = weekDays([workout(at(2026, 12, 21), [])], [0], at(2026, 12, 30));
    expect(days.every((d) => !d.trained)).toBe(true);
  });
});

describe('trainingSince', () => {
  it('is the first workout, or null', () => {
    expect(trainingSince([])).toBeNull();
    expect(trainingSince([workout(at(2026, 9, 1), []), workout(at(2026, 8, 3), [])])).toBe(at(2026, 8, 3));
  });
});
