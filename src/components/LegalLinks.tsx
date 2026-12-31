import React from 'react';
import { Pressable, View } from 'react-native';

import { useT } from '../i18n';
import { openLegal, type LegalPage } from '../lib/legal';
import { useApp } from '../store/AppStore';
import { colors, space } from '../theme';
import { Txt } from './ui';

// "Terms of Use · Privacy Policy", each opening its page in the app's language.
export function LegalLinks({ align = 'center' }: { align?: 'center' | 'left' }) {
  const t = useT();
  const { settings } = useApp();
  const link = (page: LegalPage, label: string) => (
    <Pressable onPress={() => openLegal(page, settings.language)} accessibilityRole="link" hitSlop={8}>
      <Txt variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
        {label}
      </Txt>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: align === 'center' ? 'center' : 'flex-start' }}>
      {link('terms', t('legal.terms'))}
      <Txt variant="small" color={colors.faint}>
        ·
      </Txt>
      {link('privacy', t('legal.privacy'))}
    </View>
  );
}
