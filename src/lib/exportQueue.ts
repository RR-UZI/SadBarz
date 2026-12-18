// Workouts finished without internet wait here to be saved in Google Health, and go when it's back.
// Kept per user on the device; the server saves each workout once, so sending one twice is harmless.
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface ExportBody {
  workoutId: string;
  start: number;
  end: number;
  timeline: unknown[];
  utcOffsetMin: number;
}

/** 'answered': the server replied (saved, already saved, or can't); 'offline': it never got there. */
export type SendResult = 'answered' | 'offline';

export const exportQueueKey = (userId: string) => `sadbarz:export-queue:${userId}`;

export async function queuedExports(userId: string): Promise<ExportBody[]> {
  try {
    const raw = await AsyncStorage.getItem(exportQueueKey(userId));
    const list = raw ? (JSON.parse(raw) as ExportBody[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function save(userId: string, list: ExportBody[]) {
  try {
    if (list.length) await AsyncStorage.setItem(exportQueueKey(userId), JSON.stringify(list));
    else await AsyncStorage.removeItem(exportQueueKey(userId));
  } catch {
    // storage blocked: the heart card asks the server again when the workout is opened
  }
}

export async function enqueueExport(userId: string, body: ExportBody): Promise<void> {
  const list = await queuedExports(userId);
  await save(userId, [...list.filter((b) => b.workoutId !== body.workoutId), body]);
}

let flushing = false;

/** Sends what waits, oldest first, and stops at the first one that can't get through. Returns how many are left. */
export async function flushExports(userId: string, send: (body: ExportBody) => Promise<SendResult>): Promise<number> {
  if (flushing) return (await queuedExports(userId)).length;
  flushing = true;
  try {
    const list = await queuedExports(userId);
    let sent = 0;
    for (const body of list) {
      if ((await send(body)) === 'offline') break;
      sent++;
    }
    // Read again: a workout may have been queued while these were going.
    const done = new Set(list.slice(0, sent).map((b) => b.workoutId));
    const left = (await queuedExports(userId)).filter((b) => !done.has(b.workoutId));
    if (sent) await save(userId, left);
    return left.length;
  } finally {
    flushing = false;
  }
}
