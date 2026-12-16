import { describe, expect, it } from 'vitest';

import { MAX_MARKS, type Mark, nextMarks, spans } from '../../src/lib/timeline';

const START = 1_000_000;

describe('nextMarks', () => {
  it('adds a mark when the athlete moves to another part, in seconds from the start', () => {
    let m: Mark[] = [];
    m = nextMarks(m, START, START + 5_000, { k: 'leadin' }, 0);
    m = nextMarks(m, START, START + 15_040, { k: 'work', n: 1 }, 0);
    m = nextMarks(m, START, START + 52_960, { k: 'rest', n: 1 }, 0);
    expect(m).toEqual([
      { t: 5, k: 'leadin', b: 0 },
      { t: 15, k: 'work', b: 0, n: 1 },
      { t: 53, k: 'rest', b: 0, n: 1 },
    ]);
  });

  it('keeps the same list while the athlete stays in the same part', () => {
    const m = nextMarks([], START, START, { k: 'work', n: 2 }, 1);
    expect(nextMarks(m, START, START + 9_000, { k: 'work', n: 2 }, 1)).toBe(m);
  });

  it('sees a new set, a new block or leaving the block as a new part', () => {
    const one = nextMarks([], START, START, { k: 'work', n: 1 }, 0);
    expect(nextMarks(one, START, START + 1_000, { k: 'work', n: 2 }, 0)).toHaveLength(2);
    expect(nextMarks(one, START, START + 1_000, { k: 'work', n: 1 }, 1)).toHaveLength(2);
    expect(nextMarks(one, START, START + 1_000, { k: 'idle' })).toEqual([...one, { t: 1, k: 'idle' }]);
  });

  it('replaces a part that lasted under half a second, like a clock starting a moment after its screen', () => {
    let m = nextMarks([], START, START + 1_000, { k: 'idle' });
    m = nextMarks(m, START, START + 3_000, { k: 'pause' }, 0);
    m = nextMarks(m, START, START + 3_100, { k: 'work', n: 1 }, 0);
    expect(m).toEqual([
      { t: 1, k: 'idle' },
      { t: 3, k: 'work', b: 0, n: 1 },
    ]);
    // and a flicker back to the part before just continues it
    m = nextMarks(m, START, START + 20_000, { k: 'pause' }, 0);
    expect(nextMarks(m, START, START + 20_200, { k: 'work', n: 1 }, 0)).toEqual(m.slice(0, 2));
  });

  it('leaves out b and n when there are none', () => {
    expect(nextMarks([], START, START + 100, { k: 'pause' })[0]).toEqual({ t: 0.1, k: 'pause' });
  });

  it('never goes below zero (a clock that moved back) and stops growing at the limit', () => {
    expect(nextMarks([], START, START - 3_000, { k: 'idle' })[0].t).toBe(0);
    const full: Mark[] = Array.from({ length: MAX_MARKS }, (_, i) => ({ t: i, k: i % 2 ? 'work' : 'rest' }));
    expect(nextMarks(full, START, START + 1e7, { k: 'idle' })).toBe(full);
  });
});

describe('spans', () => {
  it('gives each part its start and end, the last one ending with the workout', () => {
    const marks: Mark[] = [
      { t: 0, k: 'leadin', b: 0 },
      { t: 10, k: 'work', b: 0, n: 1 },
      { t: 40, k: 'rest', b: 0, n: 1 },
      { t: 130, k: 'idle' },
    ];
    expect(spans(marks, 200)).toEqual([
      { k: 'leadin', b: 0, start: 0, end: 10 },
      { k: 'work', b: 0, n: 1, start: 10, end: 40 },
      { k: 'rest', b: 0, n: 1, start: 40, end: 130 },
      { k: 'idle', start: 130, end: 200 },
    ]);
  });

  it('drops empty parts and cuts what runs past the end', () => {
    const marks: Mark[] = [
      { t: 0, k: 'work', b: 0, n: 1 },
      { t: 0, k: 'pause' },
      { t: 30, k: 'work', b: 0, n: 1 },
    ];
    expect(spans(marks, 20)).toEqual([{ k: 'pause', start: 0, end: 20 }]);
  });

  it('is empty for a workout saved before timelines existed', () => {
    expect(spans(undefined, 600)).toEqual([]);
  });
});
