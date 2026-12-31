import { Linking, Platform } from 'react-native';

import type { Language } from '../types';

// The Terms of Use and the Privacy Policy are static pages on sadbarz.com (public/terms, public/privacy and their
// Spanish versions), so the App Store listing and the app point to the same text.
export const LEGAL_SITE = 'https://www.sadbarz.com';

export type LegalPage = 'terms' | 'privacy';

const PATHS: Record<Language, Record<LegalPage, string>> = {
  es: { terms: '/terminos', privacy: '/privacidad' },
  en: { terms: '/terms', privacy: '/privacy' },
};

export function legalPath(page: LegalPage, lang: Language) {
  return PATHS[lang]?.[page] ?? PATHS.es[page];
}

// On the web the page opens on the same site (a preview build shows its own copy); on phones, on sadbarz.com.
export function legalUrl(page: LegalPage, lang: Language) {
  return Platform.OS === 'web' ? legalPath(page, lang) : LEGAL_SITE + legalPath(page, lang);
}

export function openLegal(page: LegalPage, lang: Language) {
  const url = legalUrl(page, lang);
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener');
    return;
  }
  void Linking.openURL(url).catch(() => {});
}
