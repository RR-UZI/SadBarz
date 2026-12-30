import { describe, expect, it } from 'vitest';

import { fetchHeart, heartColumns, recoveryRange, restsOf, zoneOf } from '../../src/lib/workoutHeart';
import type { Workout } from '../../src/types';

describe('zoneOf', () => {
  it('puts a heart rate in zones of 10% of the max, from 50%', () => {
    expect(zoneOf(80, 200)).toBe(0); // 40%: below the zones
    expect(zoneOf(100, 200)).toBe(1);
    expect(zoneOf(139, 200)).toBe(2);
    expect(zoneOf(150, 200)).toBe(3);
    expect(zoneOf(170, 200)).toBe(4);
    expect(zoneOf(185, 200)).toBe(5);
    expect(zoneOf(230, 200)).toBe(5); // above the max stays in zone 5
  });
});

describe('heartColumns', () => {
  it('spreads the samples over the columns, keeping the highest in each', () => {
    const samples: [number, number][] = [
      [0, 90],
      [5, 120],
      [10, 150],
      [15, 140],
      [35, 110],
    ];
    expect(heartColumns(samples, 40, 4)).toEqual([120, 150, null, 110]);
  });

  it('keeps the last moment in the last column and is empty without a length', () => {
    expect(heartColumns([[40, 100]], 40, 4)).toEqual([null, null, null, 100]);
    expect(heartColumns([[0, 100]], 0, 3)).toEqual([null, null, null]);
  });
});

describe('preview heart rate', () => {
  // Two sets of 40 s with a 70 s rest: the made-up heart rate follows it.
  const workout: Workout = {
    id: 'w1',
    routineName: 'Test',
    startedAt: 1_000_000,
    finishedAt: 1_000_000 + 200_000,
    blocks: [{ blockId: 'b1', title: 'Pull', format: 'sets', status: 'done', durationSec: 150, entries: [] }],
    timeline: [
      { t: 0, k: 'work', b: 0, n: 1 },
      { t: 40, k: 'rest', b: 0, n: 1 },
      { t: 110, k: 'work', b: 0, n: 2 },
      { t: 150, k: 'idle' },
    ],
  };

  it('goes up in the sets and down in the rests, with a recovery for the long rest', async () => {
    const heart = (await fetchHeart(workout, 30))!;
    expect(heart.samples).toHaveLength(40);
    const at = (t: number) => heart.samples.find(([s]) => s === t)![1];
    expect(at(35)).toBeGreaterThan(at(0) + 40);
    expect(at(100)).toBeLessThan(at(35) - 20);
    expect(heart.summary.maxHr).toBe(190);
    expect(heart.summary.peak).toMatchObject({ k: 'work', b: 0 });
    expect(heart.summary.rests).toEqual([
      expect.objectContaining({ b: 0, n: 1, t: 40, sec: 70 }),
      expect.objectContaining({ b: 0, n: 2, t: 150, sec: 50, drop: null }), // the end: too short
    ]);
    expect(heart.summary.recovery!.count).toBe(1);
    expect(heart.summary.blocks).toEqual([expect.objectContaining({ b: 0, workSec: 80 })]);
    expect(heart.summary.zones.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(200);
  });
});

describe('recovery', () => {
  // Two blocks: sets with a 60 s rest, then a 90 s break between blocks (review screen, rest, lead-in).
  const timeline = [
    { t: 0, k: 'work' as const, b: 0, n: 1 },
    { t: 30, k: 'rest' as const, b: 0, n: 1 },
    { t: 90, k: 'work' as const, b: 0, n: 2 },
    { t: 120, k: 'idle' as const },
    { t: 140, k: 'rest' as const },
    { t: 200, k: 'leadin' as const, b: 1 },
    { t: 210, k: 'work' as const, b: 1, n: 1 },
    { t: 240, k: 'pause' as const, b: 1, n: 1 },
    { t: 300, k: 'work' as const, b: 1, n: 1 },
  ];
  const bpm = (t: number) => (t < 30 ? 160 : t < 90 ? 140 : t < 120 ? 168 : t < 210 ? 130 : 150);
  const samples: [number, number][] = Array.from({ length: 66 }, (_, i) => [i * 5, bpm(i * 5)]);

  it('counts the rests in a block and the break between blocks, not a pause in a set', () => {
    const rests = restsOf(samples, timeline, 330);
    expect(rests).toEqual([
      { b: 0, n: 1, t: 30, sec: 60, from: 160, at60: 140, drop: 20 },
      { b: 0, n: 2, t: 120, sec: 90, from: 168, at60: 130, drop: 38 },
    ]);
  });

  it('gives the best, the lowest and the average drop', () => {
    const range = recoveryRange(restsOf(samples, timeline, 330))!;
    expect(range.best).toMatchObject({ b: 0, n: 2, drop: 38 });
    expect(range.worst).toMatchObject({ b: 0, n: 1, drop: 20 });
    expect(range).toMatchObject({ avg: 29, count: 2 });
    expect(recoveryRange([{ t: 0, sec: 20, from: 150, at60: null, drop: null }])).toBeNull();
  });
});
