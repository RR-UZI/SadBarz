// Who is signed in. Uses Supabase when it is configured; otherwise a preview
// mode keeps the account on this device so the screens can be tried end to end.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { asAgeCheck, type AgeCheck } from '../lib/ageCheck';
import { appleNameData, usesApple } from '../lib/appleAuth';
import { deleteOnServer, forgetOnDevice, type DeleteResult } from '../lib/account';
import type { Plan } from '../lib/plan';
import { asProfile } from '../lib/profile';
import { AUTH_STORAGE_KEY, supabase } from '../lib/supabase';
import type { Profile } from '../types';

export interface Account {
  id: string;
  email: string;
  name: string;
  /** Onboarding answers; null until onboarding is finished. */
  profile: Profile | null;
  /** The plan the app shows. For an admin it can be switched by hand to try the other one. */
  plan: Plan;
  /** Uzi's account: `admin: true` in app_metadata, which only the server can set. Sees the Free/Pro switch. */
  admin: boolean;
  /** Birth month and year, and the guardian's consent for 13 to 17 (lib/ageCheck). Null until it's copied
   * from the phone after signing in. */
  ageCheck: AgeCheck | null;
  /** Signed in with Apple (the account was made with it, or has it linked). */
  apple: boolean;
}

// Each maps to an 'auth.error.*' string.
export type AuthError =
  | 'invalidEmail'
  | 'weakPassword'
  | 'nameMissing'
  | 'wrongLogin'
  | 'emailTaken'
  | 'notConfirmed'
  | 'network'
  | 'linkFailed'
  | 'canceled'
  | 'unknown';

export type AuthResult<T = void> = { ok: true; value: T } | { ok: false; error: AuthError };

export const MIN_PASSWORD = 8;

interface AuthValue {
  ready: boolean;
  user: Account | null;
  /** 'preview' = no accounts server yet, the account lives on this device. */
  mode: 'online' | 'preview';
  /** The user opened a password reset link and must choose a new password. */
  recovering: boolean;
  /** The session ended by itself (it couldn't be renewed) and the account is kept on this device until
   * the user signs in again: nothing is thrown away and a workout in progress isn't interrupted. */
  sessionLost: boolean;
  /** Leaves the kept account for the sign in screen (after sessionLost). */
  signInAgain: () => void;
  /** A sign in link (Google, email confirmation) came back with an error. */
  linkError: AuthError | null;
  clearLinkError: () => void;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  /** value is true when the account still needs its email confirmed. */
  signUp: (name: string, email: string, password: string) => Promise<AuthResult<boolean>>;
  /** Google sign in is available (web, with Supabase configured). */
  canUseGoogle: boolean;
  /** Leaves the page for Google and comes back signed in. */
  signInWithGoogle: () => Promise<AuthResult>;
  /** Sign in with Apple is available (an iPhone, with Supabase configured). */
  canUseApple: boolean;
  /** Apple's sheet on the phone, then signed in. 'canceled' when the person closed the sheet. */
  signInWithApple: () => Promise<AuthResult>;
  resetPassword: (email: string) => Promise<AuthResult>;
  setNewPassword: (password: string) => Promise<AuthResult>;
  /** Saves the onboarding answers to the account. */
  saveProfile: (profile: Profile) => Promise<AuthResult>;
  /** Saves the age answer (and guardian consent) to the account, and keeps a record of the acceptance. */
  saveAgeCheck: (check: AgeCheck) => Promise<AuthResult>;
  /** Notes on the account that the user asked for Pro (before payments exist), so they can be told when it opens. */
  markProInterest: () => Promise<AuthResult>;
  /** Admin only: show the app as Free or Pro on this device. Doesn't change the real plan. */
  setPlanView: (plan: Plan) => void;
  signOut: () => Promise<void>;
  /** Deletes the account and everything saved with it, on the server and on this device, then signs out. */
  deleteAccount: () => Promise<DeleteResult>;
}

const AuthContext = createContext<AuthValue | null>(null);

const PREVIEW_ACCOUNTS = 'sadbarz:preview-accounts';
const PREVIEW_SESSION = 'sadbarz:preview-session';
const PLAN_VIEW = 'sadbarz:plan-view';
// The account last signed in on this device, until the user logs out. Kept when the session ends by itself.
const LAST_ACCOUNT = 'sadbarz:last-account';

async function lastAccount(): Promise<Account | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_ACCOUNT);
    const a = raw ? (JSON.parse(raw) as Account) : null;
    return a?.id ? a : null;
  } catch {
    return null;
  }
}

type PreviewAccounts = Record<string, { id: string; name: string; hash: string; profile?: Profile; plan?: Plan; ageCheck?: AgeCheck }>;

export function validEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

function cleanEmail(email: string) {
  return email.trim().toLowerCase();
}

// Preview mode only: never keep the typed password itself on the device.
function hashPassword(email: string, password: string) {
  let h = 5381;
  for (const ch of `${email}:${password}:sadbarz`) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

function redirectUrl() {
  return Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin + window.location.pathname : undefined;
}

function fromSupabaseUser(u: { id: string; email?: string; user_metadata?: Record<string, unknown>; app_metadata?: Record<string, unknown> }): Account {
  const email = u.email ?? '';
  const meta = u.user_metadata ?? {};
  // Email sign up stores `name`; Google fills `full_name` and `name`.
  const fromMeta = [meta.name, meta.full_name].find((v): v is string => typeof v === 'string' && v.trim() !== '');
  const name = fromMeta ?? email.split('@')[0];
  return {
    id: u.id,
    email,
    name,
    profile: asProfile(meta.profile),
    plan: u.app_metadata?.plan === 'pro' ? 'pro' : 'free',
    admin: u.app_metadata?.admin === true,
    ageCheck: asAgeCheck(meta.age_check),
    apple: usesApple(u.app_metadata),
  };
}

// Couldn't reach Supabase (offline, timed out), as opposed to Supabase answering no.
function isNetworkError(e: { name?: string; status?: number; message?: string }) {
  const msg = (e.message ?? '').toLowerCase();
  return e.name === 'AuthRetryableFetchError' || e.status === 0 || (e.status ?? 0) >= 500 || msg.includes('fetch') || msg.includes('network');
}

function mapError(e: { code?: string; message?: string; status?: number } | null | undefined): AuthError {
  if (!e) return 'unknown';
  const code = e.code ?? '';
  const msg = (e.message ?? '').toLowerCase();
  if (code === 'invalid_credentials' || msg.includes('invalid login')) return 'wrongLogin';
  if (code === 'email_not_confirmed' || msg.includes('not confirmed')) return 'notConfirmed';
  if (code === 'user_already_exists' || code === 'email_exists' || msg.includes('already registered')) return 'emailTaken';
  if (code === 'weak_password' || msg.includes('password')) return 'weakPassword';
  if (code === 'email_address_invalid' || msg.includes('email')) return 'invalidEmail';
  if (msg.includes('fetch') || msg.includes('network')) return 'network';
  return 'unknown';
}

// The preview keeps accounts only on this device, for trying the app, so every preview account gets the switch.
function previewUser(email: string, acc: PreviewAccounts[string]): Account {
  return { id: acc.id, email, name: acc.name, profile: asProfile(acc.profile), plan: acc.plan === 'pro' ? 'pro' : 'free', admin: true, ageCheck: asAgeCheck(acc.ageCheck), apple: false };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<Account | null>(null);
  // The signed-in account as it is (not the admin's Free/Pro view), for callbacks that need it.
  const realUser = useRef<Account | null>(null);
  realUser.current = user;
  const [recovering, setRecovering] = useState(false);
  const [linkError, setLinkError] = useState<AuthError | null>(null);
  const [planView, setPlanViewState] = useState<Plan | null>(null);
  const [sessionLost, setSessionLost] = useState(false);
  // The user pressed Log out (or Sign in again): the session ending is meant, not something to ride out.
  const leaving = useRef(false);
  const mode = supabase ? 'online' : 'preview';

  // Remember the signed in account on this device (see LAST_ACCOUNT).
  useEffect(() => {
    if (supabase && user && !sessionLost) AsyncStorage.setItem(LAST_ACCOUNT, JSON.stringify(user)).catch(() => {});
  }, [user, sessionLost]);

  useEffect(() => {
    AsyncStorage.getItem(PLAN_VIEW)
      .then((v) => setPlanViewState(v === 'pro' || v === 'free' ? v : null))
      .catch(() => {});
  }, []);

  const setPlanView = useCallback((plan: Plan) => {
    setPlanViewState(plan);
    AsyncStorage.setItem(PLAN_VIEW, plan).catch(() => {});
  }, []);

  // What the screens see: an admin's switch overrides the plan; nobody else is affected.
  const shown = useMemo(() => (user?.admin && planView ? { ...user, plan: planView } : user), [user, planView]);

  useEffect(() => {
    if (supabase) {
      const client = supabase;
      // Google or an email link can come back with ?error=...&error_description=... (query or hash).
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const { search, hash, pathname } = window.location;
        const params = new URLSearchParams(`${search.slice(1)}&${hash.slice(1)}`);
        if ((params.get('error') || params.get('error_description')) && !(params.get('state') ?? '').startsWith('health.')) {
          setLinkError('linkFailed');
          window.history.replaceState(null, '', pathname);
        }
      }
      // Opening the app after a while away, the session token has expired and has to be renewed online.
      // With no signal yet (the phone just unlocked, a gym with bad coverage) that fails or takes a long time,
      // and the account was shown as signed out. Only Supabase saying the session is gone signs out now:
      // otherwise the account saved on the device is used, and the session renews by itself once online.
      let settled = false;
      const fromDevice = async () => {
        try {
          const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
          const saved = raw ? (JSON.parse(raw) as { user?: Parameters<typeof fromSupabaseUser>[0] }) : null;
          return saved?.user?.id ? fromSupabaseUser(saved.user) : await keepLast();
        } catch {
          return keepLast();
        }
      };
      // The session is gone but the user never logged out (the refresh token was refused: the phone froze the
      // page while it was being renewed, a gym wifi answered instead of Supabase...). Throwing them to the sign
      // in screen mid-workout lost the workout, so the account stays on the device, with a note to sign in again.
      const keepLast = async () => {
        const u = await lastAccount();
        if (u) setSessionLost(true);
        return u;
      };
      const settle = (u: Account | null) => {
        if (settled) return;
        settled = true;
        setUser(u);
        setReady(true);
      };
      const slow = setTimeout(() => fromDevice().then(settle), 4000);
      client.auth
        .getSession()
        .then(async ({ data, error }) => {
          if (data.session) return settle(fromSupabaseUser(data.session.user));
          // A network problem, not a missing session: keep the account from the device.
          settle(error && isNetworkError(error) ? await fromDevice() : await keepLast());
        })
        .catch(async () => settle(await fromDevice()))
        .finally(() => clearTimeout(slow));
      const { data } = client.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') setRecovering(true);
        // No session on the first event can just mean it couldn't be renewed yet (offline): the start-up above decides.
        if (!session && event === 'INITIAL_SESSION') return;
        settled = true;
        if (!session && !leaving.current) {
          keepLast().then((u) => {
            setUser((cur) => (u && (!cur || cur.id === u.id) ? (cur ?? u) : null));
            setReady(true);
          });
          return;
        }
        if (session) setSessionLost(false);
        setUser(session ? fromSupabaseUser(session.user) : null);
        setReady(true);
      });
      // Roles (Pro, admin) live in the account. Read them again when the app comes back to the front, so Pro
      // given or taken away by an admin shows the next time they open the app (at most every 5 minutes).
      // Reading the account doesn't touch the session; it's only renewed when a role actually changed.
      let lastRefresh = Date.now();
      const refresh = () => {
        if (Date.now() - lastRefresh < 5 * 60_000) return;
        lastRefresh = Date.now();
        client.auth
          .getSession()
          .then(async ({ data: d }) => {
            if (!d.session) return;
            const { data: fresh, error } = await client.auth.getUser();
            if (error || !fresh.user) return;
            const roles = (m?: Record<string, unknown>) => JSON.stringify([m?.plan ?? null, m?.admin ?? null, m?.coach ?? null]);
            if (roles(fresh.user.app_metadata) !== roles(d.session.user.app_metadata)) await client.auth.refreshSession();
            else setUser(fromSupabaseUser(fresh.user));
          })
          .catch(() => {});
      };
      const appState = AppState.addEventListener('change', (s) => s === 'active' && refresh());
      const doc = Platform.OS === 'web' && typeof document !== 'undefined' ? document : null;
      const onVisible = () => doc?.visibilityState === 'visible' && refresh();
      doc?.addEventListener('visibilitychange', onVisible);
      return () => {
        clearTimeout(slow);
        data.subscription.unsubscribe();
        appState.remove();
        doc?.removeEventListener('visibilitychange', onVisible);
      };
    }
    (async () => {
      try {
        const email = await AsyncStorage.getItem(PREVIEW_SESSION);
        const accounts: PreviewAccounts = JSON.parse((await AsyncStorage.getItem(PREVIEW_ACCOUNTS)) ?? '{}');
        if (email && accounts[email]) setUser(previewUser(email, accounts[email]));
      } catch {
        // storage blocked: start signed out
      }
      setReady(true);
    })();
  }, []);

  const signIn = useCallback(async (rawEmail: string, password: string): Promise<AuthResult> => {
    const email = cleanEmail(rawEmail);
    if (!validEmail(email)) return { ok: false, error: 'invalidEmail' };
    if (!password) return { ok: false, error: 'wrongLogin' };
    if (supabase) {
      try {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) return { ok: false, error: mapError(error) };
        setUser(fromSupabaseUser(data.user));
        return { ok: true, value: undefined };
      } catch {
        return { ok: false, error: 'network' };
      }
    }
    const accounts: PreviewAccounts = JSON.parse((await AsyncStorage.getItem(PREVIEW_ACCOUNTS)) ?? '{}');
    const acc = accounts[email];
    if (!acc || acc.hash !== hashPassword(email, password)) return { ok: false, error: 'wrongLogin' };
    await AsyncStorage.setItem(PREVIEW_SESSION, email);
    setUser(previewUser(email, acc));
    return { ok: true, value: undefined };
  }, []);

  const signUp = useCallback(async (rawName: string, rawEmail: string, password: string): Promise<AuthResult<boolean>> => {
    const name = rawName.trim();
    const email = cleanEmail(rawEmail);
    if (!name) return { ok: false, error: 'nameMissing' };
    if (!validEmail(email)) return { ok: false, error: 'invalidEmail' };
    if (password.length < MIN_PASSWORD) return { ok: false, error: 'weakPassword' };
    if (supabase) {
      try {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { name }, emailRedirectTo: redirectUrl() },
        });
        if (error) return { ok: false, error: mapError(error) };
        // With email confirmation on, an existing address comes back with no identities.
        if (data.user && data.user.identities?.length === 0) return { ok: false, error: 'emailTaken' };
        if (data.session) {
          setUser(fromSupabaseUser(data.session.user));
          return { ok: true, value: false };
        }
        return { ok: true, value: true };
      } catch {
        return { ok: false, error: 'network' };
      }
    }
    const accounts: PreviewAccounts = JSON.parse((await AsyncStorage.getItem(PREVIEW_ACCOUNTS)) ?? '{}');
    if (accounts[email]) return { ok: false, error: 'emailTaken' };
    const id = `local_${Date.now().toString(36)}`;
    accounts[email] = { id, name, hash: hashPassword(email, password) };
    await AsyncStorage.setItem(PREVIEW_ACCOUNTS, JSON.stringify(accounts));
    await AsyncStorage.setItem(PREVIEW_SESSION, email);
    setUser({ id, email, name, profile: null, plan: 'free', admin: true, ageCheck: null, apple: false });
    return { ok: true, value: false };
  }, []);

  const canUseGoogle = !!supabase && Platform.OS === 'web';

  const signInWithGoogle = useCallback(async (): Promise<AuthResult> => {
    if (!supabase || Platform.OS !== 'web') return { ok: false, error: 'unknown' };
    try {
      const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectUrl() } });
      if (error) return { ok: false, error: mapError(error) };
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, error: 'network' };
    }
  }, []);

  // Apple's sheet only exists on an iPhone (iOS 13 and later); the module answers false everywhere else.
  const [canUseApple, setCanUseApple] = useState(false);
  useEffect(() => {
    if (!supabase || Platform.OS !== 'ios') return;
    AppleAuthentication.isAvailableAsync()
      .then(setCanUseApple)
      .catch(() => setCanUseApple(false));
  }, []);

  const signInWithApple = useCallback(async (): Promise<AuthResult> => {
    const client = supabase;
    if (!client || Platform.OS !== 'ios') return { ok: false, error: 'unknown' };
    let credential: AppleAuthentication.AppleAuthenticationCredential;
    // A one-time value: Apple gets its SHA-256 and puts that in the token, Supabase gets the value itself and
    // checks they match, so a token taken from somewhere else can't be replayed.
    const nonce = Crypto.randomUUID();
    try {
      const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce);
      credential = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
        nonce: hashed,
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return { ok: false, error: 'canceled' };
      return { ok: false, error: 'unknown' };
    }
    if (!credential.identityToken) return { ok: false, error: 'unknown' };
    try {
      const { data, error } = await client.auth.signInWithIdToken({ provider: 'apple', token: credential.identityToken, nonce });
      if (error || !data.user) return { ok: false, error: error && isNetworkError(error) ? 'network' : 'unknown' };
      let signedIn = data.user;
      // Apple shares the name only the first time: keep it on the account then (never over a name already there).
      const named = appleNameData(credential.fullName);
      const meta = signedIn.user_metadata ?? {};
      if (named && !(typeof meta.name === 'string' && meta.name.trim())) {
        try {
          const { data: updated } = await client.auth.updateUser({ data: named });
          if (updated.user) signedIn = updated.user;
        } catch {
          // Signed in anyway; the name falls back to the email until they change it.
        }
      }
      setUser(fromSupabaseUser(signedIn));
      // So that deleting the account can take SadBarz out of their Apple account too (Apple asks for it), the
      // server trades this one-time code for a token it keeps. Best effort: the code is only good for 5 minutes.
      if (credential.authorizationCode) {
        client.functions.invoke('apple-link', { body: { code: credential.authorizationCode } }).catch(() => {});
      }
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, error: 'network' };
    }
  }, []);

  const resetPassword = useCallback(async (rawEmail: string): Promise<AuthResult> => {
    const email = cleanEmail(rawEmail);
    if (!validEmail(email)) return { ok: false, error: 'invalidEmail' };
    if (supabase) {
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() });
        if (error) return { ok: false, error: mapError(error) };
      } catch {
        return { ok: false, error: 'network' };
      }
    }
    // Same answer whether or not the address has an account, so nobody can probe for accounts.
    return { ok: true, value: undefined };
  }, []);

  const setNewPassword = useCallback(async (password: string): Promise<AuthResult> => {
    if (password.length < MIN_PASSWORD) return { ok: false, error: 'weakPassword' };
    if (!supabase) return { ok: false, error: 'unknown' };
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return { ok: false, error: mapError(error) };
      setRecovering(false);
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, error: 'network' };
    }
  }, []);

  const saveProfile = useCallback(
    async (profile: Profile): Promise<AuthResult> => {
      if (!user) return { ok: false, error: 'unknown' };
      if (supabase) {
        try {
          // Kept in the account's metadata, so it follows the user to every device and the coach can read it.
          const { data, error } = await supabase.auth.updateUser({ data: { profile } });
          if (error) return { ok: false, error: mapError(error) };
          setUser(fromSupabaseUser(data.user));
          return { ok: true, value: undefined };
        } catch {
          return { ok: false, error: 'network' };
        }
      }
      try {
        const accounts: PreviewAccounts = JSON.parse((await AsyncStorage.getItem(PREVIEW_ACCOUNTS)) ?? '{}');
        if (accounts[user.email]) {
          accounts[user.email].profile = profile;
          await AsyncStorage.setItem(PREVIEW_ACCOUNTS, JSON.stringify(accounts));
        }
      } catch {
        // storage blocked: keep it for this visit only
      }
      setUser({ ...user, profile });
      return { ok: true, value: undefined };
    },
    [user],
  );

  const saveAgeCheck = useCallback(
    async (check: AgeCheck): Promise<AuthResult> => {
      if (!user) return { ok: false, error: 'unknown' };
      if (supabase) {
        try {
          // On the account, so every device knows it (and the app's gate reads it from there).
          const { data, error } = await supabase.auth.updateUser({ data: { age_check: check } });
          if (error) return { ok: false, error: mapError(error) };
          // And a row the athlete can add but never change or delete: the record of who accepted what, when.
          // Best effort: the table may not be created yet, and the account already holds the same answer.
          const g = check.guardian;
          await supabase
            .from('age_consents')
            .insert({
              user_id: data.user.id,
              birth_year: check.birthYear,
              birth_month: check.birthMonth,
              answered_at: check.answeredAt || null,
              terms_version: g?.termsVersion ?? check.termsVersion,
              guardian_name: g?.name ?? null,
              guardian_email: g?.email ?? null,
              guardian_accepted_at: g?.acceptedAt ?? null,
            })
            .then(
              () => {},
              () => {},
            );
          setUser(fromSupabaseUser(data.user));
          return { ok: true, value: undefined };
        } catch {
          return { ok: false, error: 'network' };
        }
      }
      try {
        const accounts: PreviewAccounts = JSON.parse((await AsyncStorage.getItem(PREVIEW_ACCOUNTS)) ?? '{}');
        if (accounts[user.email]) {
          accounts[user.email].ageCheck = check;
          await AsyncStorage.setItem(PREVIEW_ACCOUNTS, JSON.stringify(accounts));
        }
      } catch {
        // storage blocked: keep it for this visit only
      }
      setUser({ ...user, ageCheck: check });
      return { ok: true, value: undefined };
    },
    [user],
  );

  const markProInterest = useCallback(async (): Promise<AuthResult> => {
    if (!supabase) return { ok: true, value: undefined };
    try {
      const { data, error } = await supabase.auth.updateUser({ data: { pro_interest_at: new Date().toISOString() } });
      if (error) return { ok: false, error: mapError(error) };
      setUser(fromSupabaseUser(data.user));
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, error: 'network' };
    }
  }, []);

  const signOut = useCallback(async () => {
    leaving.current = true;
    await AsyncStorage.removeItem(LAST_ACCOUNT).catch(() => {});
    if (supabase) {
      await supabase.auth.signOut().catch(() => {});
    } else {
      await AsyncStorage.removeItem(PREVIEW_SESSION).catch(() => {});
    }
    setRecovering(false);
    setSessionLost(false);
    setUser(null);
    leaving.current = false;
  }, []);

  const deleteAccount = useCallback(async (): Promise<DeleteResult> => {
    const me = realUser.current;
    if (!me) return { ok: false, error: 'failed' };
    const res = await deleteOnServer();
    if (!res.ok) return res;
    if (!supabase) {
      // Preview: the account only lives on this device.
      const accounts: PreviewAccounts = JSON.parse((await AsyncStorage.getItem(PREVIEW_ACCOUNTS).catch(() => null)) ?? '{}');
      delete accounts[me.email];
      await AsyncStorage.setItem(PREVIEW_ACCOUNTS, JSON.stringify(accounts)).catch(() => {});
    }
    // Signed out first, so nothing saves the account's data again after it's forgotten.
    await signOut();
    await forgetOnDevice(me.id);
    return { ok: true };
  }, [signOut]);

  const signInAgain = useCallback(() => {
    void signOut();
  }, [signOut]);

  const value = useMemo<AuthValue>(
    () => ({ ready, user: shown, mode, recovering, sessionLost, signInAgain, linkError, clearLinkError: () => setLinkError(null), signIn, signUp, canUseGoogle, signInWithGoogle, canUseApple, signInWithApple, resetPassword, setNewPassword, saveProfile, saveAgeCheck, markProInterest, setPlanView, signOut, deleteAccount }),
    [ready, shown, mode, recovering, sessionLost, signInAgain, linkError, signIn, signUp, canUseGoogle, signInWithGoogle, canUseApple, signInWithApple, resetPassword, setNewPassword, saveProfile, saveAgeCheck, markProInterest, setPlanView, signOut, deleteAccount],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
