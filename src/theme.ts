// Two looks, day and night, that share the same layout: warm paper or near-black, with one lime accent.
// `colors` is one object that every screen reads while it draws. Switching the look changes its values
// (applyTheme) and then draws the app again (see store/Theme.tsx), so nothing may copy a color into a
// constant when a file loads: read colors.x inside the component, or inside a function it calls.

export type ThemeName = 'day' | 'night';

const LIME = '#D7F94A';

const NIGHT = {
  bg: '#0B0B0A',
  surface: '#181816',
  surface2: '#262522',
  border: '#2A2925',
  text: '#F0EDE6',
  muted: '#9A968D',
  faint: '#5F5C55',
  /** Lime: fills (chips, the rest timer, selected states). Text on it uses accentText. */
  accent: LIME,
  /** Text and lines drawn in the accent color on a normal background (readable in both looks). */
  accentInk: LIME,
  accentText: '#111111',
  /** The main button: lime at night, black with lime text by day. */
  btn: LIME,
  btnText: '#111111',
  /** The floating tab bar. */
  navBg: 'rgba(30,30,28,0.94)',
  shadow: 'rgba(0,0,0,0.5)',
  rest: '#3AA0FF',
  danger: '#FF5A4D',
  success: '#3DDC84',
  warn: '#FFB020',
};

const DAY: typeof NIGHT = {
  bg: '#F2F0EB',
  surface: '#FFFFFF',
  surface2: '#E6E3DB',
  border: '#E2DED5',
  text: '#121211',
  muted: '#67645D',
  faint: '#9A968D',
  accent: LIME,
  accentInk: '#4F6B00',
  accentText: '#111111',
  btn: '#121211',
  btnText: LIME,
  navBg: 'rgba(255,255,255,0.94)',
  shadow: 'rgba(17,17,17,0.12)',
  rest: '#2F6FD6',
  danger: '#D93B2B',
  success: '#1E9E55',
  warn: '#B87300',
};

export const colors = { ...NIGHT };

let current: ThemeName = 'night';

export function applyTheme(name: ThemeName) {
  current = name;
  Object.assign(colors, name === 'day' ? DAY : NIGHT);
}

export function themeName(): ThemeName {
  return current;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };

export const radius = { sm: 10, md: 14, lg: 20, xl: 26, pill: 999 };

export const font = {
  title: 30,
  h2: 22,
  body: 16,
  small: 13,
  tiny: 11,
};

/** Barlow Condensed, loaded in App.tsx. Big titles, numbers, labels and buttons use it. */
export const fonts = {
  display: 'BarlowCondensed_800ExtraBold',
  bold: 'BarlowCondensed_700Bold',
  semi: 'BarlowCondensed_600SemiBold',
};

/**
 * A value built from colors that a file keeps at the top level (a style sheet, a color table): it is built
 * again the first time it's read after the look changes, so it never keeps the old look's colors.
 */
export function themed<T extends object>(make: () => T): T {
  let cache: T | undefined;
  let at: ThemeName | undefined;
  const get = () => {
    if (!cache || at !== current) {
      cache = make();
      at = current;
    }
    return cache;
  };
  return new Proxy({} as T, {
    get: (_t, k) => Reflect.get(get(), k),
    has: (_t, k) => Reflect.has(get(), k),
    ownKeys: () => Reflect.ownKeys(get()),
    getOwnPropertyDescriptor: (_t, k) => {
      const d = Reflect.getOwnPropertyDescriptor(get(), k);
      return d ? { ...d, configurable: true } : undefined;
    },
  });
}
