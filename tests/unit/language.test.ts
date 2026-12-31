import { describe, expect, it } from 'vitest';

import { firstLanguage, languageOrder } from '../../src/lib/language';

describe('firstLanguage', () => {
  it('offers English first on US phones and Spanish first on Mexican phones', () => {
    expect(firstLanguage([{ languageCode: 'es', regionCode: 'US' }])).toBe('en');
    expect(firstLanguage([{ languageCode: 'en', regionCode: 'MX' }])).toBe('es');
    expect(firstLanguage([{ languageCode: 'en', regionCode: 'us' }])).toBe('en');
  });

  it("uses the phone's language in other regions", () => {
    expect(firstLanguage([{ languageCode: 'es', regionCode: 'ES' }])).toBe('es');
    expect(firstLanguage([{ languageCode: 'en', regionCode: 'GB' }])).toBe('en');
    expect(firstLanguage([{ languageCode: 'fr', regionCode: 'FR' }, { languageCode: 'es', regionCode: 'FR' }])).toBe('es');
  });

  it('falls back to English', () => {
    expect(firstLanguage([{ languageCode: 'fr', regionCode: 'FR' }])).toBe('en');
    expect(firstLanguage([{ languageCode: null, regionCode: null }])).toBe('en');
    expect(firstLanguage([])).toBe('en');
  });
});

describe('languageOrder', () => {
  it('puts the first language on top', () => {
    expect(languageOrder('en')).toEqual(['en', 'es']);
    expect(languageOrder('es')).toEqual(['es', 'en']);
  });
});
