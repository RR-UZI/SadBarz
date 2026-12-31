// Which language the app offers first when it opens for the first time. The launch is in the US and Mexico:
// US phones get English first, Mexican phones Spanish first. Elsewhere the phone's own language decides
// (English when it's neither). The phone's region wins over its language, so a Mexican phone set to English
// still starts on Spanish (either one can be picked).
import type { Language } from '../types';

export interface PhoneLocale {
  languageCode?: string | null;
  regionCode?: string | null;
}

const BY_REGION: Record<string, Language> = { US: 'en', MX: 'es' };

export function firstLanguage(locales: readonly PhoneLocale[]): Language {
  const region = locales[0]?.regionCode?.toUpperCase();
  if (region && BY_REGION[region]) return BY_REGION[region];
  for (const l of locales) {
    const code = l.languageCode?.toLowerCase();
    if (code === 'es' || code === 'en') return code;
  }
  return 'en';
}

/** Both languages, the first one to offer on top. */
export function languageOrder(first: Language): Language[] {
  return first === 'es' ? ['es', 'en'] : ['en', 'es'];
}
