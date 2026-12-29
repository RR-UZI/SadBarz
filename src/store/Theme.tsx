// Day or night look. The choice is kept on this device: Auto follows the phone, Día and Noche fix it.
// Changing it sets the shared colors (theme.ts) and draws the app again; open screens stay where they are.
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance, useColorScheme } from 'react-native';

import type { ThemeName } from '../theme';

export type ThemeMode = 'auto' | 'day' | 'night';

const KEY = 'sadbarz.theme';

interface ThemeState {
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  /** The look in use now. */
  name: ThemeName;
  /** False until the saved choice is read, so the app doesn't flash the other look. */
  loaded: boolean;
}

const ThemeContext = createContext<ThemeState | null>(null);

export function resolveTheme(mode: ThemeMode, system: string | null | undefined): ThemeName {
  if (mode === 'day' || mode === 'night') return mode;
  return system === 'light' ? 'day' : 'night';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme() ?? Appearance.getColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('auto');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        if (v === 'auto' || v === 'day' || v === 'night') setModeState(v);
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const name = resolveTheme(mode, system);

  const value = useMemo<ThemeState>(
    () => ({
      mode,
      name,
      loaded,
      setMode: (m) => {
        setModeState(m);
        AsyncStorage.setItem(KEY, m).catch(() => {});
      },
    }),
    [mode, name, loaded],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
