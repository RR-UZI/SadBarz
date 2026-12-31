// Welcome, log in, sign up and password reset. Shown until someone is signed in.
import * as AppleAuthentication from 'expo-apple-authentication';
import React, { useState } from 'react';
import { Image, Pressable, View } from 'react-native';

import { LegalLinks } from '../components/LegalLinks';
import { LogoMark, LogoWordmark } from '../components/Logo';
import { Button, Card, Field, Row, Screen, Txt } from '../components/ui';
import { useT, type StringKey } from '../i18n';
import { MIN_PASSWORD, useAuth, type AuthError } from '../store/Auth';
import { useTheme } from '../store/Theme';
import { colors, radius, space } from '../theme';

type Mode = 'welcome' | 'login' | 'signup' | 'forgot' | 'forgotSent' | 'checkEmail' | 'newPassword';

export function AuthScreen() {
  const auth = useAuth();
  const [mode, setMode] = useState<Mode>(auth.recovering ? 'newPassword' : 'welcome');
  const [email, setEmail] = useState('');
  const go = (m: Mode) => {
    auth.clearLinkError();
    setMode(m);
  };

  if (auth.recovering || mode === 'newPassword') return <NewPassword />;
  if (mode === 'login') return <Login email={email} setEmail={setEmail} go={go} />;
  if (mode === 'signup') return <SignUp email={email} setEmail={setEmail} go={go} />;
  if (mode === 'forgot') return <Forgot email={email} setEmail={setEmail} go={go} />;
  if (mode === 'forgotSent') return <Message titleKey="auth.forgotTitle" textKey="auth.linkSent" email={email} go={go} />;
  if (mode === 'checkEmail') return <Message titleKey="auth.checkEmailTitle" textKey="auth.checkEmail" email={email} go={go} />;
  return <Welcome go={go} />;
}

type Go = (m: Mode) => void;
type EmailProps = { email: string; setEmail: (e: string) => void; go: Go };

function Welcome({ go }: { go: Go }) {
  const t = useT();
  const { linkError } = useAuth();
  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <SocialButtons />
          <Button label={t('auth.createAccount')} size="lg" onPress={() => go('signup')} />
          <Button label={t('auth.haveAccount')} variant="secondary" size="lg" onPress={() => go('login')} />
        </View>
      }
    >
      <View style={{ alignItems: 'center', paddingTop: space.xl * 2, gap: space.lg }}>
        <LogoMark size={120} />
        <LogoWordmark height={99} />
        <Txt color={colors.muted} style={{ textAlign: 'center', fontSize: 17, lineHeight: 24, maxWidth: 320 }}>
          {t('auth.tagline')}
        </Txt>
        <ErrorText error={linkError} />
      </View>
      <PreviewNote />
    </Screen>
  );
}

function Login({ email, setEmail, go }: EmailProps) {
  const t = useT();
  const { signIn } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setError(null);
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await signIn(email, password);
    setBusy(false);
    if (!res.ok) setError(res.error);
  };

  return (
    <Screen title=" " onBack={() => go('welcome')}>
      <Header title={t('auth.loginTitle')} />
      <View style={{ gap: space.md }}>
        <SocialButtons withDivider />
        <EmailField value={email} onChange={edit(setEmail)} />
        <PasswordField value={password} onChange={edit(setPassword)} label={t('auth.password')} onSubmit={submit} autoComplete="current-password" />
        <Pressable onPress={() => go('forgot')} hitSlop={8} style={{ alignSelf: 'flex-end' }} accessibilityRole="link">
          <Txt variant="small" color={colors.accentInk}>
            {t('auth.forgot')}
          </Txt>
        </Pressable>
        <ErrorText error={error} />
        <Button label={busy ? '…' : t('auth.login')} size="lg" onPress={submit} disabled={busy} />
        <SwitchLink textKey="auth.noAccount" linkKey="auth.signupLink" onPress={() => go('signup')} />
      </View>
      <PreviewNote />
    </Screen>
  );
}

function SignUp({ email, setEmail, go }: EmailProps) {
  const t = useT();
  const { signUp } = useAuth();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setError(null);
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await signUp(name, email, password);
    setBusy(false);
    if (!res.ok) setError(res.error);
    else if (res.value) go('checkEmail');
  };

  return (
    <Screen title=" " onBack={() => go('welcome')}>
      <Header title={t('auth.signupTitle')} sub={t('auth.signupSub')} />
      <View style={{ gap: space.md }}>
        <SocialButtons withDivider />
        <Field
          label={t('auth.name')}
          value={name}
          onChangeText={edit(setName)}
          placeholder={t('auth.namePlaceholder')}
          inputProps={{ autoComplete: 'name', textContentType: 'name', autoCapitalize: 'words', returnKeyType: 'next' }}
        />
        <EmailField value={email} onChange={edit(setEmail)} />
        <PasswordField
          value={password}
          onChange={edit(setPassword)}
          label={t('auth.password')}
          hint={t('auth.passwordHint', { n: MIN_PASSWORD })}
          onSubmit={submit}
          autoComplete="new-password"
        />
        <ErrorText error={error} />
        <Button label={busy ? '…' : t('auth.createAccount')} size="lg" onPress={submit} disabled={busy} />
        <Txt variant="tiny" color={colors.faint} style={{ textAlign: 'center' }}>
          {t('auth.terms')}
        </Txt>
        <LegalLinks />
        <SwitchLink textKey="auth.haveAccountQ" linkKey="auth.alreadyLink" onPress={() => go('login')} />
      </View>
      <PreviewNote />
    </Screen>
  );
}

function Forgot({ email, setEmail, go }: EmailProps) {
  const t = useT();
  const { resetPassword } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setError(null);
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await resetPassword(email);
    setBusy(false);
    if (!res.ok) setError(res.error);
    else go('forgotSent');
  };

  return (
    <Screen title=" " onBack={() => go('login')}>
      <Header title={t('auth.forgotTitle')} sub={t('auth.forgotSub')} />
      <View style={{ gap: space.md }}>
        <EmailField value={email} onChange={edit(setEmail)} onSubmit={submit} />
        <ErrorText error={error} />
        <Button label={busy ? '…' : t('auth.sendLink')} size="lg" onPress={submit} disabled={busy} />
      </View>
    </Screen>
  );
}

function NewPassword() {
  const t = useT();
  const { setNewPassword } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setError(null);
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await setNewPassword(password);
    setBusy(false);
    if (!res.ok) setError(res.error);
  };

  return (
    <Screen title=" ">
      <Header title={t('auth.newPasswordTitle')} />
      <View style={{ gap: space.md }}>
        <PasswordField
          value={password}
          onChange={edit(setPassword)}
          label={t('auth.newPassword')}
          hint={t('auth.passwordHint', { n: MIN_PASSWORD })}
          onSubmit={submit}
          autoComplete="new-password"
        />
        <ErrorText error={error} />
        <Button label={busy ? '…' : t('auth.savePassword')} size="lg" onPress={submit} disabled={busy} />
      </View>
    </Screen>
  );
}

function Message({ titleKey, textKey, email, go }: { titleKey: StringKey; textKey: StringKey; email: string; go: Go }) {
  const t = useT();
  const { mode } = useAuth();
  return (
    <Screen title=" " onBack={() => go('login')}>
      <View style={{ alignItems: 'center', gap: space.lg, paddingTop: space.xl }}>
        <LogoMark size={80} />
        <Txt variant="title" style={{ textAlign: 'center' }}>
          {t(titleKey)}
        </Txt>
        <Txt color={colors.muted} style={{ textAlign: 'center', lineHeight: 22 }}>
          {t(textKey, { email: email.trim().toLowerCase() })}
        </Txt>
        {mode === 'preview' ? (
          <Txt variant="small" color={colors.warn} style={{ textAlign: 'center' }}>
            {t('auth.previewNoEmail')}
          </Txt>
        ) : null}
        <Button label={t('auth.backToLogin')} size="lg" onPress={() => go('login')} style={{ alignSelf: 'stretch' }} />
      </View>
    </Screen>
  );
}

// ---------- pieces ----------

function Header({ title, sub }: { title: string; sub?: string }) {
  return (
    <View style={{ gap: 6, marginBottom: space.xl, marginTop: space.sm }}>
      <Txt variant="title">{title}</Txt>
      {sub ? <Txt color={colors.muted}>{sub}</Txt> : null}
    </View>
  );
}

function EmailField({ value, onChange, onSubmit }: { value: string; onChange: (v: string) => void; onSubmit?: () => void }) {
  const t = useT();
  return (
    <Field
      label={t('auth.email')}
      value={value}
      onChangeText={onChange}
      placeholder="tu@correo.com"
      inputProps={{
        keyboardType: 'email-address',
        autoCapitalize: 'none',
        autoCorrect: false,
        autoComplete: 'email',
        textContentType: 'emailAddress',
        inputMode: 'email',
        returnKeyType: onSubmit ? 'send' : 'next',
        onSubmitEditing: onSubmit,
      }}
    />
  );
}

function PasswordField({
  value,
  onChange,
  label,
  hint,
  onSubmit,
  autoComplete,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  hint?: string;
  onSubmit: () => void;
  autoComplete: 'current-password' | 'new-password';
}) {
  const t = useT();
  const [visible, setVisible] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      <Field
        label={label}
        value={value}
        onChangeText={onChange}
        inputProps={{
          secureTextEntry: !visible,
          autoCapitalize: 'none',
          autoCorrect: false,
          autoComplete,
          textContentType: autoComplete === 'new-password' ? 'newPassword' : 'password',
          returnKeyType: 'go',
          onSubmitEditing: onSubmit,
        }}
        right={
          <Pressable onPress={() => setVisible((v) => !v)} hitSlop={8} style={{ paddingHorizontal: 8, paddingVertical: 6 }} accessibilityRole="button">
            <Txt variant="small" color={colors.muted} style={{ fontWeight: '700' }}>
              {visible ? t('auth.hide') : t('auth.show')}
            </Txt>
          </Pressable>
        }
      />
      {hint ? (
        <Txt variant="tiny" color={colors.faint}>
          {hint}
        </Txt>
      ) : null}
    </View>
  );
}

function ErrorText({ error }: { error: AuthError | null }) {
  const t = useT();
  if (!error) return null;
  return (
    <View accessibilityRole="alert">
      <Txt variant="small" color={colors.danger}>
        {t(`auth.error.${error}`, { n: MIN_PASSWORD })}
      </Txt>
    </View>
  );
}

function SwitchLink({ textKey, linkKey, onPress }: { textKey: StringKey; linkKey: StringKey; onPress: () => void }) {
  const t = useT();
  return (
    <Row style={{ justifyContent: 'center', marginTop: space.sm }} gap={6}>
      <Txt variant="small" color={colors.muted}>
        {t(textKey)}
      </Txt>
      <Pressable onPress={onPress} hitSlop={8} accessibilityRole="link">
        <Txt variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
          {t(linkKey)}
        </Txt>
      </Pressable>
    </Row>
  );
}

// Apple first, then Google: each shows only where it works (Apple on an iPhone, Google on the web for now).
function SocialButtons({ withDivider }: { withDivider?: boolean }) {
  const t = useT();
  const { canUseGoogle, canUseApple } = useAuth();
  if (!canUseGoogle && !canUseApple) return null;
  return (
    <View style={{ gap: space.md }}>
      {canUseApple ? <AppleButton /> : null}
      {canUseGoogle ? <GoogleButton /> : null}
      {withDivider ? (
        <Row style={{ alignItems: 'center' }} gap={space.md}>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
          <Txt variant="small" color={colors.faint}>
            {t('auth.or')}
          </Txt>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        </Row>
      ) : null}
    </View>
  );
}

// Apple's own button (Apple asks that it isn't redrawn), white at night and black by day, the size of the others.
function AppleButton() {
  const { signInWithApple } = useAuth();
  const { name } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);

  const press = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await signInWithApple();
    setBusy(false);
    // Closing Apple's sheet isn't an error.
    if (!res.ok && res.error !== 'canceled') setError(res.error);
  };

  return (
    <View style={{ gap: space.md, opacity: busy ? 0.6 : 1 }} pointerEvents={busy ? 'none' : 'auto'}>
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={name === 'night' ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
        cornerRadius={radius.md}
        style={{ width: '100%', height: 58 }}
        onPress={press}
      />
      <ErrorText error={error} />
    </View>
  );
}

function GoogleButton() {
  const t = useT();
  const { signInWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);

  const press = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await signInWithGoogle();
    // On success the page leaves for Google, so only failures get here.
    if (!res.ok) {
      setBusy(false);
      setError(res.error);
    }
  };

  return (
    <View style={{ gap: space.md }}>
      <Pressable
        onPress={press}
        disabled={busy}
        accessibilityRole="button"
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          backgroundColor: '#FFFFFF',
          borderRadius: radius.md,
          paddingVertical: 18,
          opacity: busy ? 0.6 : pressed ? 0.85 : 1,
        })}
      >
        <Image source={require('../../assets/google-g.png')} style={{ width: 20, height: 20 }} />
        <Txt style={{ color: '#1F1F1F', fontWeight: '700', fontSize: 18 }}>{busy ? '…' : t('auth.google')}</Txt>
      </Pressable>
      <ErrorText error={error} />
    </View>
  );
}

function PreviewNote() {
  const t = useT();
  const { mode } = useAuth();
  if (mode !== 'preview') return null;
  return (
    <Card style={{ marginTop: space.xl, borderStyle: 'dashed', borderColor: colors.warn }}>
      <Txt variant="small" color={colors.warn}>
        {t('auth.preview')}
      </Txt>
    </Card>
  );
}
