// Free vs Pro. The plan lives in the account's app_metadata (`plan: 'pro'`),
// which only the server can change, so a user can't make themselves Pro.
import { Platform } from 'react-native';

import { useApp } from '../store/AppStore';
import { useAuth } from '../store/Auth';
import type { Routine } from '../types';

export type Plan = 'free' | 'pro';

/** Pro prices in USD, shown on the web's Pro pop-up (hidden on phones until the in-app purchase exists). */
export const PRO_PRICE = { month: 20, year: 160 };

/** Own routines a free account can keep. The examples and routines from plan codes don't count. */
export const FREE_ROUTINE_LIMIT = 5;

export function ownRoutines(routines: Routine[]) {
  return routines.filter((r) => !r.example && !r.fromCode);
}

export function useRoutineLimit() {
  const { user } = useAuth();
  const { routines } = useApp();
  const isPro = user?.plan === 'pro';
  const used = ownRoutines(routines).length;
  return { isPro, used, limit: FREE_ROUTINE_LIMIT, canAdd: isPro || used < FREE_ROUTINE_LIMIT };
}

// Pro can't be bought in the phone app yet (it will be an App Store in-app purchase), and Apple rejects an app that
// shows a price or a buy button for something nobody can buy. So on phones the Pro pop-up shows what Pro has, without
// the price or the "I want Pro" button. The web keeps both, to collect interest.
export const PRO_OFFER_SHOWN = Platform.OS === 'web';

// The Pro pop-up is drawn by <ProHost />; screens open it with showPro().
export type ProReason = 'routineLimit' | 'info';
let open: ((reason: ProReason) => void) | null = null;

export function registerProHost(fn: ((reason: ProReason) => void) | null) {
  open = fn;
}

export function showPro(reason: ProReason = 'info') {
  open?.(reason);
}
