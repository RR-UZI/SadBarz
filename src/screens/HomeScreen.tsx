import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { ActiveWorkoutCard } from '../components/ActiveWorkoutCard';
import { Avatar } from '../components/Avatar';
import { CoachCard } from '../components/CoachCard';
import { HeroCard } from '../components/HeroCard';
import { LogoWordmark } from '../components/Logo';
import { useCodeRoutineUpdates } from '../components/PlanCode';
import { Badge, Button, Card, Row, Screen, Section, Txt } from '../components/ui';
import { LevelBadge } from '../components/LevelBadge';
import { LEVELS } from '../data/seed';
import { useT, type StringKey } from '../i18n';
import { planTiming } from '../lib/coach';
import { weekday } from '../lib/profile';
import { isoDay } from '../lib/records';
import { formatLabel } from '../lib/blocks';
import { fullProfile } from '../lib/questionnaire';
import { syncEnabled } from '../lib/sync';
import { startOfWeek } from '../lib/util';
import { useNav } from '../navigation';
import { useApp } from '../store/AppStore';
import { useAuth } from '../store/Auth';
import { useTheme } from '../store/Theme';
import { colors, fonts, space } from '../theme';
import type { Routine } from '../types';
import { UsersHomeCard } from './AdminUsersScreen';
import { ReviewHomeCard } from './CoachReviewScreen';
import { ExerciseReviewHomeCard } from './ExerciseReviewScreen';
import { MyPlanHomeCard, useMyPlan, usePlanRoutines } from './MyPlanScreen';
import { WorkoutCard } from './HistoryScreen';

export function HomeScreen() {
  useCodeRoutineUpdates();
  const t = useT();
  const { routines, workouts, avatar } = useApp();
  const { user, setPlanView } = useAuth();
  const proMissing = user?.plan === 'pro' && !!user.profile && !fullProfile(user.profile);
  const nav = useNav();

  const weekStart = startOfWeek(Date.now());
  const thisWeek = workouts.filter((w) => w.startedAt >= weekStart);
  const minutes = Math.round(thisWeek.reduce((s, w) => s + (w.finishedAt - w.startedAt), 0) / 60000);
  const last = workouts[0];
  // With a plan (from the coach or a plan code) its routines replace the examples, then the user's own.
  // Without one: this week's examples first (the athlete's level, then the others), then the user's own.
  const plan = usePlanRoutines();
  const own = routines.filter((r) => !r.example && !r.fromCode);
  const mine = user?.profile?.level;
  const levelOrder = (r: Routine) => (r.level === mine ? -1 : r.level ? LEVELS.indexOf(r.level) : LEVELS.length);
  const week = routines.filter((r) => r.example).sort((a, b) => levelOrder(a) - levelOrder(b));
  const quick = (
    plan.length
      ? [...plan, ...own.map((r) => ({ routine: r, name: r.name, coach: false }))]
      : [...week, ...routines.filter((r) => !r.example)].map((r) => ({ routine: r, name: r.name, coach: false }))
  ).slice(0, 5);

  const theme = useTheme();
  const today = weekday(new Date());
  const perDay = Array.from({ length: 7 }, (_, d) =>
    Math.round(thisWeek.filter((w) => weekday(new Date(w.startedAt)) === d).reduce((m, w) => m + (w.finishedAt - w.startedAt), 0) / 60000),
  );
  const myPlan = useMyPlan();
  const planToday = !!myPlan && planTiming(myPlan, isoDay(Date.now())).phase === 'active' && myPlan.days.some((d) => d.day === today);
  // A Pro athlete with no plan yet asks for one in the big card's spot, so they don't have to scroll for it.
  const coachReady = user?.plan === 'pro' && !!user.profile && !proMissing;
  const askOnTop = coachReady && myPlan === null;
  // Without today's plan routine (and nothing to ask for), the first suggestion gets the big card.
  const hero = planToday || askOnTop ? undefined : quick[0];
  const rest = hero ? quick.slice(1) : quick;
  const round = { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' } as const;

  return (
    <Screen>
      <Row style={{ justifyContent: 'space-between', marginTop: space.xs }}>
        <Pressable onPress={() => nav.reset('home')} accessibilityRole="button" accessibilityLabel={t('tab.home')}>
          <LogoWordmark height={48} />
        </Pressable>
        <Row gap={6}>
          {user?.admin ? (
            // Admin only: one tap flips the app between Free and Pro to try both.
            <Pressable
              onPress={() => setPlanView(user.plan === 'pro' ? 'free' : 'pro')}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={t('settings.planView')}
              style={{ paddingHorizontal: 9, height: 28, justifyContent: 'center', borderRadius: 8, backgroundColor: user.plan === 'pro' ? colors.accent : colors.surface2 }}
            >
              <Text style={{ color: user.plan === 'pro' ? colors.accentText : colors.text, fontFamily: fonts.display, fontSize: 13, letterSpacing: 1.6 }}>
                {user.plan === 'pro' ? 'PRO' : t('settings.planViewFree').toUpperCase()}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => theme.setMode(theme.name === 'day' ? 'night' : 'day')}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`${t('settings.theme')}: ${theme.name === 'day' ? t('settings.themeNight') : t('settings.themeDay')}`}
            style={round}
          >
            <Text style={{ color: colors.text, fontSize: 18 }}>{theme.name === 'day' ? '☾' : '☀'}</Text>
          </Pressable>
          <Pressable onPress={() => nav.push({ name: 'settings' })} hitSlop={6} accessibilityRole="button" accessibilityLabel={t('settings.title')} style={round}>
            <Text style={{ color: colors.text, fontSize: 18 }}>⚙</Text>
          </Pressable>
          <Pressable onPress={() => nav.push({ name: 'profile' })} hitSlop={6} accessibilityRole="button" accessibilityLabel={t('profile.title')}>
            <Avatar uri={avatar} name={user?.name} size={40} />
          </Pressable>
        </Row>
      </Row>

      <Row style={{ justifyContent: 'space-between', marginTop: space.lg }}>
        <Txt style={{ fontFamily: fonts.bold, fontSize: 15, letterSpacing: 1.6, textTransform: 'uppercase' }}>
          {user ? t('home.helloName', { name: user.name.split(' ')[0] }) : t('home.hello')}
        </Txt>
        <Txt color={colors.muted} style={{ fontFamily: fonts.bold, fontSize: 14, letterSpacing: 1.4, textTransform: 'uppercase' }}>
          {thisWeek.length} {t('home.workouts')} · {minutes} min
        </Txt>
      </Row>
      <View accessibilityLabel={t('home.thisWeek')} style={{ flexDirection: 'row', gap: 6, marginTop: space.md, marginBottom: space.lg }}>
        {perDay.map((m, d) => {
          const trained = m > 0;
          const isToday = d === today;
          return (
            <View
              key={d}
              style={{
                flex: 1,
                height: 46,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: trained ? colors.accent : isToday ? 'transparent' : colors.surface,
                borderWidth: isToday && !trained ? 2 : 0,
                borderColor: colors.text,
              }}
            >
              <Text style={{ fontFamily: fonts.display, fontSize: 15, color: trained ? colors.accentText : isToday ? colors.text : colors.muted }}>{t(`day.${d}` as StringKey)}</Text>
              {trained ? <Text style={{ fontFamily: fonts.bold, fontSize: 10, color: colors.accentText }}>{m}′</Text> : null}
            </View>
          );
        })}
      </View>

      {/* A workout left halfway comes first: it's what they were in the middle of. */}
      <ActiveWorkoutCard />

      {/* The coach's approved plan: today's routine first, it's what they came for. */}
      <MyPlanHomeCard />

      {askOnTop ? <CoachCard hero /> : null}

      {hero ? (
        <View style={{ marginBottom: space.lg }}>
          <HeroCard
            tag={hero.coach ? t('myPlan.title') : hero.routine.level ? t(`level.${hero.routine.level}` as StringKey) : t('home.quickStart')}
            routine={hero.routine}
            name={hero.name}
            meta={t('home.blocks', { n: hero.routine.blocks.length })}
            link={t('home.seeRoutines')}
            onLink={() => nav.setTab('routines')}
            startLabel={t('common.start')}
            onStart={() => nav.push({ name: 'workout', routineId: hero.routine.id, routine: hero.coach ? hero.routine : undefined })}
          />
        </View>
      ) : null}

      <Section title={t('home.lastWorkout')}>
        {last ? <WorkoutCard workout={last} /> : <Txt color={colors.muted}>{t('home.noWorkouts')}</Txt>}
      </Section>

      {rest.length ? <Section title={t('home.quickStart')}>
        <View style={{ gap: space.sm }}>
          {rest.map(({ routine: r, name, coach }) => (
            <Card key={r.id} onPress={() => nav.push(coach ? { name: 'myPlan' } : { name: 'routine', id: r.id })} style={{ paddingVertical: space.md }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt style={{ fontWeight: '700' }} numberOfLines={1}>
                    {name}
                  </Txt>
                  <Row gap={space.xs}>
                    <LevelBadge level={r.level} />
                    <Txt variant="small" color={colors.muted} numberOfLines={1} style={{ flex: 1 }}>
                      {r.blocks.map((b) => b.title || formatLabel(b, t('common.rounds'), t('common.sets'), t('common.cap'), t('block.format.circuit'))).join(' · ')}
                    </Txt>
                  </Row>
                </View>
                <Button label={t('common.start')} size="sm" onPress={() => nav.push({ name: 'workout', routineId: r.id, routine: coach ? r : undefined })} />
              </Row>
            </Card>
          ))}
        </View>
      </Section> : null}

      {/* Uzi's review list: real admins on a real account (the plans live on the server). */}
      {user?.admin && syncEnabled ? <ReviewHomeCard /> : null}
      {/* Admins give or take away Pro here (in the preview: the accounts on this device). */}
      {user?.admin ? <ExerciseReviewHomeCard /> : null}
      {user?.admin ? <UsersHomeCard /> : null}

      {askOnTop ? null : <Section title={t('home.coachTitle')} right={<Badge label="PRO" color={colors.accentInk} textColor={colors.accentText} />}>
        {coachReady ? (
          <CoachCard />
        ) : (
          <Card style={{ borderColor: colors.faint, borderStyle: 'dashed' }}>
            <Txt>{proMissing ? t('home.completePro') : user?.profile ? t('home.coachReady') : t('home.coachBody')}</Txt>
            {user?.plan !== 'pro' ? (
              <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
                {t('home.soon')}
              </Txt>
            ) : null}
            {proMissing ? (
              <Button label={t('home.completeProButton')} size="sm" style={{ marginTop: space.md }} onPress={() => nav.push({ name: 'editProfile' })} />
            ) : user?.profile ? (
              <Button label={t('home.viewProfile')} variant="ghost" size="sm" style={{ marginTop: space.md }} onPress={() => nav.push({ name: 'editProfile' })} />
            ) : null}
          </Card>
        )}
      </Section>}

      <Txt variant="tiny" color={colors.faint} style={{ textAlign: 'center', marginTop: space.xl }}>
        {t('home.prototype')}
      </Txt>
    </Screen>
  );
}
