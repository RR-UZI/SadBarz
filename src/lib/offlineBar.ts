// What the bar at the top shows about the connection (components/OfflineBar.tsx):
// offline → "saved, uploads when you're back online"; back online → uploading (spinning circle) → ✓ uploaded → gone.
import type { SyncStatus } from '../store/AppStore';

export type BarPhase = 'hidden' | 'offline' | 'uploading' | 'done';

// How long the ✓ stays, and the longest the spinning circle shows (the store keeps retrying after that, quietly).
export const DONE_MS = 2500;
export const UPLOADING_MAX_MS = 30_000;

/**
 * The next phase. `syncedSince` is true when a sync finished after the connection came back, so a
 * "synced" from before going offline doesn't count as uploaded.
 */
export function nextPhase(prev: BarPhase, online: boolean, status: SyncStatus, syncedSince: boolean): BarPhase {
  if (!online) return 'offline';
  if (prev === 'offline') return status === 'off' ? 'done' : syncedSince ? 'done' : 'uploading';
  if (prev === 'uploading' && syncedSince) return 'done';
  return prev;
}
