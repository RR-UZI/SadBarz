// The age question, the screen for under 13, and the parent or guardian consent for 13 to 17
// (lib/ageCheck). They come after the language and before signing up, and for an account that signed in
// before the age was asked, before the app.
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { LegalLinks } from '../components/LegalLinks';
import { LogoMark } from '../components/Logo';
import { Button, Field, Row, Screen, Select, Txt } from '../components/ui';
import { useT } from '../i18n';
import { birthYears, type GuardianError } from '../lib/ageCheck';
import { confirm } from '../lib/confirm';
import { useAgeCheck } from '../store/AgeCheck';
import { useApp } from '../store/AppStore';
import { useAuth } from '../store/Auth';
import { colors, radius, space } from '../theme';

function Logo() {
  return (
    <View style={{ alignItems: 'center', paddingTop: space.xl * 2, paddingBottom: space.xl }}>
      <LogoMark size={96} />
    </View>
  );
}

// A box to tick, with its sentence beside it (the whole row toggles it).
function AcceptBox({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <Pressable onPress={onToggle} accessibilityRole="checkbox" accessibilityState={{ checked }} aria-checked={checked}>
      <Row gap={space.md} style={{ alignItems: 'flex-start' }}>
        <View
          style={{
            width: 26,
            height: 26,
            borderRadius: radius.sm,
            borderWidth: 2,
            borderColor: checked ? colors.accent : colors.border,
            backgroundColor: checked ? colors.accent : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
            marginTop: 2,
          }}
        >
          {checked ? <Txt style={{ color: colors.accentText, fontWeight: '900', fontSize: 16, lineHeight: 18 }}>✓</Txt> : null}
        </View>
        <Txt style={{ flex: 1, lineHeight: 22 }}>{label}</Txt>
      </Row>
    </Pressable>
  );
}

// Month and year with nothing picked, and every year listed (not only the allowed ones), so the question
// doesn't hint at the answer that gets in.
export function AgeScreen() {
  const t = useT();
  const { settings } = useApp();
  const { answer } = useAgeCheck();
  const [month, setMonth] = useState<string | undefined>();
  const [year, setYear] = useState<string | undefined>();
  const locale = settings.language === 'en' ? 'en-US' : 'es-MX';
  const months = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => {
        const name = new Date(2000, i, 1).toLocaleDateString(locale, { month: 'long' });
        return { value: String(i + 1), label: name.charAt(0).toUpperCase() + name.slice(1) };
      }),
    [locale],
  );
  const years = useMemo(() => birthYears().map((y) => ({ value: String(y), label: String(y) })), []);
  // Ticking the box accepts the terms and the privacy notice, including the express consent the Mexican law asks
  // for sensitive data (injuries, Google Health). The age answer keeps the time and the terms version as its record.
  const [accepted, setAccepted] = useState(false);
  const done = !!month && !!year && accepted;
  return (
    <Screen footer={<Button label={t('age.continue')} size="lg" disabled={!done} onPress={() => done && answer(Number(year), Number(month))} />}>
      <Logo />
      <View style={{ gap: 6, marginBottom: space.xl }}>
        <Txt variant="title">{t('age.title')}</Txt>
        <Txt color={colors.muted}>{t('age.help')}</Txt>
      </View>
      <View style={{ gap: space.md }}>
        <View style={{ gap: 6 }}>
          <Txt variant="small" color={colors.muted}>
            {t('age.month')}
          </Txt>
          <Select value={month} options={months} onChange={setMonth} placeholder={t('age.month')} />
        </View>
        <View style={{ gap: 6 }}>
          <Txt variant="small" color={colors.muted}>
            {t('age.year')}
          </Txt>
          <Select value={year} options={years} onChange={setYear} placeholder={t('age.year')} />
        </View>
        <View style={{ marginTop: space.md, gap: space.sm }}>
          <AcceptBox checked={accepted} label={t('age.accept')} onToggle={() => setAccepted((a) => !a)} />
          <LegalLinks align="left" />
        </View>
      </View>
    </Screen>
  );
}

// Under 13. No way back to the question. An account that signed in can be deleted from here.
export function AgeBlockedScreen() {
  const t = useT();
  const auth = useAuth();
  const { check, keepOnDevice } = useAgeCheck();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const remove = () =>
    confirm(
      t('age.deleteConfirm'),
      async () => {
        setBusy(true);
        setFailed(false);
        const res = await auth.deleteAccount();
        // Deleting forgets the phone's copy too; the phone stays closed.
        if (res.ok && check) await keepOnDevice({ ...check, guardian: undefined });
        setBusy(false);
        if (!res.ok) setFailed(true);
      },
      t('age.deleteAccount'),
      t('common.cancel'),
    );
  return (
    <Screen>
      <Logo />
      <View style={{ gap: space.md }}>
        <Txt variant="title">{t('age.blockedTitle')}</Txt>
        <Txt color={colors.muted}>{t('age.blockedText')}</Txt>
        {auth.user ? (
          <>
            <Txt color={colors.muted}>{t('age.blockedAccount')}</Txt>
            {failed ? (
              <Txt variant="small" color={colors.danger}>
                {t('age.deleteFailed')}
              </Txt>
            ) : null}
            <Button label={busy ? '…' : t('age.deleteAccount')} variant="danger" size="lg" disabled={busy} onPress={remove} />
            <Button label={t('age.logOut')} variant="secondary" size="lg" disabled={busy} onPress={() => void auth.signOut()} />
          </>
        ) : null}
      </View>
    </Screen>
  );
}

// 13 to 17: the parent or guardian writes their name and email and accepts for the athlete.
export function GuardianConsentScreen() {
  const t = useT();
  const { acceptForAthlete } = useAgeCheck();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<GuardianError | null>(null);
  const submit = () => {
    const res = acceptForAthlete({ name, email, accepted });
    if (!res.ok) setError(res.error);
  };
  return (
    <Screen footer={<Button label={t('age.guardianSubmit')} size="lg" onPress={submit} />}>
      <Logo />
      <View style={{ gap: 6, marginBottom: space.xl }}>
        <Txt variant="title">{t('age.guardianTitle')}</Txt>
        <Txt color={colors.muted}>{t('age.guardianHelp')}</Txt>
      </View>
      <View style={{ gap: space.md }}>
        <Field
          label={t('age.guardianName')}
          value={name}
          onChangeText={(v) => {
            setName(v);
            setError(null);
          }}
          inputProps={{ autoComplete: 'off', autoCapitalize: 'words', returnKeyType: 'next' }}
        />
        <Field
          label={t('age.guardianEmail')}
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            setError(null);
          }}
          inputProps={{ keyboardType: 'email-address', inputMode: 'email', autoCapitalize: 'none', autoCorrect: false, autoComplete: 'off' }}
        />
        <AcceptBox
          checked={accepted}
          label={t('age.guardianAccept')}
          onToggle={() => {
            setAccepted((a) => !a);
            setError(null);
          }}
        />
        <Txt variant="small" color={colors.faint}>
          {t('age.guardianRecord')}
        </Txt>
        <LegalLinks align="left" />
        {error ? (
          <View accessibilityRole="alert">
            <Txt variant="small" color={colors.danger}>
              {t(`age.error.${error}`)}
            </Txt>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}
