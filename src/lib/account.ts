// Deleting an account: the server deletes it and everything saved with it (supabase/functions/delete-account),
// and the app forgets what this device kept for it.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { supabase } from './supabase';

export type DeleteError = 'admin' | 'offline' | 'failed';
export type DeleteResult = { ok: true } | { ok: false; error: DeleteError };

/** What this device keeps for one account. Device settings (sounds, language) are not personal and stay. */
export function localKeys(userId: string): string[] {
  return [
    `sadbarz:v1:${userId}`,
    `sadbarz:coach-chat:${userId}`,
    `sadbarz:my-plan:${userId}`,
    `sadbarz:export-queue:${userId}`,
    `sadbarz:avatar-upload:${userId}`,
    'sadbarz:active-workout',
    'sadbarz:last-account',
    'sadbarz:plan-view',
    // The age answer and the guardian's name and email (store/AgeCheck). Under 13 it's written back after.
    'sadbarz:age-check',
  ];
}

/** Asks the server to delete the signed-in account. Nothing is deleted on the device here. */
export async function deleteOnServer(): Promise<DeleteResult> {
  if (!supabase) return { ok: true };
  try {
    const { data, error } = await supabase.functions.invoke('delete-account', { body: { confirm: true } });
    if (!error && (data as { ok?: boolean } | null)?.ok) return { ok: true };
    const res = (error as { context?: Response } | null)?.context;
    if (!res) return { ok: false, error: 'offline' };
    const answer = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: answer.error === 'admin' ? 'admin' : 'failed' };
  } catch {
    return { ok: false, error: 'offline' };
  }
}

/** Forgets on this device everything kept for the account. */
export async function forgetOnDevice(userId: string): Promise<void> {
  await AsyncStorage.multiRemove(localKeys(userId)).catch(() => {});
}
