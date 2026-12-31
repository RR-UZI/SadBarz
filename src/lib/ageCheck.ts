// The age question and the parent or guardian consent, asked before signing up (after the language).
// SadBarz is for 13 and up (COPPA in the USA: no accounts under 13). From 13 to 17 a parent or guardian
// accepts the terms and the privacy notice for the athlete. The answer is kept on the phone, so going back
// can't change it, and copied to the account once someone signs in, with the date and the terms version.
//
// To make the app adults only, set MIN_AGE to 18: nobody gets the parent step any more.

export const MIN_AGE = 13;
export const ADULT_AGE = 18;
/** The version of the terms and privacy notice in force. Raise it when they change in a way that needs
 * a new acceptance: guardians who accepted an older one are asked again. */
export const TERMS_VERSION = 1;
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

/** How many birth years are offered. */
export const MAX_YEARS = 100;

export interface GuardianConsent {
  /** Parent or guardian who accepted for the athlete. */
  name: string;
  email: string;
  /** ISO time of the acceptance. */
  acceptedAt: string;
  termsVersion: number;
}

export interface AgeCheck {
  version: 1;
  birthYear: number;
  /** 1 = January … 12 = December. */
  birthMonth: number;
  /** ISO time the age was answered. */
  answeredAt: string;
  /** The terms version in force when the age was answered (what an adult accepted by signing up). */
  termsVersion: number;
  /** Only for 13 to 17. */
  guardian?: GuardianConsent;
}

export type AgeGroup = 'child' | 'teen' | 'adult';
/** What the app shows: the question, the blocked screen, the guardian form, or the app itself. */
export type AgeStep = 'ask' | 'blocked' | 'guardian' | 'done';

/** Full years on `today`. With only the month known, the birthday counts once the birth month is over,
 * so nobody is taken for older than they are. */
export function ageOn(birthYear: number, birthMonth: number, today = new Date()) {
  const month = today.getMonth() + 1;
  return today.getFullYear() - birthYear - (month <= birthMonth ? 1 : 0);
}

export function ageGroup(check: Pick<AgeCheck, 'birthYear' | 'birthMonth'>, today = new Date()): AgeGroup {
  const age = ageOn(check.birthYear, check.birthMonth, today);
  if (age < MIN_AGE) return 'child';
  return age < ADULT_AGE ? 'teen' : 'adult';
}

export function ageStep(check: AgeCheck | null, today = new Date()): AgeStep {
  if (!check) return 'ask';
  const group = ageGroup(check, today);
  if (group === 'child') return 'blocked';
  if (group === 'teen' && !(check.guardian && check.guardian.termsVersion >= TERMS_VERSION)) return 'guardian';
  return 'done';
}

/** Birth years to offer, newest first: no default, so the answer isn't steered. */
export function birthYears(today = new Date()) {
  const y = today.getFullYear();
  return Array.from({ length: MAX_YEARS + 1 }, (_, i) => y - i);
}

export function newAgeCheck(birthYear: number, birthMonth: number, now = new Date()): AgeCheck {
  return { version: 1, birthYear, birthMonth, answeredAt: now.toISOString(), termsVersion: TERMS_VERSION };
}

export type GuardianError = 'nameMissing' | 'invalidEmail' | 'notAccepted';

export function withGuardian(
  check: AgeCheck,
  input: { name: string; email: string; accepted: boolean },
  now = new Date(),
): { ok: true; check: AgeCheck } | { ok: false; error: GuardianError } {
  const name = input.name.trim().replace(/\s+/g, ' ');
  const email = input.email.trim().toLowerCase();
  if (name.length < 2) return { ok: false, error: 'nameMissing' };
  if (!validEmail(email)) return { ok: false, error: 'invalidEmail' };
  if (!input.accepted) return { ok: false, error: 'notAccepted' };
  return { ok: true, check: { ...check, guardian: { name, email, acceptedAt: now.toISOString(), termsVersion: TERMS_VERSION } } };
}

/** Reads a saved answer (phone or account), or null when it's missing or broken. */
export function asAgeCheck(raw: unknown): AgeCheck | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const year = r.birthYear;
  const month = r.birthMonth;
  if (typeof year !== 'number' || !Number.isInteger(year) || year < 1900 || year > 3000) return null;
  if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) return null;
  const check: AgeCheck = {
    version: 1,
    birthYear: year,
    birthMonth: month,
    answeredAt: typeof r.answeredAt === 'string' ? r.answeredAt : '',
    termsVersion: typeof r.termsVersion === 'number' ? r.termsVersion : TERMS_VERSION,
  };
  const g = r.guardian as Record<string, unknown> | undefined;
  if (g && typeof g === 'object' && typeof g.name === 'string' && typeof g.email === 'string' && typeof g.acceptedAt === 'string') {
    check.guardian = { name: g.name, email: g.email, acceptedAt: g.acceptedAt, termsVersion: typeof g.termsVersion === 'number' ? g.termsVersion : 0 };
  }
  return check;
}
