import { describe, expect, it } from 'vitest';

import { fetchHeart, heartColumns, zoneOf } from '../../src/lib/workoutHeart';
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
    expect(heart.summary.rests).toEqual([expect.objectContaining({ b: 0, n: 1, t: 40, sec: 70 })]);
    expect(heart.summary.recovery!.count).toBe(1);
    expect(heart.summary.blocks).toEqual([expect.objectContaining({ b: 0, workSec: 80 })]);
    expect(heart.summary.zones.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(200);
  });
});
