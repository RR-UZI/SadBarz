import { describe, expect, it } from 'vitest';

import { ageGroup, ageOn, ageStep, asAgeCheck, birthYears, MIN_AGE, newAgeCheck, TERMS_VERSION, withGuardian } from '../../src/lib/ageCheck';

const today = new Date(2026, 11, 31); // 31 December 2026

describe('ageOn', () => {
  it('counts the birthday once the birth month is over', () => {
    expect(ageOn(2013, 11, today)).toBe(13);
    // Born in December 2013: still 12 all of December 2026, 13 from January.
    expect(ageOn(2013, 12, today)).toBe(12);
    expect(ageOn(2013, 12, new Date(2027, 0, 1))).toBe(13);
  });
});

describe('ageStep', () => {
  it('asks when nothing is saved', () => {
    expect(ageStep(null, today)).toBe('ask');
  });

  it('blocks under 13, asks a guardian from 13 to 17, and lets adults in', () => {
    expect(MIN_AGE).toBe(13);
    expect(ageStep(newAgeCheck(2016, 1), today)).toBe('blocked');
    expect(ageStep(newAgeCheck(2013, 12), today)).toBe('blocked');
    expect(ageStep(newAgeCheck(2013, 11), today)).toBe('guardian');
    expect(ageStep(newAgeCheck(2009, 1), today)).toBe('guardian');
    expect(ageStep(newAgeCheck(2008, 11), today)).toBe('done');
    expect(ageGroup({ birthYear: 1990, birthMonth: 5 }, today)).toBe('adult');
  });

  it('lets a teen in once a guardian accepted the terms in force', () => {
    const res = withGuardian(newAgeCheck(2011, 4), { name: 'María López', email: 'maria@example.com', accepted: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(ageStep(res.check, today)).toBe('done');
    // Accepted an older version of the terms: asked again.
    expect(ageStep({ ...res.check, guardian: { ...res.check.guardian!, termsVersion: TERMS_VERSION - 1 } }, today)).toBe('guardian');
  });

  it('a 12 year old with a guardian is still blocked', () => {
    const res = withGuardian(newAgeCheck(2016, 1), { name: 'Ana Ruiz', email: 'ana@example.com', accepted: true });
    expect(res.ok && ageStep(res.check, today)).toBe('blocked');
  });
});

describe('withGuardian', () => {
  const check = newAgeCheck(2011, 4, new Date('2026-12-30T10:00:00Z'));
  it('needs a name, a valid email and the box checked', () => {
    expect(withGuardian(check, { name: ' ', email: 'a@b.co', accepted: true })).toEqual({ ok: false, error: 'nameMissing' });
    expect(withGuardian(check, { name: 'Ana Ruiz', email: 'nope', accepted: true })).toEqual({ ok: false, error: 'invalidEmail' });
    expect(withGuardian(check, { name: 'Ana Ruiz', email: 'a@b.co', accepted: false })).toEqual({ ok: false, error: 'notAccepted' });
  });

  it('keeps the cleaned name and email, the date and the terms version', () => {
    const now = new Date('2026-12-31T06:00:00Z');
    const res = withGuardian(check, { name: '  Ana   Ruiz ', email: ' Ana@Example.COM ', accepted: true }, now);
    expect(res).toEqual({ ok: true, check: { ...check, guardian: { name: 'Ana Ruiz', email: 'ana@example.com', acceptedAt: now.toISOString(), termsVersion: TERMS_VERSION } } });
  });
});

describe('asAgeCheck', () => {
  it('reads a saved answer back', () => {
    const res = withGuardian(newAgeCheck(2011, 4), { name: 'Ana Ruiz', email: 'ana@example.com', accepted: true });
    if (!res.ok) throw new Error('setup');
    expect(asAgeCheck(JSON.parse(JSON.stringify(res.check)))).toEqual(res.check);
  });

  it('drops a missing or broken answer', () => {
    expect(asAgeCheck(undefined)).toBeNull();
    expect(asAgeCheck({ birthYear: 2000 })).toBeNull();
    expect(asAgeCheck({ birthYear: 2000, birthMonth: 13 })).toBeNull();
    expect(asAgeCheck({ birthYear: '2000', birthMonth: 1 })).toBeNull();
  });
});

describe('birthYears', () => {
  it('offers every year from this one back, newest first', () => {
    const years = birthYears(today);
    expect(years[0]).toBe(2026);
    expect(years).toContain(2016);
    expect(years.at(-1)).toBe(1926);
  });
});
