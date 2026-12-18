// The full-size profile photo lives in Supabase Storage (bucket "avatars", one folder per user, see
// supabase/migrations/20261218000000_avatars.sql). Its name is the time the photo was picked (avatarAt,
// which syncs with the user's data), so every device finds it without storing a link, and a new photo
// gets a new address (no stale copy from the cache). Picked without internet, it waits on the phone and
// goes up with the next good sync.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { supabase } from './supabase';

export const AVATAR_BUCKET = 'avatars';
export const avatarPath = (userId: string, at: number) => `${userId}/${at}.jpg`;
export const avatarUploadKey = (userId: string) => `sadbarz:avatar-upload:${userId}`;

interface Pending {
  at: number;
  base64: string;
}

/** Where the full photo is, or null when there's no photo, no account in the cloud, or none was picked yet. */
export function fullAvatarUrl(userId: string | null, at: number, avatar: string | null): string | null {
  if (!supabase || !userId || !avatar || !at) return null;
  return supabase.storage.from(AVATAR_BUCKET).getPublicUrl(avatarPath(userId, at)).data.publicUrl;
}

export function toBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Keeps the full photo on the phone and tries to upload it right away. */
export async function queueAvatarUpload(userId: string, at: number, base64: string): Promise<void> {
  if (!supabase) return;
  try {
    await AsyncStorage.setItem(avatarUploadKey(userId), JSON.stringify({ at, base64 } satisfies Pending));
  } catch {
    // storage full or blocked: still try once now
  }
  await uploadAvatar(userId, { at, base64 });
}

/** Uploads a photo still waiting on the phone. True when nothing is left to upload. */
export async function flushAvatar(userId: string): Promise<boolean> {
  if (!supabase) return true;
  let pending: Pending | null = null;
  try {
    const raw = await AsyncStorage.getItem(avatarUploadKey(userId));
    pending = raw ? (JSON.parse(raw) as Pending) : null;
  } catch {
    return true;
  }
  return pending ? uploadAvatar(userId, pending) : true;
}

let uploading: Promise<boolean> | null = null;
const listeners = new Set<(userId: string, at: number) => void>();

/** Called when a full photo finished uploading (so a screen already showing the small one can load it). */
export function onAvatarUploaded(cb: (userId: string, at: number) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** True while a picked photo is still waiting on the phone (its address doesn't work yet). */
export async function avatarWaiting(userId: string, at: number): Promise<boolean> {
  const raw = await AsyncStorage.getItem(avatarUploadKey(userId)).catch(() => null);
  return !!raw && (JSON.parse(raw) as Pending).at === at;
}

async function uploadAvatar(userId: string, p: Pending): Promise<boolean> {
  if (!supabase) return true;
  // One at a time: a sync finishing while a photo is going doesn't send it twice.
  while (uploading) await uploading.catch(() => {});
  const run = (async () => {
    const store = supabase!.storage.from(AVATAR_BUCKET);
    const { error } = await store.upload(avatarPath(userId, p.at), toBytes(p.base64).buffer as ArrayBuffer, { contentType: 'image/jpeg', upsert: true });
    if (error) {
      // No internet (or the bucket isn't set up yet): it stays and goes with a later sync. Logged so a
      // problem shows in the developer's console instead of failing silently.
      console.warn('avatar upload', error.message);
      return false;
    }
    // Done: forget it here (unless a newer photo was picked meanwhile) and drop the older photos.
    const raw = await AsyncStorage.getItem(avatarUploadKey(userId)).catch(() => null);
    if (raw && (JSON.parse(raw) as Pending).at === p.at) await AsyncStorage.removeItem(avatarUploadKey(userId)).catch(() => {});
    await removeOthers(userId, `${p.at}.jpg`).catch(() => {});
    for (const cb of listeners) cb(userId, p.at);
    return true;
  })();
  uploading = run;
  try {
    return await run.catch(() => false);
  } finally {
    if (uploading === run) uploading = null;
  }
}

async function removeOthers(userId: string, keep: string | null) {
  if (!supabase) return;
  const store = supabase.storage.from(AVATAR_BUCKET);
  const { data } = await store.list(userId, { limit: 100 });
  const old = (data ?? []).map((f) => f.name).filter((n) => n !== keep);
  if (old.length) await store.remove(old.map((n) => `${userId}/${n}`));
}

/** The photo was removed: nothing waits to upload, and its files go (when there's internet). */
export async function removeAvatarFiles(userId: string): Promise<void> {
  if (!supabase) return;
  await AsyncStorage.removeItem(avatarUploadKey(userId)).catch(() => {});
  await removeOthers(userId, null).catch(() => {});
}
