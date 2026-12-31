// A workout's heart rate (Pro): the curve over the workout with the work shaded behind it, the numbers, the
// time in each zone, the peak, and how much the heart rate drops in the first minute of each rest.
import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { useT } from '../i18n';
import { spans } from '../lib/timeline';
import { clock } from '../lib/util';
import { exportToGoogle, fetchHeart, heartColumns, type HeartRest, recoveryRange, restsOf, savedHeart, type WorkoutHeart, zoneOf } from '../lib/workoutHeart';
import { useAuth } from '../store/Auth';
import { colors, radius, space, themed } from '../theme';
import type { Workout } from '../types';
import { Button, Card, Row, Txt } from './ui';

const ZONE_COLORS = themed(() => [colors.border, '#5C7A99', colors.rest, colors.success, colors.warn, colors.danger]);
const COLUMNS = 60;
const H = 110;

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; heart: WorkoutHeart }
  | { kind: 'pending' }
  | { kind: 'connect' }
  | { kind: 'failed' }
  | { kind: 'hidden' };

/** "Pull, set 2": where in the workout a moment was. */
export function whereText(t: ReturnType<typeof useT>, w: Workout, b?: number, n?: number): string {
  const block = b != null ? w.blocks[b] : undefined;
  if (!block) return t('heart.between');
  const title = block.title || block.format.toUpperCase();
  if (n == null) return title;
  return t(block.format === 'sets' ? 'heart.set' : 'heart.round', { block: title, n });
}

export function WorkoutHeartCard({ workout: w }: { workout: Workout }) {
  const t = useT();
  const { user } = useAuth();
  const pro = user?.plan === 'pro';
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(
    async (fresh: boolean) => {
      if (!user) return;
      setState({ kind: 'loading' });
      if (!fresh) {
        const saved = await savedHeart(user.id, [w.id]).catch(() => null);
        const heart = saved?.get(w.id);
        if (heart) return setState({ kind: 'ready', heart });
      }
      try {
        const heart = await fetchHeart(w, user.profile?.age);
        setState(heart ? { kind: 'ready', heart } : { kind: 'pending' });
      } catch (e) {
        const m = (e as Error).message;
        setState(m === 'reconnect' ? { kind: 'connect' } : m === 'pro' || m === 'config' ? { kind: 'hidden' } : { kind: 'failed' });
      }
    },
    [user, w],
  );

  useEffect(() => {
    if (!pro) return;
    load(false);
    // in case saving it in Google Health didn't go through when it was finished (the server saves it once)
    if (user) exportToGoogle(w, user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pro, w.id]);

  if (!pro || state.kind === 'hidden') return null;

  if (state.kind !== 'ready') {
    const text = state.kind === 'loading' ? '…' : t(`heart.${state.kind}`);
    return (
      <Card>
        <Txt variant="label">{`♥ ${t('heart.title')}`}</Txt>
        <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
          {text}
        </Txt>
        {state.kind === 'pending' || state.kind === 'failed' ? (
          <Button label={t('heart.retry')} size="sm" variant="secondary" style={{ marginTop: space.md, alignSelf: 'flex-start' }} onPress={() => load(true)} />
        ) : null}
      </Card>
    );
  }

  const { samples, summary: s, calories } = state.heart;
  const total = Math.max(1, Math.round((w.finishedAt - w.startedAt) / 1000));
  const cols = heartColumns(samples, total, COLUMNS);
  const lo = Math.max(30, Math.min(s.min, 70) - 10);
  const height = (bpm: number) => Math.max(3, ((bpm - lo) / Math.max(1, s.max - lo)) * H);
  const work = spans(w.timeline, total).filter((p) => p.k === 'work');
  const zoneTotal = s.zones.reduce((a, b) => a + b, 0);
  // Workouts from before SadBarz saved when each set and rest happened: no sets or rests to line up with.
  const timed = (w.timeline?.length ?? 0) > 0;
  // Worked out again here, so workouts saved before the breaks between blocks counted get them too.
  const measured = (timed ? restsOf(samples, w.timeline, total) : s.rests).filter((r) => r.drop != null);
  const range = recoveryRange(measured);

  return (
    <Card>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt variant="label">{`♥ ${t('heart.title')}`}</Txt>
        <Txt variant="tiny" color={colors.faint}>
          {t('heart.bpm')}
        </Txt>
      </Row>

      <Row style={{ justifyContent: 'space-around', marginTop: space.md }}>
        <Num label={t('heart.avg')} value={String(s.avg)} />
        <Num label={t('heart.max')} value={String(s.max)} color={colors.danger} />
        {calories ? <Num label={t('heart.calories')} value={String(calories)} /> : null}
      </Row>

      {/* the curve: one column per moment, colored by zone, with the work shaded behind */}
      <View style={{ height: H, marginTop: space.lg }} accessibilityLabel={t('heart.title')}>
        {work.map((p, i) => (
          <View
            key={i}
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: `${(p.start / total) * 100}%`,
              width: `${((p.end - p.start) / total) * 100}%`,
              backgroundColor: colors.surface2,
            }}
          />
        ))}
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 1 }}>
          {cols.map((bpm, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                height: bpm ? height(bpm) : 0,
                borderTopLeftRadius: 2,
                borderTopRightRadius: 2,
                backgroundColor: bpm ? ZONE_COLORS[zoneOf(bpm, s.maxHr)] : 'transparent',
              }}
            />
          ))}
        </View>
      </View>
      <Row style={{ justifyContent: 'space-between', marginTop: 4 }}>
        <Txt variant="tiny" color={colors.faint}>
          0:00
        </Txt>
        <Txt variant="tiny" color={colors.faint}>
          {clock(total)}
        </Txt>
      </Row>

      <Txt variant="small" style={{ marginTop: space.md }}>
        {timed
          ? t('heart.peak', { bpm: s.peak.bpm, where: whereText(t, w, s.peak.b, s.peak.n) })
          : t('heart.peakAt', { bpm: s.peak.bpm, at: clock(s.peak.t) })}
      </Txt>
      {s.coverage < 0.8 ? (
        <Txt variant="small" color={colors.warn} style={{ marginTop: space.xs }}>
          {t('heart.partial', { pct: Math.round(s.coverage * 100) })}
        </Txt>
      ) : null}

      <Txt variant="label" style={{ marginTop: space.lg }}>
        {t('heart.zones')}
      </Txt>
      <View style={{ gap: 6, marginTop: space.sm }}>
        {[4, 3, 2, 1, 0].map((z) => (
          <Row key={z} style={{ gap: space.sm }}>
            <Txt variant="tiny" color={colors.muted} style={{ width: 96 }}>
              {t(`heart.zone${z + 1}` as 'heart.zone1')}
            </Txt>
            <View style={{ flex: 1, height: 8, backgroundColor: colors.surface2, borderRadius: radius.pill, overflow: 'hidden' }}>
              <View style={{ height: 8, width: `${zoneTotal ? (s.zones[z] / zoneTotal) * 100 : 0}%`, backgroundColor: ZONE_COLORS[z + 1] }} />
            </View>
            <Txt variant="tiny" color={colors.muted} style={{ width: 40, textAlign: 'right' }}>
              {clock(s.zones[z])}
            </Txt>
          </Row>
        ))}
      </View>
      <Txt variant="tiny" color={colors.faint} style={{ marginTop: space.xs }}>
        {t('heart.zonesHint', { max: s.maxHr })}
      </Txt>

      <Txt variant="label" style={{ marginTop: space.lg }}>
        {t('heart.recovery')}
      </Txt>
      <Txt variant="tiny" color={colors.faint} style={{ marginTop: 2 }}>
        {t('heart.recoveryHint')}
      </Txt>
      {range ? (
        <View style={{ gap: 4, marginTop: space.sm }}>
          <Row style={{ alignItems: 'flex-start', gap: space.sm, marginBottom: space.sm }}>
            <RecoveryNum label={t('heart.recoveryBest')} rest={range.best} where={whereText(t, w, range.best.b, range.best.n)} />
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Txt variant="h2">{`−${range.avg}`}</Txt>
              <Txt variant="tiny" color={colors.muted}>
                {t('heart.recoveryAvg')}
              </Txt>
              <Txt variant="tiny" color={colors.faint} style={{ marginTop: 2, textAlign: 'center' }}>
                {t(range.count === 1 ? 'heart.recoveryRest' : 'heart.recoveryRests', { n: range.count })}
              </Txt>
            </View>
            <RecoveryNum label={t('heart.recoveryWorst')} rest={range.worst} where={whereText(t, w, range.worst.b, range.worst.n)} />
          </Row>
          {measured.slice(0, 12).map((r, i) => (
            <Row key={i} style={{ justifyContent: 'space-between' }}>
              <Txt variant="small" color={colors.muted} style={{ flex: 1 }} numberOfLines={1}>
                {whereText(t, w, r.b, r.n)}
              </Txt>
              <Txt variant="small">{`${r.from} → ${r.at60}`}</Txt>
              <Txt variant="small" color={colors.success} style={{ width: 48, textAlign: 'right', fontWeight: '800' }}>
                {`−${r.drop}`}
              </Txt>
            </Row>
          ))}
          {measured.length > 1 ? (
            <Txt variant="small" style={{ marginTop: space.xs }}>
              {t('heart.recoveryTrend', { first: measured[0].drop!, last: measured[measured.length - 1].drop! })}
            </Txt>
          ) : null}
        </View>
      ) : (
        <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
          {t(timed ? 'heart.noRecovery' : 'heart.noTimeline')}
        </Txt>
      )}
    </Card>
  );
}

function Num({ label, value, color = colors.text }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <Txt variant="h2" color={color}>
        {value}
      </Txt>
      <Txt variant="tiny" color={colors.muted}>
        {label}
      </Txt>
    </View>
  );
}

/** The best or worst recovery: the drop, from what to what, and the set or round it came after. */
function RecoveryNum({ label, rest, where }: { label: string; rest: HeartRest; where: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Txt variant="h2" color={colors.success}>
        {`−${rest.drop}`}
      </Txt>
      <Txt variant="tiny" color={colors.muted}>
        {label}
      </Txt>
      <Txt variant="tiny" color={colors.faint} style={{ marginTop: 2 }}>
        {`${rest.from} → ${rest.at60}`}
      </Txt>
      <Txt variant="tiny" color={colors.faint} style={{ textAlign: 'center' }} numberOfLines={2}>
        {where}
      </Txt>
    </View>
  );
}
