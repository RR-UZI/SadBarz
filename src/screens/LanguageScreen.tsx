// The first screen on a new phone: pick English or Spanish before signing up and answering the questions.
// The phone's region decides which one is on top and picked already (lib/language); tapping the other one
// switches the screen to it right away.
import React from 'react';
import { View } from 'react-native';

import { LogoMark } from '../components/Logo';
import { Option } from '../components/onboarding';
import { Button, Screen, Txt } from '../components/ui';
import { useT } from '../i18n';
import { languageOrder } from '../lib/language';
import { useApp } from '../store/AppStore';
import type { Language } from '../types';
import { colors, space } from '../theme';

// Each language in its own words, so it's readable whichever one is showing.
const NAMES: Record<Language, { label: string; sub: string }> = {
  en: { label: 'English', sub: 'Continue in English' },
  es: { label: 'Español', sub: 'Continuar en español' },
};

export function LanguageScreen({ first }: { first: Language }) {
  const t = useT();
  const { settings, updateSettings, confirmLanguage } = useApp();
  return (
    <Screen footer={<Button label={t('lang.continue')} size="lg" onPress={confirmLanguage} />}>
      <View style={{ alignItems: 'center', paddingTop: space.xl * 2, paddingBottom: space.xl }}>
        <LogoMark size={96} />
      </View>
      <View style={{ gap: 6, marginBottom: space.xl }}>
        <Txt variant="title">{t('lang.title')}</Txt>
        <Txt color={colors.muted}>{t('lang.help')}</Txt>
      </View>
      <View accessibilityRole="radiogroup" style={{ gap: space.sm }}>
        {languageOrder(first).map((lang) => (
          <Option key={lang} label={NAMES[lang].label} sub={NAMES[lang].sub} active={settings.language === lang} onPress={() => updateSettings({ language: lang })} />
        ))}
      </View>
    </Screen>
  );
}
