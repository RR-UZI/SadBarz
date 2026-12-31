// App state: exercises, routines, workouts, records and settings of the signed-in user.
// Each user has a copy on the device (browser storage on web, app storage on the
// phone) and, with an account, a copy in the cloud that every device merges with.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { exampleMonday, isOldExample, localExercise, localRoutine, SEED_EXERCISES, seedRoutines } from '../data/seed';
import { localCoachExercise, useTranslationsVersion } from '../lib/planText';
import type { PickedAvatar } from '../lib/avatar';
import { avatarWaiting, flushAvatar, fullAvatarUrl, onAvatarUploaded, queueAvatarUpload, removeAvatarFiles } from '../lib/avatarStore';
import { useExercisePool } from '../lib/exercisePool';
import { firstLanguage } from '../lib/language';
import { watchOnline } from '../lib/online';
import { setVolume } from '../lib/sound';
import { mergeSynced, pullRemote, pushRemote, syncEnabled, syncedKey, type Synced } from '../lib/sync';
import { retryExports } from '../lib/workoutHeart';
import type { Exercise, Language, PersonalRecord, Routine, Settings, Workout } from '../types';
import { useAuth } from './Auth';

// Before accounts all data lived under this key; the first user to sign in on the device takes it over.
const LEGACY_KEY = 'sadbarz:v1';
const userKey = (userId: string) => `sadbarz:v1:${userId}`;
// Settings of the last user on this device, so the sign-in screen keeps their language.
const DEVICE_SETTINGS_KEY = 'sadbarz:device-settings';
// Wait this long after a change before sending it to the cloud.
const PUSH_DELAY_MS = 1500;
// Bumped when a default changes and saved settings should follow it (2: 10 s lead-in).
const DATA_VERSION = 5;
// After a failed sync with internet, try again after these waits (the last one repeats).
const RETRY_MS = [5_000, 15_000, 45_000, 120_000];

const SEED_IDS = new Set(SEED_EXERCISES.map((e) => e.id));

export const DEFAULT_SETTINGS: Settings = {
  language: 'es',
  leadInSec: 10,
  startSound: true,
  roundSound: true,
  lastBeepsSec: 3,
  endSound: true,
  vibration: true,
  voice: false,
  autoStartNext: false,
  breakMode: 'ask',
  fixedBreakSec: 120,
  keepAwake: true,
  volume: 0.8,
};

interface Data {
  exercises: Exercise[];
  routines: Routine[];
  workouts: Workout[];
  settings: Settings;
  settingsAt: number;
  deleted: Record<string, number>;
  avatar: string | null;
  avatarAt: number;
  records: PersonalRecord[];
}

// 'off': no cloud (preview mode). 'error': the last sync failed; data is still saved on the device.
export type SyncStatus = 'off' | 'syncing' | 'synced' | 'error';

interface AppContextValue extends Data {
  ready: boolean;
  sync: { status: SyncStatus; at: number | null };
  /** False while the phone has no internet: everything still saves on the device and goes up when it's back. */
  online: boolean;
  syncNow: () => void;
  exerciseById: (id: string) => Exercise | undefined;
  saveRoutine: (r: Routine) => void;
  deleteRoutine: (id: string) => void;
  saveWorkout: (w: Workout) => void;
  deleteWorkout: (id: string) => void;
  addExercise: (e: Exercise) => void;
  updateExercise: (e: Exercise) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  /** The full-size profile photo's address (lib/avatarStore.ts); null without one. Show `avatar` under it. */
  avatarFull: string | null;
  setAvatar: (photo: PickedAvatar | null) => void;
  saveRecord: (r: PersonalRecord) => void;
  deleteRecord: (id: string) => void;
  reloadExamples: () => void;
  /** First launch on this device: the language to offer first (the language screen shows); null once chosen. */
  languageFirst: Language | null;
  /** Keeps the language picked on the language screen (settings.language) for this device. */
  confirmLanguage: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function initialData(settings: Settings = DEFAULT_SETTINGS): Data {
  return { exercises: SEED_EXERCISES, routines: seedRoutines(), workouts: [], settings, settingsAt: 0, deleted: {}, avatar: null, avatarAt: 0, records: [] };
}

// The examples change every Monday: untouched ones from an earlier week (or the old weekday examples)
// give way to this week's. Examples the user edited are theirs and stay; ones they deleted don't come back.
function withThisWeeksExamples(d: Data): Data {
  const monday = exampleMonday();
  const kept = d.routines.filter((r) => !isOldExample(r, monday));
  const missing = seedRoutines().filter((s) => !kept.some((r) => r.id === s.id) && !(s.id in d.deleted));
  if (kept.length === d.routines.length && !missing.length) return d;
  return { ...d, routines: [...kept, ...missing] };
}

function fromSaved(saved: Partial<Data> & { version?: number }): Data {
  const settings = { ...DEFAULT_SETTINGS, ...saved.settings };
  // v2: the lead-in default went from 3 s to 10 s.
  if ((saved.version ?? 1) < 2 && settings.leadInSec === 3) settings.leadInSec = 10;
  // Keep seed exercises up to date, add the user's own on top.
  const custom = (saved.exercises ?? []).filter((e) => e.custom);
  return withThisWeeksExamples({
    exercises: [...SEED_EXERCISES, ...custom],
    routines: saved.routines ?? seedRoutines(),
    workouts: saved.workouts ?? [],
    settings,
    settingsAt: saved.settingsAt ?? 0,
    deleted: saved.deleted ?? {},
    avatar: saved.avatar ?? null,
    avatarAt: saved.avatarAt ?? 0,
    records: saved.records ?? [],
  });
}

function toSynced(d: Data): Synced {
  return {
    routines: d.routines,
    workouts: d.workouts,
    exercises: d.exercises.filter((e) => e.custom),
    settings: d.settings,
    settingsAt: d.settingsAt,
    deleted: d.deleted,
    avatar: d.avatar,
    avatarAt: d.avatarAt,
    records: d.records,
  };
}

function fromSynced(s: Synced): Data {
  return { ...s, exercises: [...SEED_EXERCISES, ...s.exercises] };
}

// The language this phone should start on (lib/language).
function phoneLanguage(): Language {
  try {
    return firstLanguage(getLocales());
  } catch {
    return 'en';
  }
}

// This device's copy for a user. The first user to sign in here inherits the data saved before accounts.
async function readLocal(userId: string): Promise<Data> {
  try {
    const own = await AsyncStorage.getItem(userKey(userId));
    if (own) return fromSaved(JSON.parse(own));
    const legacy = await AsyncStorage.getItem(LEGACY_KEY);
    if (legacy) {
      await AsyncStorage.setItem(userKey(userId), legacy);
      await AsyncStorage.removeItem(LEGACY_KEY);
      const data = fromSaved(JSON.parse(legacy));
      // Settings chosen before accounts beat another device's untouched defaults.
      return { ...data, settingsAt: Math.max(data.settingsAt, 1) };
    }
    const device = await AsyncStorage.getItem(DEVICE_SETTINGS_KEY);
    return initialData(device ? { ...DEFAULT_SETTINGS, ...JSON.parse(device) } : DEFAULT_SETTINGS);
  } catch {
    // storage blocked or broken: start fresh, the app still works
    return initialData();
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const pro = user?.plan === 'pro';
  const [online, setOnline] = useState(true);
  const [data, setData] = useState<Data>(initialData);
  const [ready, setReady] = useState(false);
  const [languageFirst, setLanguageFirst] = useState<Language | null>(null);
  const [sync, setSync] = useState<{ status: SyncStatus; at: number | null }>({ status: syncEnabled ? 'syncing' : 'off', at: null });
  // The user whose data is in `data`; null while it loads or when signed out.
  const owner = useRef<string | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  // What the cloud holds after the last good sync, to skip pushing unchanged data.
  const cloudKey = useRef('');
  const running = useRef(false);
  const rerun = useRef(false);

  // Pull the cloud copy, merge it into this device's, and push the result back.
  const syncNow = useCallback(async () => {
    const uid = owner.current;
    if (!syncEnabled || !uid) return;
    if (running.current) {
      rerun.current = true;
      return;
    }
    running.current = true;
    setSync((s) => ({ ...s, status: 'syncing' }));
    try {
      const remote = await pullRemote(uid);
      if (owner.current !== uid) return;
      const merged = remote ? mergeSynced(toSynced(dataRef.current), remote) : toSynced(dataRef.current);
      const key = syncedKey(merged);
      if (!remote || syncedKey(remote) !== key) await pushRemote(uid, merged);
      if (owner.current !== uid) return;
      cloudKey.current = key;
      // Changes made while this ran are merged on top, and trigger another push.
      setData((d) => withThisWeeksExamples(syncedKey(toSynced(d)) === key ? d : fromSynced(mergeSynced(toSynced(d), merged))));
      setSync({ status: 'synced', at: Date.now() });
    } catch {
      if (owner.current === uid) setSync((s) => ({ ...s, status: 'error' }));
    } finally {
      running.current = false;
      if (rerun.current) {
        rerun.current = false;
        syncNow();
      }
    }
  }, []);

  // Load the signed-in user's data: this device's copy right away, then the cloud's.
  useEffect(() => {
    owner.current = null;
    cloudKey.current = '';
    let cancelled = false;
    setReady(false);
    (async () => {
      if (!userId) {
        let settings = DEFAULT_SETTINGS;
        let first: Language | null = null;
        try {
          const device = await AsyncStorage.getItem(DEVICE_SETTINGS_KEY);
          if (device) settings = { ...DEFAULT_SETTINGS, ...JSON.parse(device) };
          // Nobody has used the app on this phone yet: ask for the language first, starting on the phone's.
          else if (!(await AsyncStorage.getItem(LEGACY_KEY))) {
            first = phoneLanguage();
            settings = { ...DEFAULT_SETTINGS, language: first };
          }
        } catch {
          // storage blocked: defaults
        }
        if (cancelled) return;
        setLanguageFirst(first);
        setData(initialData(settings));
        setReady(true);
        return;
      }
      const local = await readLocal(userId);
      if (cancelled) return;
      dataRef.current = local;
      setData(local);
      owner.current = userId;
      setReady(true);
      syncNow();
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, syncNow]);

  // A new week while the app stays open: check every hour and when it comes back to the front.
  useEffect(() => {
    if (!ready) return;
    const check = () => setData((d) => withThisWeeksExamples(d));
    const id = setInterval(check, 60 * 60_000);
    const doc = typeof document !== 'undefined' ? document : null;
    const onVisible = () => doc?.visibilityState === 'visible' && check();
    doc?.addEventListener?.('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      doc?.removeEventListener?.('visibilitychange', onVisible);
    };
  }, [ready]);

  // Save every change on the device, and send it to the cloud shortly after.
  useEffect(() => {
    setVolume(data.settings.volume);
    const uid = owner.current;
    if (!uid) return;
    AsyncStorage.setItem(userKey(uid), JSON.stringify({ ...data, version: DATA_VERSION })).catch(() => {});
    AsyncStorage.setItem(DEVICE_SETTINGS_KEY, JSON.stringify(data.settings)).catch(() => {});
    if (!syncEnabled || syncedKey(toSynced(data)) === cloudKey.current) return;
    const id = setTimeout(syncNow, PUSH_DELAY_MS);
    return () => clearTimeout(id);
  }, [data, syncNow]);

  // Coming back to the app (another tab, the phone unlocked) picks up changes from other devices.
  useEffect(() => {
    if (!syncEnabled) return;
    if (Platform.OS === 'web') {
      if (typeof document === 'undefined') return;
      const onVisible = () => {
        if (document.visibilityState === 'visible') syncNow();
      };
      document.addEventListener('visibilitychange', onVisible);
      return () => document.removeEventListener('visibilitychange', onVisible);
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncNow();
    });
    return () => sub.remove();
  }, [syncNow]);

  // Internet coming back sends what was saved without it: the workouts (sync) and their Google Health copies.
  useEffect(() => {
    let last = true;
    return watchOnline((now) => {
      setOnline(now);
      if (now && !last) syncNow();
      last = now;
    });
  }, [syncNow]);

  // A sync that failed with internet (server busy, signal that drops in and out) is tried again, waiting longer each time.
  const attempt = useRef(0);
  useEffect(() => {
    if (sync.status === 'synced') attempt.current = 0;
    if (sync.status !== 'error' || !online) return;
    const wait = RETRY_MS[Math.min(attempt.current, RETRY_MS.length - 1)];
    const id = setTimeout(() => {
      attempt.current++;
      syncNow();
    }, wait);
    return () => clearTimeout(id);
  }, [sync, online, syncNow]);

  // What waited for internet goes once the account is reachable again: a profile photo picked offline,
  // and the Google Health copies of workouts finished offline.
  useEffect(() => {
    if (!userId || !online || sync.status !== 'synced') return;
    flushAvatar(userId).catch(() => {});
    if (pro) retryExports(userId).catch(() => {});
  }, [pro, userId, online, sync.status]);

  // The user's exercises (seed + their own), then the approved ones from the shared pool they don't have.
  const pool = useExercisePool();
  const language = data.settings.language;
  const trVersion = useTranslationsVersion(language);
  const exercises = useMemo(() => {
    const have = new Set(data.exercises.map((e) => e.id));
    const extra = pool.filter((e) => !have.has(e.id));
    const all = extra.length ? [...data.exercises, ...extra] : data.exercises;
    // Starter exercises in the app's language (only for showing: the saved data keeps its names), and the ones the
    // coach created for a plan written in the other language, once translated (lib/planText).
    return all.map((e) => (SEED_IDS.has(e.id) ? (language === 'es' ? e : localExercise(e, language)) : localCoachExercise(e, language)));
  }, [data.exercises, pool, language, trVersion]);
  const exerciseById = useCallback((id: string) => exercises.find((e) => e.id === id), [exercises]);
  // The examples in the app's language too (again only for showing).
  const routines = useMemo(() => (language === 'es' ? data.routines : data.routines.map((r) => localRoutine(r, language))), [data.routines, language]);

  const saveRoutine = useCallback((r: Routine) => {
    setData((d) => {
      const exists = d.routines.some((x) => x.id === r.id);
      const next = { ...r, updatedAt: Date.now() };
      return { ...d, routines: exists ? d.routines.map((x) => (x.id === r.id ? next : x)) : [next, ...d.routines] };
    });
  }, []);

  const deleteRoutine = useCallback((id: string) => {
    setData((d) => ({ ...d, routines: d.routines.filter((r) => r.id !== id), deleted: { ...d.deleted, [id]: Date.now() } }));
  }, []);

  const saveWorkout = useCallback((w: Workout) => {
    setData((d) => ({ ...d, workouts: [w, ...d.workouts.filter((x) => x.id !== w.id)] }));
  }, []);

  const deleteWorkout = useCallback((id: string) => {
    setData((d) => ({ ...d, workouts: d.workouts.filter((w) => w.id !== id), deleted: { ...d.deleted, [id]: Date.now() } }));
  }, []);

  const addExercise = useCallback((e: Exercise) => {
    // Skips one already there, so two screens adding the same exercise don't make a copy.
    setData((d) => (d.exercises.some((x) => x.id === e.id) ? d : { ...d, exercises: [...d.exercises, { ...e, custom: true }] }));
  }, []);

  const updateExercise = useCallback((e: Exercise) => {
    // A starter exercise shown in English and saved with that same name keeps its stored (Spanish) name.
    const kept = (x: Exercise, language: string) => (e.name === localExercise(x, language).name ? x.name : e.name);
    setData((d) => ({
      ...d,
      exercises: d.exercises.map((x) => (x.id === e.id ? { ...e, name: kept(x, d.settings.language), updatedAt: Date.now() } : x)),
    }));
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setData((d) => ({ ...d, settings: { ...d.settings, ...patch }, settingsAt: Date.now() }));
  }, []);

  // Saved for the device (signed out nothing else saves), so sign up and the questions that follow use it.
  const confirmLanguage = useCallback(() => {
    AsyncStorage.setItem(DEVICE_SETTINGS_KEY, JSON.stringify(dataRef.current.settings)).catch(() => {});
    setLanguageFirst(null);
  }, []);

  // The full photo's address only once it's uploaded: asking for it before would fail, and an image that
  // failed to load doesn't try again by itself.
  const [uploadedAt, setUploadedAt] = useState(0);
  const [waitingAt, setWaitingAt] = useState(0);
  const setAvatar = useCallback((photo: PickedAvatar | null) => {
    const at = Date.now();
    if (photo?.full) setWaitingAt(at);
    setData((d) => ({ ...d, avatar: photo?.thumb ?? null, avatarAt: at }));
    const uid = owner.current;
    if (!uid || !syncEnabled) return;
    if (photo?.full) queueAvatarUpload(uid, at, photo.full).catch(() => {});
    else if (!photo) removeAvatarFiles(uid).catch(() => {});
  }, []);
  useEffect(() => onAvatarUploaded((uid, at) => uid === userId && setUploadedAt(at)), [userId]);
  useEffect(() => {
    let cancelled = false;
    if (userId && data.avatar) avatarWaiting(userId, data.avatarAt).then((w) => !cancelled && w && setWaitingAt(data.avatarAt));
    return () => {
      cancelled = true;
    };
  }, [userId, data.avatar, data.avatarAt]);
  const waiting = waitingAt === data.avatarAt && uploadedAt !== data.avatarAt;
  const avatarFull = useMemo(
    () => (waiting ? null : fullAvatarUrl(userId, data.avatarAt, data.avatar)),
    [waiting, userId, data.avatarAt, data.avatar],
  );

  const saveRecord = useCallback((r: PersonalRecord) => {
    setData((d) => {
      const next = { ...r, updatedAt: Date.now() };
      return { ...d, records: d.records.some((x) => x.id === r.id) ? d.records.map((x) => (x.id === r.id ? next : x)) : [next, ...d.records] };
    });
  }, []);

  const deleteRecord = useCallback((id: string) => {
    setData((d) => ({ ...d, records: d.records.filter((r) => r.id !== id), deleted: { ...d.deleted, [id]: Date.now() } }));
  }, []);

  const reloadExamples = useCallback(() => {
    setData((d) => {
      const seeds = seedRoutines();
      // Untouched old examples go too; ones the user edited stay unless a current example replaces them.
      const others = d.routines.filter((r) => !seeds.some((s) => s.id === r.id) && !(r.example && r.updatedAt === r.createdAt));
      // examples deleted before (on any device) come back too
      const deleted = Object.fromEntries(Object.entries(d.deleted).filter(([id]) => !seeds.some((r) => r.id === id)));
      return { ...d, routines: [...others, ...seeds], deleted };
    });
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({ ...data, exercises, routines, ready, sync, online, avatarFull, syncNow, exerciseById, saveRoutine, deleteRoutine, saveWorkout, deleteWorkout, addExercise, updateExercise, updateSettings, setAvatar, saveRecord, deleteRecord, reloadExamples, languageFirst, confirmLanguage }),
    [data, exercises, routines, ready, sync, online, avatarFull, syncNow, exerciseById, saveRoutine, deleteRoutine, saveWorkout, deleteWorkout, addExercise, updateExercise, updateSettings, setAvatar, saveRecord, deleteRecord, reloadExamples, languageFirst, confirmLanguage],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
