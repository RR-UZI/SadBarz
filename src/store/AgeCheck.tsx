// Where the age answer lives (see lib/ageCheck). It's asked on the phone before signing up, so it's kept
// on the phone first and copied to the account once someone signs in. The account's answer wins when it has
// one, and is copied back to the phone, so signing out never lets the age be answered again.
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { ageStep, asAgeCheck, newAgeCheck, withGuardian, type AgeCheck, type AgeStep, type GuardianError } from '../lib/ageCheck';
import { useAuth } from './Auth';

export const AGE_CHECK_KEY = 'sadbarz:age-check';

interface AgeCheckValue {
  ready: boolean;
  step: AgeStep;
  check: AgeCheck | null;
  /** Saves the birth month and year. It can't be changed afterwards. */
  answer: (birthYear: number, birthMonth: number) => void;
  /** The parent or guardian accepts for a 13 to 17 year old. */
  acceptForAthlete: (input: { name: string; email: string; accepted: boolean }) => { ok: true } | { ok: false; error: GuardianError };
  /** Writes the answer on the phone again (after deleting an account under 13, so the phone stays closed). */
  keepOnDevice: (check: AgeCheck) => Promise<void>;
  /** The account was deleted: the phone forgets the answer too, and the next person is asked again. */
  forget: () => void;
}

const AgeCheckContext = createContext<AgeCheckValue | null>(null);

export function AgeCheckProvider({ children }: { children: React.ReactNode }) {
  const { user, saveAgeCheck } = useAuth();
  const [ready, setReady] = useState(false);
  const [device, setDevice] = useState<AgeCheck | null>(null);
  const account = user?.ageCheck ?? null;
  const check = account ?? device;

  useEffect(() => {
    AsyncStorage.getItem(AGE_CHECK_KEY)
      .then((raw) => setDevice(raw ? asAgeCheck(JSON.parse(raw)) : null))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const keepOnDevice = useCallback(async (c: AgeCheck) => {
    setDevice(c);
    await AsyncStorage.setItem(AGE_CHECK_KEY, JSON.stringify(c)).catch(() => {});
  }, []);

  const forget = useCallback(() => {
    setDevice(null);
    AsyncStorage.removeItem(AGE_CHECK_KEY).catch(() => {});
  }, []);

  // The account has an answer the phone doesn't: the phone keeps it too.
  useEffect(() => {
    if (ready && account && JSON.stringify(account) !== JSON.stringify(device)) void keepOnDevice(account);
  }, [ready, account, device, keepOnDevice]);

  // Signed in to an account without an answer: it gets the phone's (once per account and app start; when it
  // fails, offline, it's tried again the next time the app opens).
  const copied = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !user || account || !device || copied.current === user.id) return;
    copied.current = user.id;
    void saveAgeCheck(device);
  }, [ready, user, account, device, saveAgeCheck]);

  const save = useCallback(
    (c: AgeCheck) => {
      void keepOnDevice(c);
      if (!user) return;
      copied.current = user.id;
      void saveAgeCheck(c);
    },
    [user, keepOnDevice, saveAgeCheck],
  );

  const answer = useCallback(
    (birthYear: number, birthMonth: number) => {
      if (check) return;
      save(newAgeCheck(birthYear, birthMonth));
    },
    [check, save],
  );

  const acceptForAthlete = useCallback(
    (input: { name: string; email: string; accepted: boolean }) => {
      if (!check) return { ok: false as const, error: 'notAccepted' as const };
      const res = withGuardian(check, input);
      if (!res.ok) return res;
      save(res.check);
      return { ok: true as const };
    },
    [check, save],
  );

  const value = useMemo<AgeCheckValue>(
    () => ({ ready, step: ageStep(check), check, answer, acceptForAthlete, keepOnDevice, forget }),
    [ready, check, answer, acceptForAthlete, keepOnDevice, forget],
  );
  return <AgeCheckContext.Provider value={value}>{children}</AgeCheckContext.Provider>;
}

export function useAgeCheck() {
  const ctx = useContext(AgeCheckContext);
  if (!ctx) throw new Error('useAgeCheck must be used inside AgeCheckProvider');
  return ctx;
}
