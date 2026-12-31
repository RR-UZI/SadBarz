// Settings → Delete my account: what gets deleted, a reminder about an App Store subscription, and the
// button (with one more confirmation). Apple requires that accounts can be deleted from inside the app.
import React, { useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Screen, Txt } from '../components/ui';
import { useT } from '../i18n';
import type { DeleteError } from '../lib/account';
import { confirm } from '../lib/confirm';
import { useNav } from '../navigation';
import { useAgeCheck } from '../store/AgeCheck';
import { useAuth } from '../store/Auth';
import { colors, space } from '../theme';

const WHAT = ['deleteAccount.what1', 'deleteAccount.what2', 'deleteAccount.what3', 'deleteAccount.what4'] as const;

export function DeleteAccountScreen() {
  const t = useT();
  const nav = useNav();
  const { user, mode, deleteAccount } = useAuth();
  const { forget: forgetAge } = useAgeCheck();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<DeleteError | null>(null);
  // Admin accounts run the app (reviews, approvals) and aren't deleted from here. In the preview every account is an admin.
  const blocked = mode === 'online' && !!user?.admin;

  const run = async () => {
    setBusy(true);
    setProblem(null);
    const res = await deleteAccount();
    if (res.ok) {
      forgetAge();
      nav.reset('home');
      return;
    }
    setBusy(false);
    setProblem(res.error);
  };

  return (
    <Screen title={t('deleteAccount.title')} onBack={nav.pop}>
      <View style={{ gap: space.md }}>
        <Txt>{t('deleteAccount.intro')}</Txt>
        <Card style={{ gap: space.sm }}>
          {WHAT.map((k) => (
            <Txt key={k} variant="small">
              • {t(k)}
            </Txt>
          ))}
        </Card>
        <Txt variant="small" color={colors.warn}>
          {t('deleteAccount.subscription')}
        </Txt>
        {user?.apple ? (
          <Txt variant="small" color={colors.muted}>
            {t('deleteAccount.apple')}
          </Txt>
        ) : null}
        <Txt variant="small" color={colors.muted}>
          {t('deleteAccount.final')}
        </Txt>
        {blocked ? (
          <Txt variant="small" color={colors.muted}>
            {t('deleteAccount.admin')}
          </Txt>
        ) : (
          <Button
            label={busy ? t('deleteAccount.deleting') : t('deleteAccount.button')}
            variant="danger"
            disabled={busy}
            onPress={() => confirm(t('deleteAccount.confirm', { email: user?.email ?? '' }), () => void run(), t('deleteAccount.yes'), t('common.cancel'))}
          />
        )}
        {problem ? (
          <Txt variant="small" color={colors.danger}>
            {t(`deleteAccount.error.${problem}`)}
          </Txt>
        ) : null}
      </View>
    </Screen>
  );
}
