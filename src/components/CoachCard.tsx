// Home card for a Pro athlete with a complete profile: pick a plan length and ask
// the coach for a plan, then "Tu coach está revisando tu plan" until Uzi approves it.
// Asking for a new plan after one asks a few questions first (goal, how the last plan felt,
// deload, injuries or sickness), so every plan fits where the athlete is now.
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { useT } from '../i18n';
import { askForPlan, checkPlans, coachStatus, isWaiting, myPlan, planError, PLAN_WEEKS, type AskError, type CoachPlanStatus, type PlanCheckIn, type PlanWeeks } from '../lib/coach';
import { useApp } from '../store/AppStore';
import { useAuth } from '../store/Auth';
import { colors, fonts, radius, space } from '../theme';
import { useNav } from '../navigation';
import { detailsDone } from '../lib/questionnaire';
import { GoalDetailsStep } from '../screens/GoalDetailsStep';
import type { Goal, GoalDetails, Profile } from '../types';
import { Badge, Button, Card, Chip, Field, Row, Segmented, Txt } from './ui';

const GOALS: Goal[] = ['compete', 'strength', 'endurance', 'skills', 'statics', 'fitness'];

const POLL_MS = 30_000;
const ERRORS: Record<AskError, 'coach.limit' | 'coach.needProfile' | 'coach.needPro' | 'coach.failed'> = {
  limit: 'coach.limit',
  profile: 'coach.needProfile',
  pro: 'coach.needPro',
  failed: 'coach.failed',
};

/** `hero`: the big card at the top of Inicio (design M) for a Pro athlete with no plan yet. */
export function CoachCard({ hero }: { hero?: boolean } = {}) {
  const t = useT();
  const nav = useNav();
  const { exercises, settings } = useApp();
  const [status, setStatus] = useState<CoachPlanStatus | null | undefined>(undefined); // undefined = loading
  const [weeks, setWeeks] = useState<PlanWeeks>(1);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<AskError | null>(null);
  // Admins also see the server's own words, to find what went wrong.
  const { user } = useAuth();
  const [detail, setDetail] = useState<string | null>(null);
  // The questions before a new plan: open once they tap "Get a new plan".
  const [checking, setChecking] = useState(false);
  const { saveProfile } = useAuth();

  const refresh = useCallback(() => {
    coachStatus()
      .then(setStatus)
      .catch(() => setStatus((s) => s ?? null));
  }, []);
  useEffect(refresh, [refresh]);
  // Had a plan before: then every new ask gets the questions, even when the latest ask failed.
  const [hadPlan, setHadPlan] = useState(false);
  useEffect(() => {
    if (user?.id) myPlan(user.id).then((p) => setHadPlan(!!p)).catch(() => {});
  }, [user?.id]);
  const withQuestions = !!user?.profile && (status?.status === 'approved' || hadPlan);
  useEffect(() => {
    if (user?.admin && status?.status === 'failed' && !error) planError(status.id).then((e) => e && setDetail(e));
  }, [user?.admin, status?.status, status?.id, error]);
  // While the coach writes or Uzi reviews, check back now and then (a plan still being written may be done in the queue).
  useEffect(() => {
    if (!isWaiting(status?.status)) return;
    const writing = status?.status === 'writing';
    const check = () => (writing ? checkPlans().finally(refresh) : refresh());
    if (writing) check(); // a plan cut off before shows as failed right away, so they can ask again
    const timer = setInterval(check, POLL_MS);
    return () => clearInterval(timer);
  }, [status?.status, refresh]);

  const ask = async (checkIn?: PlanCheckIn, details?: GoalDetails) => {
    setAsking(true);
    setError(null);
    setDetail(null);
    // A new goal goes in their profile too, so the coach and the next plans know it.
    const profile = user?.profile;
    if (checkIn?.goalChanged && profile && profile.goal !== checkIn.goal) {
      const saved = await saveProfile({ ...profile, goal: checkIn.goal, details: details ?? profile.details, updatedAt: new Date().toISOString() });
      if (!saved.ok) {
        setAsking(false);
        setError('failed');
        setDetail(saved.error);
        return;
      }
    }
    const res = await askForPlan(weeks, exercises, settings.language, checkIn);
    setAsking(false);
    if (!res.ok) {
      setError(res.error);
      setDetail(res.detail);
    } else setChecking(false);
    refresh();
  };

  const weeksLabel = (w: PlanWeeks) => t(`coach.weeks${w}`);
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(settings.language === 'en' ? 'en-US' : 'es-MX', { day: 'numeric', month: 'long' });

  if (status === undefined) {
    return (
      <Card style={hero ? { marginBottom: space.lg } : undefined}>
        <ActivityIndicator color={colors.accentInk} />
      </Card>
    );
  }

  if (status && isWaiting(status.status)) {
    if (hero) {
      return (
        <HeroShell tag={t('coach.hero.waitTag')} title={t('coach.hero.waitTitle')} body={t('coach.reviewingBody', { weeks: weeksLabel(status.weeks), date: date(status.createdAt) })} done={2}>
          <Button label={t('coach.hero.talk')} variant="secondary" size="lg" style={{ marginTop: space.md }} onPress={() => nav.setTab('coach')} />
        </HeroShell>
      );
    }
    return (
      <Card>
        <Txt variant="h2">{t('coach.reviewing')}</Txt>
        <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
          {t('coach.reviewingBody', { weeks: weeksLabel(status.weeks), date: date(status.createdAt) })}
        </Txt>
      </Card>
    );
  }

  const failed = error || status?.status === 'failed';
  const errorLines = (
    <>
      {failed ? (
        <Txt variant="small" color={colors.danger} style={{ marginTop: space.sm }}>
          {t(ERRORS[error ?? 'failed'])}
        </Txt>
      ) : null}
      {user?.admin && detail && failed ? (
        <Txt variant="tiny" color={colors.muted} style={{ marginTop: space.xs }}>
          {detail}
        </Txt>
      ) : null}
    </>
  );
  const askButton = (size?: 'lg') =>
    checking && user?.profile ? (
      <PlanQuestions profile={user.profile} asking={asking} onSend={ask} onCancel={() => setChecking(false)} />
    ) : (
      <Button
        label={asking ? t('coach.asking') : withQuestions ? t('coach.newPlan') : size ? `${t('coach.ask')}  →` : t('coach.ask')}
        disabled={asking}
        size={size}
        style={{ marginTop: space.md }}
        onPress={() => (withQuestions ? setChecking(true) : ask())}
      />
    );

  if (hero) {
    return (
      <HeroShell tag={t('coach.hero.tag')} title={t('coach.hero.title')} body={t('coach.hero.body')} done={0}>
        <View style={{ marginTop: space.sm }}>
          <Txt variant="label" color={colors.muted} style={{ marginBottom: space.xs }}>
            {t('coach.hero.length')}
          </Txt>
          <Segmented value={weeks} onChange={setWeeks} options={PLAN_WEEKS.map((w) => ({ value: w, label: weeksLabel(w) }))} />
        </View>
        {errorLines}
        {askButton('lg')}
      </HeroShell>
    );
  }

  return (
    <Card>
      {status?.status === 'approved' ? (
        <View style={{ marginBottom: space.md }}>
          <Txt variant="h2">{t('coach.ready')}</Txt>
          <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
            {t('coach.readyBody', { weeks: weeksLabel(status.weeks) })}
          </Txt>
        </View>
      ) : (
        <Txt style={{ marginBottom: space.md }}>{t('coach.askBody')}</Txt>
      )}
      <Txt variant="small" color={colors.muted} style={{ marginBottom: space.xs }}>
        {t('coach.lengthTitle')}
      </Txt>
      <Segmented value={weeks} onChange={setWeeks} options={PLAN_WEEKS.map((w) => ({ value: w, label: weeksLabel(w) }))} />
      {error || status?.status === 'failed' ? (
        <Txt variant="small" color={colors.danger} style={{ marginTop: space.sm }}>
          {t(ERRORS[error ?? 'failed'])}
        </Txt>
      ) : null}
      {user?.admin && detail && (error || status?.status === 'failed') ? (
        <Txt variant="tiny" color={colors.muted} style={{ marginTop: space.xs }}>
          {detail}
        </Txt>
      ) : null}
      {checking && user?.profile ? (
        <PlanQuestions profile={user.profile} asking={asking} onSend={ask} onCancel={() => setChecking(false)} />
      ) : (
        <Button
          label={asking ? t('coach.asking') : withQuestions ? t('coach.newPlan') : t('coach.ask')}
          disabled={asking}
          style={{ marginTop: space.md }}
          onPress={() => (withQuestions ? setChecking(true) : ask())}
        />
      )}
    </Card>
  );
}

// The hero card's frame: a chip, a big title, a line, and the three steps of getting a plan (the first `done` ticked).
function HeroShell({ tag, title, body, done, children }: { tag: string; title: string; body: string; done: number; children: React.ReactNode }) {
  const t = useT();
  const steps = [t('coach.hero.step1'), t('coach.hero.step2'), t('coach.hero.step3')];
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.xl, padding: 18, paddingBottom: 16, marginBottom: space.lg }}>
      <Row>
        <Badge label={tag} color={colors.accent} textColor={colors.accentText} />
      </Row>
      <Txt style={{ fontFamily: fonts.display, fontSize: 48, lineHeight: 46, textTransform: 'uppercase', marginTop: space.md }}>{title}</Txt>
      <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
        {body}
      </Txt>
      <View style={{ marginTop: space.md }}>
        {steps.map((step, i) => {
          const ticked = i < done;
          const now = done > 0 && i === done;
          return (
            <Row key={i} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
              <Txt style={{ width: 34, fontFamily: fonts.bold, color: ticked ? colors.accentInk : colors.muted }}>{ticked ? '✓' : `0${i + 1}`}</Txt>
              <Txt style={{ flex: 1, fontWeight: now ? '700' : '400' }} color={ticked ? colors.muted : colors.text}>
                {step}
              </Txt>
              {now ? <Badge label={t('coach.hero.now')} color={colors.surface2} textColor={colors.text} /> : null}
            </Row>
          );
        })}
      </View>
      {children}
    </View>
  );
}

// Before a new plan: where the athlete is now. Only how the last plan felt is required; the rest has a default.
function PlanQuestions({
  profile,
  asking,
  onSend,
  onCancel,
}: {
  profile: Profile;
  asking: boolean;
  onSend: (c: PlanCheckIn, details?: GoalDetails) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const goal = profile.goal;
  // A new goal asks its own questions (the same as in the Pro questionnaire), saved in the profile.
  const [details, setDetails] = useState<GoalDetails>(profile.details ?? {});
  const [sameGoal, setSameGoal] = useState<'same' | 'change'>('same');
  const [newGoal, setNewGoal] = useState<Goal | null>(null);
  const [focus, setFocus] = useState('');
  const [lastPlan, setLastPlan] = useState<PlanCheckIn['lastPlan'] | ''>('');
  const [deload, setDeload] = useState<PlanCheckIn['deload']>('coach');
  const [hurt, setHurt] = useState<'no' | 'yes'>('no');
  const [health, setHealth] = useState('');
  const [note, setNote] = useState('');
  const changing = sameGoal === 'change';
  const ready = !!lastPlan && (!changing || (!!newGoal && detailsDone(newGoal, details))) && (hurt === 'no' || health.trim() !== '');
  const send = () => {
    if (!ready || !lastPlan) return;
    onSend({
      goal: changing && newGoal ? newGoal : goal,
      goalChanged: changing && !!newGoal && newGoal !== goal,
      focus: focus.trim(),
      lastPlan,
      deload,
      health: hurt === 'yes' ? health.trim() : '',
      note: note.trim(),
    }, changing && newGoal ? details : undefined);
  };
  const q = (key: Parameters<typeof t>[0], vars?: Record<string, string>) => (
    <Txt style={{ fontWeight: '700', marginTop: space.md, marginBottom: space.xs }}>{t(key, vars)}</Txt>
  );
  return (
    <View style={{ marginTop: space.md }}>
      <Txt variant="label" color={colors.accentInk}>
        {t('coach.ci.title')}
      </Txt>
      <Txt variant="small" color={colors.muted} style={{ marginTop: 4 }}>
        {t('coach.ci.body')}
      </Txt>

      {q('coach.ci.goal', { goal: t(`onb.goal.${goal}`) })}
      <Segmented
        value={sameGoal}
        onChange={setSameGoal}
        options={[
          { value: 'same', label: t('coach.ci.goalSame') },
          { value: 'change', label: t('coach.ci.goalChange') },
        ]}
      />
      {changing ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.sm }}>
          {GOALS.filter((g) => g !== goal).map((g) => (
            <Chip key={g} label={t(`onb.goal.${g}`)} active={newGoal === g} onPress={() => setNewGoal(g)} />
          ))}
        </View>
      ) : null}
      {changing && newGoal ? (
        <View style={{ marginTop: space.sm }}>
          <GoalDetailsStep goal={newGoal} details={details} onChange={setDetails} />
        </View>
      ) : null}
      <View style={{ marginTop: space.sm }}>
        <Field label={t('coach.ci.focus')} value={focus} onChangeText={setFocus} placeholder={t('coach.ci.focusHint')} multiline />
      </View>

      {q('coach.ci.lastPlan')}
      <Segmented
        value={lastPlan}
        onChange={setLastPlan}
        options={[
          { value: 'easy', label: t('coach.ci.easy') },
          { value: 'good', label: t('coach.ci.good') },
          { value: 'hard', label: t('coach.ci.hard') },
        ]}
      />

      {q('coach.ci.deload')}
      <Txt variant="small" color={colors.muted} style={{ marginBottom: space.xs }}>
        {t('coach.ci.deloadHint')}
      </Txt>
      <Segmented
        value={deload}
        onChange={setDeload}
        options={[
          { value: 'yes', label: t('coach.ci.yes') },
          { value: 'no', label: t('coach.ci.no') },
          { value: 'coach', label: t('coach.ci.coachDecides') },
        ]}
      />

      {q('coach.ci.health')}
      <Segmented
        value={hurt}
        onChange={setHurt}
        options={[
          { value: 'no', label: t('coach.ci.no') },
          { value: 'yes', label: t('coach.ci.yes') },
        ]}
      />
      {hurt === 'yes' ? (
        <View style={{ marginTop: space.sm }}>
          <Field value={health} onChangeText={setHealth} placeholder={t('coach.ci.healthHint')} multiline />
        </View>
      ) : null}

      <View style={{ marginTop: space.md }}>
        <Field label={t('coach.ci.note')} value={note} onChangeText={setNote} placeholder={t('coach.ci.noteHint')} multiline />
      </View>

      {!ready && !asking ? (
        <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
          {t(!lastPlan ? 'coach.ci.needFeel' : changing && !newGoal ? 'coach.ci.needGoal' : changing ? 'coach.ci.needDetails' : 'coach.ci.needHealth')}
        </Txt>
      ) : null}
      <Button label={asking ? t('coach.asking') : t('coach.ci.send')} disabled={asking || !ready} style={{ marginTop: space.md }} onPress={send} />
      <Button label={t('common.cancel')} variant="ghost" disabled={asking} style={{ marginTop: space.xs }} onPress={onCancel} />
    </View>
  );
}
