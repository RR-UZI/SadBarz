// Whether the phone (or browser) has internet. Training never needs it: workouts are saved on the device
// and go up to the account when the connection comes back (store/AppStore.tsx).
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { Platform } from 'react-native';

/** Offline only when the system says so: unknown (null) counts as online, so a slow check never shows the bar. */
export function isOnline(s: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>): boolean {
  return s.isConnected !== false && s.isInternetReachable !== false;
}

/** Calls `cb` now and on every change; returns the function that stops listening. */
export function watchOnline(cb: (online: boolean) => void): () => void {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return () => {};
    const update = () => cb(navigator.onLine !== false);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }
  return NetInfo.addEventListener((s) => cb(isOnline(s)));
}
