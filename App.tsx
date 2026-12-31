import { BarlowCondensed_600SemiBold } from '@expo-google-fonts/barlow-condensed/600SemiBold';
import { BarlowCondensed_700Bold } from '@expo-google-fonts/barlow-condensed/700Bold';
import { BarlowCondensed_800ExtraBold } from '@expo-google-fonts/barlow-condensed/800ExtraBold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useMemo } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaInsetsContext, SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmHost } from './src/components/ConfirmHost';
import { LogoMark } from './src/components/Logo';
import { OfflineBar, useOfflineBar } from './src/components/OfflineBar';
import { ProHost } from './src/components/ProHost';
import { useT } from './src/i18n';
import { NavProvider, useNav, type Route, type TabName } from './src/navigation';
import { AgeBlockedScreen, AgeScreen, GuardianConsentScreen } from './src/screens/AgeScreen';
import { AdminUsersScreen } from './src/screens/AdminUsersScreen';
import { AuthScreen } from './src/screens/AuthScreen';
import { HealthScreen } from './src/screens/HealthScreen';
import { HistoryScreen, WorkoutDetailScreen } from './src/screens/HistoryScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LanguageScreen } from './src/screens/LanguageScreen';
import { ProfileScreen, RecordEditorScreen, RecordScreen } from './src/screens/ProfileScreen';
import { ExerciseReviewScreen } from './src/screens/ExerciseReviewScreen';
import { EditProfileScreen, OnboardingScreen } from './src/screens/OnboardingScreen';
import { RoutineDetailScreen } from './src/screens/RoutineDetailScreen';
import { RoutineEditorScreen } from './src/screens/RoutineEditorScreen';
import { RoutinesScreen } from './src/screens/RoutinesScreen';
import { CoachPlanScreen, CoachReviewScreen } from './src/screens/CoachReviewScreen';
import { CoachNotesScreen, CoachScreen } from './src/screens/CoachScreen';
import { DeleteAccountScreen } from './src/screens/DeleteAccountScreen';
import { MyPlanScreen } from './src/screens/MyPlanScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { QuickTimerScreen, StopwatchScreen, TimersScreen } from './src/screens/TimersScreen';
import { WorkoutScreen } from './src/screens/WorkoutScreen';
import { AppProvider, useApp } from './src/store/AppStore';
import { AgeCheckProvider, useAgeCheck } from './src/store/AgeCheck';
import { AuthProvider, useAuth } from './src/store/Auth';
import { ThemeProvider, useTheme } from './src/store/Theme';
import { googleReturn } from './src/lib/health';
import { applyTheme, colors } from './src/theme';

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <AgeCheckProvider>
            <AppProvider>
              <NavForUser>
                <Themed>
                  <Root />
                  <ConfirmHost />
                  <ProHost />
                </Themed>
              </NavForUser>
            </AppProvider>
          </AgeCheckProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

// Waits for the fonts and the saved look, then draws everything again whenever the look changes
// (the screens read the shared colors while drawing). Open screens and a running workout keep their place:
// the navigation and the app's data live above this.
function Themed({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  const { stack } = useNav();
  const [fontsLoaded, fontError] = useFonts({ BarlowCondensed_600SemiBold, BarlowCondensed_700Bold, BarlowCondensed_800ExtraBold });
  // A workout isn't drawn again mid-set (Auto turning to night at sunset): the new look waits until it closes.
  const inWorkout = stack.some((r) => r.name === 'workout');
  const shown = React.useRef(theme.name);
  if (!inWorkout) shown.current = theme.name;
  applyTheme(shown.current);
  if (!theme.loaded || (!fontsLoaded && !fontError)) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return (
    <React.Fragment key={shown.current}>
      <StatusBar style={shown.current === 'day' ? 'dark' : 'light'} />
      {children}
    </React.Fragment>
  );
}

// Each account starts on Home with no screens open. Signing in again used to bring back the screens left
// open, so a workout open at sign out reopened from its first block (and its saved progress was overwritten);
// now Home shows the unfinished workout to continue.
function NavForUser({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return <NavProvider key={user?.id ?? ''}>{children}</NavProvider>;
}

// The session ended by itself (see sessionLost in store/Auth.tsx): everything keeps working on this device.
function SessionLostBanner({ top }: { top: number }) {
  const t = useT();
  const { signInAgain } = useAuth();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: colors.surface2,
        borderBottomWidth: 1,
        borderBottomColor: colors.warn,
        paddingTop: top + 8,
        paddingBottom: 8,
        paddingHorizontal: 16,
      }}
    >
      <Text style={{ flex: 1, color: colors.text, fontSize: 13 }}>{t('auth.sessionLost')}</Text>
      <Pressable onPress={signInAgain} accessibilityRole="button" hitSlop={8}>
        <Text style={{ color: colors.accentInk, fontWeight: '800', fontSize: 14 }}>{t('auth.signInAgain')}</Text>
      </Pressable>
    </View>
  );
}

// The bars at the top (no internet, session ended) take the phone's top safe area, so the screen under
// them starts right below instead of leaving that gap twice.
function TopBars({ sessionLost, children }: { sessionLost: boolean; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const phase = useOfflineBar();
  const offline = phase !== 'hidden';
  const below = useMemo(() => ({ ...insets, top: offline || sessionLost ? 0 : insets.top }), [insets, offline, sessionLost]);
  // The same tree with or without bars, so a bar coming or going never restarts the screen (a running workout).
  return (
    <>
      <OfflineBar phase={phase} top={insets.top} />
      {sessionLost ? <SessionLostBanner top={offline ? 0 : insets.top} /> : null}
      <SafeAreaInsetsContext.Provider value={below}>{children}</SafeAreaInsetsContext.Provider>
    </>
  );
}

function Root() {
  const { ready, languageFirst } = useApp();
  const auth = useAuth();
  const age = useAgeCheck();
  const { stack, tab, setTab } = useNav();
  const signedIn = !!auth.user?.profile;
  // Back from Google Health: the Health tab finishes connecting.
  useEffect(() => {
    if (signedIn && googleReturn()) setTab('health');
  }, [signedIn, setTab]);

  if (!ready || !auth.ready || !age.ready) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 24 }}>
        <LogoMark size={96} />
        <ActivityIndicator color={colors.accentInk} />
      </View>
    );
  }

  // First launch on this phone: the language comes before signing up and the questions.
  if (!auth.user && !auth.recovering && languageFirst) return <LanguageScreen first={languageFirst} />;
  // Then the age, for everyone: under 13 stops here, 13 to 17 need a parent or guardian to accept.
  if (age.step === 'ask') return <AgeScreen />;
  if (age.step === 'blocked') return <AgeBlockedScreen />;
  if (age.step === 'guardian') return <GuardianConsentScreen />;
  if (!auth.user || auth.recovering) return <AuthScreen />;
  if (!auth.user.profile) return <OnboardingScreen />;

  const top = stack[stack.length - 1];
  // Not over a workout: signing in from there would leave it (it waits on Home either way).
  const sessionLost = auth.sessionLost && top?.name !== 'workout';
  if (top)
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <TopBars sessionLost={sessionLost}>{renderRoute(top)}</TopBars>
      </View>
    );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <TopBars sessionLost={sessionLost}>
        <View style={{ flex: 1 }}>
          {tab === 'home' && <HomeScreen />}
          {tab === 'routines' && <RoutinesScreen />}
          {tab === 'coach' && <CoachScreen />}
          {tab === 'health' && <HealthScreen />}
          {tab === 'timers' && <TimersScreen />}
          {tab === 'history' && <HistoryScreen />}
        </View>
        <TabBar />
      </TopBars>
    </View>
  );
}

function renderRoute(r: Route) {
  switch (r.name) {
    case 'routine':
      return <RoutineDetailScreen id={r.id} />;
    case 'editRoutine':
      return <RoutineEditorScreen id={r.id} draft={r.draft} onSave={r.onSave} />;
    case 'workout':
      return <WorkoutScreen routineId={r.routineId} routine={r.routine} resume={r.resume} />;
    case 'quickTimer':
      return <QuickTimerScreen block={r.block} title={r.title} />;
    case 'stopwatch':
      return <StopwatchScreen />;
    case 'workoutDetail':
      return <WorkoutDetailScreen id={r.id} />;
    case 'settings':
      return <SettingsScreen />;
    case 'editProfile':
      return <EditProfileScreen />;
    case 'deleteAccount':
      return <DeleteAccountScreen />;
    case 'profile':
      return <ProfileScreen />;
    case 'record':
      return <RecordScreen id={r.id} />;
    case 'editRecord':
      return <RecordEditorScreen id={r.id} draft={r.draft} />;
    case 'coachReview':
      return <CoachReviewScreen />;
    case 'coachPlan':
      return <CoachPlanScreen id={r.id} />;
    case 'myPlan':
      return <MyPlanScreen />;
    case 'coachNotes':
      return <CoachNotesScreen />;
    case 'adminUsers':
      return <AdminUsersScreen />;
    case 'exerciseReview':
      return <ExerciseReviewScreen />;
  }
}

const PILL_TABS: TabName[] = ['home', 'routines', 'coach', 'health', 'history'];

// Design M: five tabs in a floating pill (the open one is a solid pill) and Timers as its own lime button.
function TabBar() {
  const t = useT();
  const { tab, setTab } = useNav();
  const insets = useSafeAreaInsets();
  const timersOn = tab === 'timers';
  const shadow = { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 12), backgroundColor: colors.bg }}>
      <View
        accessibilityRole="tablist"
        style={{ flex: 1, height: 62, borderRadius: 31, backgroundColor: colors.navBg, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, ...shadow }}
      >
        {PILL_TABS.map((name) => {
          const active = name === tab;
          const c = active ? colors.bg : colors.muted;
          return (
            <Pressable
              key={name}
              onPress={() => setTab(name)}
              accessibilityRole="tab"
              accessibilityLabel={t(`tab.${name}`)}
              aria-selected={active}
              style={{ flex: 1, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? colors.text : 'transparent' }}
            >
              {name === 'home' ? <HomeIcon color={c} /> : name === 'routines' ? <ListIcon color={c} /> : name === 'coach' ? <ChatIcon color={c} /> : name === 'health' ? <PulseIcon color={c} /> : <BarsIcon color={c} />}
            </Pressable>
          );
        })}
      </View>
      <Pressable
        onPress={() => setTab('timers')}
        accessibilityRole="tab"
        accessibilityLabel={t('tab.timers')}
        aria-selected={timersOn}
        style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', borderWidth: timersOn ? 3 : 0, borderColor: colors.text, ...shadow }}
      >
        <TimerIcon color={colors.accentText} />
      </Pressable>
    </View>
  );
}

// Drawn house for Inicio.
function HomeIcon({ color }: { color: string }) {
  return (
    <View style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'flex-end' }}>
      <View style={{ position: 'absolute', top: 3, width: 13, height: 13, borderLeftWidth: 2, borderTopWidth: 2, borderColor: color, transform: [{ rotate: '45deg' }] }} />
      <View style={{ width: 16, height: 11, borderWidth: 2, borderTopWidth: 0, borderColor: color, marginBottom: 2, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 }} />
    </View>
  );
}

// Three lines for Rutinas.
function ListIcon({ color }: { color: string }) {
  return (
    <View style={{ width: 24, height: 24, justifyContent: 'center', gap: 4, paddingLeft: 3 }}>
      {[18, 18, 11].map((w, i) => (
        <View key={i} style={{ width: w, height: 2, borderRadius: 1, backgroundColor: color }} />
      ))}
    </View>
  );
}

// Three bars for Historial.
function BarsIcon({ color }: { color: string }) {
  return (
    <View style={{ width: 24, height: 24, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 4, paddingBottom: 3 }}>
      {[8, 16, 11].map((h, i) => (
        <View key={i} style={{ width: 2.5, height: h, borderRadius: 1, backgroundColor: color }} />
      ))}
    </View>
  );
}

// Drawn heartbeat line for the Health tab.
function PulseIcon({ color }: { color: string }) {
  const seg = (left: number, top: number, width: number, deg: number) => (
    <View style={{ position: 'absolute', left, top, width, height: 2, borderRadius: 1, backgroundColor: color, transform: [{ rotate: `${deg}deg` }] }} />
  );
  return (
    <View style={{ width: 24, height: 24 }}>
      {seg(0, 13, 7, 0)}
      {seg(4, 8, 8, -65)}
      {seg(7, 12, 11, 72)}
      {seg(11, 10, 9, -62)}
      {seg(17, 13, 7, 0)}
    </View>
  );
}

// Drawn speech bubble for the Coach tab (emoji bubbles don't take the tab's color).
function ChatIcon({ color }: { color: string }) {
  return (
    <View style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 21, height: 15, borderRadius: 6, borderWidth: 2, borderColor: color, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ width: 3, height: 3, borderRadius: 2, backgroundColor: color }} />
        ))}
      </View>
      <View style={{ position: 'absolute', bottom: 2, left: 5, width: 0, height: 0, borderLeftWidth: 0, borderRightWidth: 6, borderTopWidth: 5, borderRightColor: 'transparent', borderTopColor: color }} />
    </View>
  );
}

// Drawn stopwatch, because the timer glyph is missing from some fonts.
function TimerIcon({ color }: { color: string }) {
  return (
    <View style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'flex-end' }}>
      <View style={{ position: 'absolute', top: 0, width: 6, height: 3, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ width: 19, height: 19, borderRadius: 10, borderWidth: 2, borderColor: color, alignItems: 'center' }}>
        <View style={{ width: 2, height: 7, backgroundColor: color, marginTop: 2, borderRadius: 1 }} />
      </View>
    </View>
  );
}
