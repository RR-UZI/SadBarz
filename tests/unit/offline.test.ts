// Training without internet: when the phone counts as offline, what the bar at the top shows, and the
// Google Health copies that wait on the phone until the connection is back.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, describe, expect, it } from 'vitest';

import { enqueueExport, exportQueueKey, flushExports, queuedExports, type ExportBody, type SendResult } from '../../src/lib/exportQueue';
import { nextPhase } from '../../src/lib/offlineBar';
import { isOnline } from '../../src/lib/online';
import { localKeys } from '../../src/lib/account';

const body = (id: string): ExportBody => ({ workoutId: id, start: 1, end: 2, timeline: [], utcOffsetMin: -360 });

afterEach(() => AsyncStorage.clear());

describe('isOnline', () => {
  it('is offline only when the system says so', () => {
    expect(isOnline({ isConnected: false, isInternetReachable: null })).toBe(false);
    expect(isOnline({ isConnected: true, isInternetReachable: false })).toBe(false); // wifi without internet
    expect(isOnline({ isConnected: true, isInternetReachable: true })).toBe(true);
    // Still checking: counts as online, so the bar doesn't flash at start.
    expect(isOnline({ isConnected: null, isInternetReachable: null })).toBe(true);
    expect(isOnline({ isConnected: true, isInternetReachable: null })).toBe(true);
  });
});

describe('the bar at the top', () => {
  it('shows offline, then uploading when the connection is back, then ✓', () => {
    let p = nextPhase('hidden', false, 'error', false);
    expect(p).toBe('offline');
    p = nextPhase(p, true, 'syncing', false);
    expect(p).toBe('uploading');
    // a failed try keeps the circle spinning (the app tries again)
    p = nextPhase(p, true, 'error', false);
    expect(p).toBe('uploading');
    p = nextPhase(p, true, 'synced', true);
    expect(p).toBe('done');
  });

  it("doesn't count a sync from before going offline as uploaded", () => {
    expect(nextPhase('offline', true, 'synced', false)).toBe('uploading');
  });

  it('losing the connection again goes back to offline', () => {
    expect(nextPhase('uploading', false, 'syncing', false)).toBe('offline');
    expect(nextPhase('done', false, 'synced', true)).toBe('offline');
  });

  it('in preview mode (no account in the cloud) just says it is back', () => {
    expect(nextPhase('offline', true, 'off', false)).toBe('done');
  });

  it('stays hidden while online', () => {
    expect(nextPhase('hidden', true, 'synced', true)).toBe('hidden');
    expect(nextPhase('hidden', true, 'error', false)).toBe('hidden');
  });
});

describe('Google Health copies made offline', () => {
  it('wait on the phone, one per workout', async () => {
    await enqueueExport('u1', body('w1'));
    await enqueueExport('u1', body('w2'));
    await enqueueExport('u1', body('w1')); // the same workout again replaces it
    expect((await queuedExports('u1')).map((b) => b.workoutId)).toEqual(['w2', 'w1']);
    expect(await queuedExports('u2')).toEqual([]); // each account has its own
  });

  it('go when the connection is back, and leave the phone', async () => {
    await enqueueExport('u1', body('w1'));
    await enqueueExport('u1', body('w2'));
    const sent: string[] = [];
    const left = await flushExports('u1', async (b) => (sent.push(b.workoutId), 'answered'));
    expect(sent).toEqual(['w1', 'w2']);
    expect(left).toBe(0);
    expect(await AsyncStorage.getItem(exportQueueKey('u1'))).toBeNull();
  });

  it('stop at the first one that still has no internet, and keep the rest', async () => {
    await enqueueExport('u1', body('w1'));
    await enqueueExport('u1', body('w2'));
    await enqueueExport('u1', body('w3'));
    const answers: SendResult[] = ['answered', 'offline'];
    const sent: string[] = [];
    const left = await flushExports('u1', async (b) => {
      sent.push(b.workoutId);
      return answers.shift() ?? 'answered';
    });
    expect(sent).toEqual(['w1', 'w2']); // w3 isn't tried after w2 couldn't go
    expect(left).toBe(2);
    expect((await queuedExports('u1')).map((b) => b.workoutId)).toEqual(['w2', 'w3']);
  });

  it('a server answer of any kind takes it off the list (the server keeps which are saved)', async () => {
    await enqueueExport('u1', body('w1'));
    expect(await flushExports('u1', async () => 'answered')).toBe(0);
  });

  it('are deleted from the phone with the account', () => {
    expect(localKeys('u1')).toContain(exportQueueKey('u1'));
  });
});
