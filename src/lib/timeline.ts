// When each part of a workout happened: a list of marks, one each time the athlete moves from one
// part to the next (lead-in, work, rest, pause, or time between blocks). Saved with the workout, so its
// heart rate can be lined up with the blocks, sets and rests afterwards.

/** leadin = the countdown before a block; idle = between blocks (review, start screen) or the app closed. */
export type MarkKind = 'leadin' | 'work' | 'rest' | 'pause' | 'idle';

/** Where the athlete is now. n = the round or set (from 1) inside the block. */
export interface Seg {
  k: MarkKind;
  n?: number;
}

/** A part that starts t seconds after the workout started. b = the index of the block's log in the workout. */
export interface Mark extends Seg {
  t: number;
  b?: number;
}

/** One part with its start and end, in seconds from the workout's start. */
export interface Span extends Seg {
  b?: number;
  start: number;
  end: number;
}

// Plenty for a long session with many pauses, and keeps a runaway list from bloating the saved data.
export const MAX_MARKS = 2000;
// A part shorter than this is a flicker (a clock that starts a moment after its screen shows), not a real part.
const FLICKER_SEC = 0.5;

const same = (m: Mark | undefined, seg: Seg, b?: number) => !!m && m.k === seg.k && m.n === seg.n && m.b === b;

/** The marks with `seg` added at `now`, or the same list when the athlete is still in that part. */
export function nextMarks(marks: Mark[], startedAt: number, now: number, seg: Seg, b?: number): Mark[] {
  const last = marks[marks.length - 1];
  if (same(last, seg, b)) return marks;
  const m: Mark = { t: Math.max(0, Math.round((now - startedAt) / 100) / 10), k: seg.k };
  if (b != null) m.b = b;
  if (seg.n != null) m.n = seg.n;
  if (last && m.t - last.t < FLICKER_SEC) {
    // the last part barely lasted: this one replaces it (or continues the one before it)
    const before = marks.slice(0, -1);
    return same(before[before.length - 1], seg, b) ? before : [...before, { ...m, t: last.t }];
  }
  if (marks.length >= MAX_MARKS) return marks;
  return [...marks, m];
}

/** The marks as parts with an end: each one lasts until the next mark, the last one until `totalSec`. */
export function spans(marks: Mark[] | undefined, totalSec: number): Span[] {
  const out: Span[] = [];
  (marks ?? []).forEach((m, i) => {
    const end = Math.min(totalSec, i + 1 < marks!.length ? marks![i + 1].t : totalSec);
    if (end <= m.t) return;
    const s: Span = { k: m.k, start: m.t, end };
    if (m.b != null) s.b = m.b;
    if (m.n != null) s.n = m.n;
    out.push(s);
  });
  return out;
}
