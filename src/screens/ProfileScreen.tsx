// Athlete profile, for every plan (design D, "poster + tiles"): the photo as a poster with the name on it,
// the level and stats, the top lifts as tiles, this week, skills and the best marks found in the workout log.
// Tapping a record opens its history (RecordScreen); the editor for a record is at the bottom of this file.
import React, { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SharpPhoto } from '../components/Avatar';
import { Button, Card, Field, NumberField, Row, Screen, Segmented, Txt } from '../components/ui';
import { COMPETITIONS } from '../data/seed';
import { useT } from '../i18n';
import { levelProgress, recordGain, recordHistory, topRecords, trainingSince, weekDays } from '../lib/athlete';
import { pickAvatar } from '../lib/avatar';
import { forTimeText } from '../lib/blocks';
import { confirm } from '../lib/confirm';
import { amrapBests, forTimeBests, isoDay, loggedBests, profileStats, recordValue } from '../lib/records';
import { uid } from '../lib/util';
import { useNav } from '../navigation';
import { useApp } from '../store/AppStore';
import { useAuth } from '../store/Auth';
import { colors, fonts, radius, space } from '../theme';
import type { Exercise, PersonalRecord, RecordUnit, Skill } from '../types';

// Logged bests shown before "see all".
const SHOW_FIRST = 6;
// Records shown under the tiles before "all records".
const LIST_FIRST = 3;
const SKILLS: Skill[] = ['handstand', 'lsit', 'frontLever', 'backLever', 'planche'];
const HERO_HEIGHT = 420;

function useLocale() {
  const { settings } = useApp();
  return settings.language === 'es' ? 'es-MX' : 'en-US';
}

function useDayText() {
  const locale = useLocale();
  return (when: number | string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) => {
    const d = typeof when === 'string' ? new Date(`${when}T12:00:00`) : new Date(when);
    return Number.isNaN(d.getTime()) ? String(when) : d.toLocaleDateString(locale, opts);
  };
}

const SHORT_DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

/** "+100" for weight, "22" for reps, '45"' for holds, "1:23" for times: the big number on a tile. */
function bigValue(r: Pick<PersonalRecord, 'unit' | 'value' | 'reps'>) {
  return r.unit === 'kg' ? `+${r.value}` : r.unit === 'reps' ? String(r.value) : recordValue(r);
}
/** What goes under the big number: "KG × 1", "REPS", or nothing. */
function unitText(r: Pick<PersonalRecord, 'unit' | 'reps'>) {
  return r.unit === 'kg' ? `KG${r.reps ? ` × ${r.reps}` : ''}` : r.unit === 'reps' ? 'REPS' : '';
}
function bodyweight(r: PersonalRecord, weightKg?: number) {
  return r.unit === 'kg' && weightKg ? Math.round((r.value / weightKg) * 10) / 10 : null;
}
function gainText(unit: RecordUnit, gain: number) {
  return unit === 'kg' ? `${gain} kg` : unit === 'reps' ? `${gain} reps` : unit === 'sec' ? `${gain}"` : `${gain}s`;
}

// A see-through color over the photo, so the name stays readable in both looks.
function fade(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export function ProfileScreen() {
  const t = useT();
  const nav = useNav();
  const insets = useSafeAreaInsets();
  const { workouts, records, avatar, avatarFull, setAvatar, exerciseById } = useApp();
  const { user } = useAuth();
  const dayText = useDayText();
  const [loading, setLoading] = useState(false);
  const [photoError, setPhotoError] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [allRecords, setAllRecords] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [viewing, setViewing] = useState(false);

  const stats = useMemo(() => profileStats(workouts), [workouts]);
  const bests = useMemo(() => loggedBests(workouts, exerciseById), [workouts, exerciseById]);
  const amraps = useMemo(() => amrapBests(workouts), [workouts]);
  const forTimes = useMemo(() => forTimeBests(workouts), [workouts]);
  const top = useMemo(() => topRecords(records), [records]);
  const since = useMemo(() => trainingSince(workouts), [workouts]);
  const shown = showAll ? bests : bests.slice(0, SHOW_FIRST);

  const profile = user?.profile;
  const week = useMemo(() => weekDays(workouts, profile?.trainingDays ?? []), [workouts, profile?.trainingDays]);
  const lvl = profile ? levelProgress(profile.level, profile.maxReps) : null;
  const hours = Math.round((stats.minutes / 60) * 10) / 10;
  const tiles = top.slice(0, 3);
  const rest = top.slice(3);
  const listed = allRecords ? rest : rest.slice(0, LIST_FIRST);
  const gains = useMemo(
    () => new Map(tiles.map((r) => [r.id, recordGain(r.unit, recordHistory(r, records, workouts, exerciseById))])),
    [tiles, records, workouts, exerciseById],
  );
  const initials = (user?.name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

  const changePhoto = async () => {
    setSheet(false);
    setPhotoError(false);
    setLoading(true);
    try {
      const photo = await pickAvatar();
      if (photo) setAvatar(photo);
    } catch {
      setPhotoError(true);
    } finally {
      setLoading(false);
    }
  };

  const levelHint = () => {
    if (!lvl) return null;
    if (!lvl.next) return t('profile.levelTop');
    if (!lvl.missing) return t('profile.levelNoTest');
    const next = t(`level.${lvl.next}`);
    if ('muscleUps' in lvl.missing) return t('profile.levelNeedMu', { n: lvl.missing.muscleUps, level: next });
    const { pullUps, dips } = lvl.missing;
    if (pullUps && dips) return t('profile.levelNeedBoth', { pu: pullUps, dips, level: next });
    return pullUps ? t('profile.levelNeedPu', { n: pullUps, level: next }) : t('profile.levelNeedDips', { n: dips, level: next });
  };

  const trainedThisWeek = week.filter((d) => d.trained).length;
  const roundBtn = { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' } as const;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
        {/* ---------- Poster: the photo with the name on it ---------- */}
        <View style={{ height: HERO_HEIGHT + insets.top, backgroundColor: colors.surface2, overflow: 'hidden' }}>
          {avatar ? (
            <Pressable onPress={() => setViewing(true)} accessibilityRole="button" accessibilityLabel={t('profile.viewPhoto')} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
              <SharpPhoto thumb={avatar} full={avatarFull} style={{ width: '100%', height: '100%' }} />
            </Pressable>
          ) : (
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 80, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: colors.faint, fontFamily: fonts.display, fontSize: 140 }}>{initials || '?'}</Text>
            </View>
          )}
          {/* Dark at the top for the buttons, then fading into the page behind the name. */}
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 120 + insets.top, backgroundImage: 'linear-gradient(to bottom, rgba(0,0,0,0.5), rgba(0,0,0,0))' }} />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: 240,
              backgroundImage: `linear-gradient(to bottom, ${fade(colors.bg, 0)} 0%, ${fade(colors.bg, 0.55)} 45%, ${fade(colors.bg, 0.9)} 75%, ${colors.bg} 100%)`,
            }}
          />
          {loading ? (
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)' }}>
              <ActivityIndicator color={colors.accent} size="large" />
            </View>
          ) : null}

          <View style={{ position: 'absolute', top: insets.top + space.sm, left: space.lg, right: space.lg, flexDirection: 'row', justifyContent: 'space-between' }}>
            <Pressable onPress={nav.pop} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={roundBtn}>
              <Text style={{ color: '#fff', fontSize: 30, lineHeight: 32, marginTop: -3 }}>‹</Text>
            </Pressable>
            <Pressable onPress={() => setSheet(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('profile.photo')} style={roundBtn}>
              <Text style={{ fontSize: 18 }}>📷</Text>
            </Pressable>
          </View>

          <View style={{ position: 'absolute', left: space.xl, right: space.xl, bottom: space.lg }}>
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              {user?.plan === 'pro' ? <Chip label="PRO" lime /> : <Chip label={t('profile.planFree')} />}
              {profile ? <Chip label={t(`onb.goal.${profile.goal}`)} /> : null}
              {profile ? <Chip label={t('profile.daysWeek', { n: profile.trainingDays.length })} /> : null}
            </Row>
            <Text style={{ color: colors.text, fontFamily: fonts.display, fontSize: 64, lineHeight: 58, paddingTop: 8, marginTop: space.sm, textTransform: 'uppercase' }} numberOfLines={2} adjustsFontSizeToFit>
              {user?.name}
            </Text>
            {since ? (
              <Txt variant="small" color={colors.muted} style={{ marginTop: 6 }}>
                {t('profile.since', { date: dayText(since, { month: 'short', year: 'numeric' }) })}
              </Txt>
            ) : null}
          </View>
        </View>

        <View style={{ paddingHorizontal: space.lg, width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          {photoError ? (
            <Txt variant="small" color={colors.danger} style={{ marginBottom: space.sm }}>
              {t('profile.photoError')}
            </Txt>
          ) : null}

          {/* ---------- Level and stats ---------- */}
          <Card>
            {lvl ? (
              <>
                <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
                  <View>
                    <Txt variant="label" style={{ fontSize: 11 }}>{t('profile.level')}</Txt>
                    <Text style={{ color: colors.accentInk, fontFamily: fonts.display, fontSize: 28, lineHeight: 30, textTransform: 'uppercase' }}>{t(`level.${lvl.level}`)}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Txt variant="label" style={{ fontSize: 11 }}>{lvl.next ? t('profile.next') : ''}</Txt>
                    <Text style={{ color: colors.muted, fontFamily: fonts.display, fontSize: 20, lineHeight: 24, textTransform: 'uppercase' }}>
                      {lvl.next ? t(`level.${lvl.next}`) : t('profile.topLevel')}
                    </Text>
                  </View>
                </Row>
                {lvl.progress != null ? (
                  <View style={{ height: 10, borderRadius: 5, backgroundColor: colors.surface2, marginTop: space.md, overflow: 'hidden' }}>
                    <View style={{ width: `${Math.round(lvl.progress * 100)}%`, height: '100%', borderRadius: 5, backgroundColor: colors.accent }} />
                  </View>
                ) : null}
                <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
                  {levelHint()}
                </Txt>
                <View style={{ height: 1, backgroundColor: colors.border, marginVertical: space.md }} />
              </>
            ) : null}
            <Row style={{ justifyContent: 'space-between' }}>
              <Stat value={String(stats.workouts)} label={t('profile.stats.workouts')} />
              <Stat value={String(hours)} label={t('profile.stats.hours')} />
              <Stat value={stats.reps.toLocaleString('en-US')} label={t('profile.stats.reps')} />
              <Stat value={`${stats.weekStreak}${stats.weekStreak >= 2 ? '🔥' : ''}`} label={t('profile.stats.streak')} accent />
            </Row>
          </Card>

          {/* ---------- Top lifts ---------- */}
          <Header title={t('profile.topLifts')} right={<Button label={t('profile.addRecord')} size="sm" onPress={() => nav.push({ name: 'editRecord' })} />} />
          {tiles.length === 0 ? (
            <Card style={{ borderStyle: 'dashed', borderColor: colors.faint, backgroundColor: 'transparent' }} onPress={() => nav.push({ name: 'editRecord' })}>
              <Txt color={colors.muted}>{t('profile.noRecords')}</Txt>
            </Card>
          ) : (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <BigTile
                rec={tiles[0]!}
                gain={gains.get(tiles[0]!.id) ?? 0}
                bw={bodyweight(tiles[0]!, profile?.weightKg)}
                onPress={() => nav.push({ name: 'record', id: tiles[0]!.id })}
                full={tiles.length === 1}
              />
              {tiles.length > 1 ? (
                <View style={{ flex: 1, gap: 10 }}>
                  {tiles.slice(1).map((r) => (
                    <SmallTile key={r.id} rec={r} bw={bodyweight(r, profile?.weightKg)} onPress={() => nav.push({ name: 'record', id: r.id })} />
                  ))}
                </View>
              ) : null}
            </View>
          )}
          {rest.length ? (
            <Card style={{ marginTop: 10, paddingVertical: space.xs }}>
              {listed.map((r, i) => (
                <Pressable key={r.id} onPress={() => nav.push({ name: 'record', id: r.id })} style={{ paddingVertical: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <View style={{ flex: 1 }}>
                      <Txt style={{ fontWeight: '600' }} numberOfLines={1}>{r.name}</Txt>
                      <Txt variant="small" color={colors.muted}>{`${t(`record.unit.${r.unit}`)} · ${dayText(r.date, SHORT_DAY)}`}</Txt>
                    </View>
                    <Text style={{ color: colors.text, fontFamily: fonts.display, fontSize: 22 }}>{recordValue(r)}</Text>
                  </Row>
                </Pressable>
              ))}
              {rest.length > LIST_FIRST ? (
                <Pressable onPress={() => setAllRecords((v) => !v)} style={{ paddingVertical: space.md, borderTopWidth: 1, borderTopColor: colors.border, alignItems: 'center' }}>
                  <Txt style={{ fontWeight: '700' }} color={colors.accentInk}>
                    {allRecords ? t('profile.showLess') : t('profile.allRecords', { n: top.length })}
                  </Txt>
                </Pressable>
              ) : null}
            </Card>
          ) : null}

          {/* ---------- This week ---------- */}
          {profile ? (
            <>
              <Header
                title={t('profile.thisWeek', { done: trainedThisWeek, n: profile.trainingDays.length })}
                right={
                  <Pressable onPress={() => nav.reset('history')} hitSlop={8}>
                    <Txt variant="small" color={colors.muted}>{t('profile.history')}</Txt>
                  </Pressable>
                }
              />
              <Card style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: space.md }}>
                {week.map((d, i) => (
                  <View key={i} style={{ alignItems: 'center', gap: 6 }}>
                    <Txt variant="tiny" color={colors.muted}>{t(`day.${i}` as 'day.0')}</Txt>
                    <View
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 16,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: d.state === 'done' ? colors.accent : d.state === 'planned' ? 'transparent' : colors.surface2,
                        borderWidth: d.state === 'planned' || d.state === 'today' ? 2 : 0,
                        borderStyle: d.state === 'planned' ? 'dashed' : 'solid',
                        borderColor: d.state === 'planned' ? colors.accentInk : colors.text,
                      }}
                    >
                      {d.state === 'done' ? <Text style={{ color: colors.accentText, fontWeight: '900' }}>✓</Text> : null}
                    </View>
                  </View>
                ))}
              </Card>
              <Txt variant="tiny" color={colors.muted} style={{ marginTop: space.sm, marginLeft: 4 }}>
                {t('profile.weekKey')}
              </Txt>
            </>
          ) : null}

          {/* ---------- Skills ---------- */}
          {profile ? (
            <>
              <Header title={t('profile.skills')} right={<Txt variant="small" color={colors.muted}>{t('profile.skillsCount', { n: profile.skills.length, total: SKILLS.length })}</Txt>} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {SKILLS.map((s) => {
                  const has = profile.skills.includes(s);
                  return (
                    <View key={s} style={{ borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: has ? colors.accent : colors.surface2 }}>
                      <Text style={{ fontFamily: fonts.display, fontSize: 14, letterSpacing: 1.2, textTransform: 'uppercase', color: has ? colors.accentText : colors.faint }}>
                        {`${has ? '✓' : '🔒'} ${t(`skill.${s}`)}`}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </>
          ) : null}

          {/* ---------- Best marks from the log ---------- */}
          <Header title={t('profile.logged')} right={bests.length > SHOW_FIRST ? <Pressable onPress={() => setShowAll((v) => !v)} hitSlop={8}><Txt variant="small" color={colors.muted}>{showAll ? t('profile.showLess') : t('profile.showAll', { n: bests.length })}</Txt></Pressable> : undefined} />
          <Txt variant="small" color={colors.muted} style={{ marginBottom: space.sm, marginTop: -4 }}>
            {bests.length || amraps.length || forTimes.length ? t('profile.loggedHelp') : t('profile.noLogged')}
          </Txt>
          {shown.length ? (
            <Card style={{ paddingVertical: space.xs }}>
              {shown.map((b, i) => {
                const name = exerciseById(b.exerciseId)?.name ?? '?';
                const save = () =>
                  nav.push({ name: 'editRecord', draft: { name, exerciseId: b.exerciseId, unit: b.unit, value: b.value, reps: b.reps, date: isoDay(b.at) } });
                return (
                  <Pressable key={b.key} onPress={save} style={{ paddingVertical: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <View style={{ flex: 1 }}>
                        <Txt style={{ fontWeight: '600' }} numberOfLines={1}>{name}</Txt>
                        <Txt variant="small" color={colors.muted}>{dayText(b.at, SHORT_DAY)}</Txt>
                      </View>
                      <Txt style={{ fontWeight: '800' }}>{recordValue(b)}</Txt>
                      <Chip label={t('profile.save')} />
                    </Row>
                  </Pressable>
                );
              })}
            </Card>
          ) : null}
          {amraps.length ? (
            <ScoreList
              title={t('profile.amrap')}
              rows={amraps.map((a) => ({ key: a.key, name: a.name, when: dayText(a.at, SHORT_DAY), value: t('run.score', { rounds: a.rounds, reps: a.reps }) }))}
            />
          ) : null}
          {forTimes.length ? (
            <ScoreList title={t('profile.fortime')} rows={forTimes.map((f) => ({ key: f.key, name: f.name, when: dayText(f.at, SHORT_DAY), value: forTimeText(t, f.score) }))} />
          ) : null}

          <Button label={t('profile.editTraining')} variant="secondary" style={{ marginTop: space.xl }} onPress={() => nav.push({ name: 'editProfile' })} />
        </View>
      </ScrollView>

      {/* ---------- Photo menu ---------- */}
      <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => setSheet(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' }} onPress={() => setSheet(false)} accessibilityLabel={t('common.cancel')} />
        <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: space.lg, paddingBottom: Math.max(insets.bottom, space.lg) + space.sm }}>
          <View style={{ width: 40, height: 5, borderRadius: 3, backgroundColor: colors.surface2, alignSelf: 'center', marginBottom: space.md }} />
          <Text style={{ color: colors.text, fontFamily: fonts.display, fontSize: 22, textAlign: 'center', textTransform: 'uppercase' }}>{t('profile.photo')}</Text>
          <Txt variant="small" color={colors.muted} style={{ textAlign: 'center', marginTop: 2 }}>
            {t('profile.photoSub')}
          </Txt>
          {avatar ? (
            <SharpPhoto thumb={avatar} full={avatarFull} style={{ width: 88, height: 88, borderRadius: 44, overflow: 'hidden', alignSelf: 'center', marginTop: space.md, borderWidth: 2, borderColor: colors.accent }} />
          ) : null}
          <View style={{ backgroundColor: colors.surface2, borderRadius: radius.lg, marginTop: space.lg, paddingHorizontal: space.lg }}>
            <SheetRow label={avatar ? t('profile.changePhoto') : t('profile.addPhoto')} onPress={changePhoto} />
            {avatar ? (
              <SheetRow
                label={t('profile.viewPhoto')}
                onPress={() => {
                  setSheet(false);
                  setViewing(true);
                }}
                last
              />
            ) : null}
          </View>
          {avatar ? (
            <Pressable
              onPress={() => {
                setSheet(false);
                setAvatar(null);
              }}
              style={{ backgroundColor: colors.surface2, borderRadius: radius.lg, marginTop: space.sm, padding: space.md, alignItems: 'center' }}
            >
              <Txt style={{ fontWeight: '600' }} color={colors.danger}>{t('profile.removePhoto')}</Txt>
            </Pressable>
          ) : null}
          <Button label={t('common.cancel')} variant="secondary" style={{ marginTop: space.sm }} onPress={() => setSheet(false)} />
        </View>
      </Modal>

      {/* ---------- The photo, big ---------- */}
      <Modal visible={viewing && !!avatar} transparent animationType="fade" onRequestClose={() => setViewing(false)}>
        <Pressable
          onPress={() => setViewing(false)}
          accessibilityRole="button"
          accessibilityLabel={t('profile.tapToClose')}
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg }}
        >
          {avatar ? (
            <SharpPhoto
              thumb={avatar}
              full={avatarFull}
              style={{ width: '100%', maxWidth: 360, aspectRatio: 1, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.accent, overflow: 'hidden' }}
            />
          ) : null}
          <Txt variant="h2">{user?.name}</Txt>
          <Txt variant="small" color={colors.muted}>
            {t('profile.tapToClose')}
          </Txt>
        </Pressable>
      </Modal>
    </View>
  );
}

function Chip({ label, lime }: { label: string; lime?: boolean }) {
  return (
    <View style={{ backgroundColor: lime ? colors.accent : colors.surface2, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text style={{ color: lime ? colors.accentText : colors.text, fontFamily: fonts.display, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase' }}>{label}</Text>
    </View>
  );
}

function Header({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: space.xl, marginBottom: space.md, minHeight: 32 }}>
      <Txt variant="label">{title}</Txt>
      {right}
    </Row>
  );
}

function Stat({ value, label, accent }: { value: string; label: string; accent?: boolean }) {
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <Text style={{ color: accent ? colors.accentInk : colors.text, fontFamily: fonts.display, fontSize: 26, lineHeight: 30 }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Txt variant="tiny" color={colors.muted} style={{ textAlign: 'center' }}>
        {label}
      </Txt>
    </View>
  );
}

// The best record: a big lime tile.
function BigTile({ rec, gain, bw, onPress, full }: { rec: PersonalRecord; gain: number; bw: number | null; onPress: () => void; full: boolean }) {
  const t = useT();
  const dayText = useDayText();
  const ink = colors.accentText;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({ flex: full ? 1 : 1.2, minHeight: 210, backgroundColor: colors.accent, borderRadius: radius.lg, padding: space.lg, justifyContent: 'space-between', opacity: pressed ? 0.85 : 1 })}
    >
      <Text style={{ color: ink, fontFamily: fonts.display, fontSize: 13, letterSpacing: 1.5, textTransform: 'uppercase' }} numberOfLines={2}>
        {`🏆 ${t('profile.best')} · ${rec.name}`}
      </Text>
      <View>
        <Text style={{ color: ink, fontFamily: fonts.display, fontSize: 64, lineHeight: 62 }} numberOfLines={1} adjustsFontSizeToFit>
          {bigValue(rec)}
        </Text>
        {unitText(rec) ? <Text style={{ color: ink, fontFamily: fonts.display, fontSize: 20 }}>{unitText(rec)}</Text> : null}
        {gain > 0 ? <Text style={{ color: ink, fontSize: 12, fontWeight: '700', marginTop: 6 }}>{t('profile.gain', { v: gainText(rec.unit, gain) })}</Text> : null}
        <Text style={{ color: ink, opacity: 0.65, fontSize: 12, marginTop: gain > 0 ? 0 : 6 }}>
          {bw ? `${t('profile.bw', { x: bw })} · ` : ''}
          {dayText(rec.date, SHORT_DAY)}
        </Text>
      </View>
    </Pressable>
  );
}

function SmallTile({ rec, bw, onPress }: { rec: PersonalRecord; bw: number | null; onPress: () => void }) {
  const t = useT();
  const dayText = useDayText();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ flex: 1, backgroundColor: colors.surface, borderRadius: radius.lg, padding: 14, opacity: pressed ? 0.85 : 1 })}>
      <Txt variant="label" style={{ fontSize: 12 }} numberOfLines={1}>
        {rec.name}
      </Txt>
      <Text style={{ color: colors.accentInk, fontFamily: fonts.display, fontSize: 34, lineHeight: 38 }} numberOfLines={1} adjustsFontSizeToFit>
        {bigValue(rec)}
        {unitText(rec) ? <Text style={{ fontSize: 15 }}>{` ${unitText(rec)}`}</Text> : null}
      </Text>
      <Txt variant="tiny" color={colors.muted}>
        {bw ? `${t('profile.bwShort', { x: bw })} · ` : ''}
        {dayText(rec.date, SHORT_DAY)}
      </Txt>
    </Pressable>
  );
}

function ScoreList({ title, rows }: { title: string; rows: { key: string; name: string; when: string; value: string }[] }) {
  return (
    <>
      <Txt variant="label" style={{ marginTop: space.lg, marginBottom: space.sm }}>
        {title}
      </Txt>
      <Card style={{ paddingVertical: space.xs }}>
        {rows.map((r, i) => (
          <Row key={r.key} style={{ justifyContent: 'space-between', paddingVertical: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
            <View style={{ flex: 1 }}>
              <Txt style={{ fontWeight: '600' }} numberOfLines={1}>{r.name}</Txt>
              <Txt variant="small" color={colors.muted}>{r.when}</Txt>
            </View>
            <Txt style={{ fontWeight: '800' }}>{r.value}</Txt>
          </Row>
        ))}
      </Card>
    </>
  );
}

function SheetRow({ label, onPress, last }: { label: string; onPress: () => void; last?: boolean }) {
  return (
    <Pressable onPress={onPress} style={{ paddingVertical: space.md, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border, flexDirection: 'row', justifyContent: 'space-between' }}>
      <Txt style={{ fontWeight: '600' }}>{label}</Txt>
      <Txt color={colors.muted}>›</Txt>
    </Pressable>
  );
}

// ---------- One record and how it got there ----------

export function RecordScreen({ id }: { id: string }) {
  const t = useT();
  const nav = useNav();
  const { records, workouts, exerciseById } = useApp();
  const { user } = useAuth();
  const dayText = useDayText();
  const rec = records.find((r) => r.id === id);
  const history = useMemo(() => (rec ? recordHistory(rec, records, workouts, exerciseById) : []), [rec, records, workouts, exerciseById]);
  if (!rec) {
    return (
      <Screen title={t('record.detail')} onBack={nav.pop}>
        <Txt color={colors.muted}>{t('record.gone')}</Txt>
      </Screen>
    );
  }
  const gain = recordGain(rec.unit, history);
  const bw = bodyweight(rec, user?.profile?.weightKg);
  const isTop = topRecords(records)[0]?.id === rec.id;
  const values = history.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const newest = [...history].reverse();

  return (
    <Screen
      title={t('record.detail')}
      onBack={nav.pop}
      right={
        <Pressable onPress={() => nav.push({ name: 'editRecord', id: rec.id })} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('record.edit')}>
          <Txt style={{ fontSize: 18 }}>✎</Txt>
        </Pressable>
      }
    >
      <Txt variant="label">{`${t(`record.unit.${rec.unit}`)} · ${rec.name}`}</Txt>
      <Text style={{ marginTop: space.xs }} numberOfLines={1} adjustsFontSizeToFit>
        <Text style={{ color: colors.accentInk, fontFamily: fonts.display, fontSize: 96, lineHeight: 100 }}>{bigValue(rec)}</Text>
        {unitText(rec) ? <Text style={{ color: colors.text, fontFamily: fonts.display, fontSize: 30 }}>{` ${unitText(rec)}`}</Text> : null}
      </Text>
      <Row gap={6} style={{ flexWrap: 'wrap', marginTop: space.sm }}>
        {isTop ? <Chip label={`🏆 ${t('profile.best')}`} lime /> : null}
        {bw ? <Chip label={t('profile.bw', { x: bw })} /> : null}
        <Chip label={dayText(rec.date)} />
      </Row>

      {history.length > 1 ? (
        <Card style={{ marginTop: space.xl }}>
          <Txt variant="label" style={{ fontSize: 11 }}>{t('record.progress')}</Txt>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 130, marginTop: space.md }}>
            {history.map((p, i) => {
              // Time: shorter is better, so the bar grows as it gets faster.
              const share = hi === lo ? 1 : rec.unit === 'time' ? (hi - p.value) / (hi - lo) : (p.value - lo) / (hi - lo);
              const last = i === history.length - 1;
              return (
                <View key={i} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%' }}>
                  <Txt variant="tiny" color={last ? colors.accentInk : colors.muted} style={{ marginBottom: 4 }} numberOfLines={1}>
                    {bigValue({ unit: rec.unit, value: p.value })}
                  </Txt>
                  <View style={{ width: '100%', maxWidth: 36, height: `${15 + share * 60}%`, borderRadius: 8, backgroundColor: last ? colors.accent : colors.surface2 }} />
                </View>
              );
            })}
          </View>
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
            {history.map((p, i) => (
              <Txt key={i} variant="tiny" color={colors.muted} style={{ flex: 1, textAlign: 'center' }} numberOfLines={1}>
                {dayText(p.at, { month: 'short' })}
              </Txt>
            ))}
          </View>
        </Card>
      ) : null}

      <Row style={{ marginTop: space.sm }}>
        <Card style={{ flex: 1, alignItems: 'center', padding: space.md }}>
          <Text style={{ color: gain > 0 ? colors.accentInk : colors.text, fontFamily: fonts.display, fontSize: 24 }}>{gain > 0 ? `+${gainText(rec.unit, gain)}` : '—'}</Text>
          <Txt variant="tiny" color={colors.muted}>{t('record.gained')}</Txt>
        </Card>
        <Card style={{ flex: 1, alignItems: 'center', padding: space.md }}>
          <Text style={{ color: colors.text, fontFamily: fonts.display, fontSize: 24 }}>{history.length}</Text>
          <Txt variant="tiny" color={colors.muted}>{t('record.marks')}</Txt>
        </Card>
      </Row>

      <Txt variant="label" style={{ marginTop: space.xl, marginBottom: space.sm }}>
        {t('record.history')}
      </Txt>
      <Card style={{ paddingVertical: space.xs }}>
        {newest.map((p, i) => {
          const prev = newest[i + 1];
          const step = prev ? (rec.unit === 'time' ? prev.value - p.value : p.value - prev.value) : 0;
          return (
            <Row key={`${p.at}-${i}`} style={{ justifyContent: 'space-between', paddingVertical: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
              <View style={{ flex: 1 }}>
                <Txt style={{ fontWeight: '600' }}>{recordValue({ unit: rec.unit, value: p.value, reps: p.reps })}</Txt>
                <Txt variant="small" color={colors.muted}>{`${dayText(p.at)} · ${p.from === 'workout' ? t('record.fromWorkout') : t('record.saved')}`}</Txt>
              </View>
              {i === 0 ? <Chip label={t('profile.best')} lime /> : <Txt variant="small" color={colors.muted}>{prev ? (step ? `+${gainText(rec.unit, step)}` : '') : t('record.first')}</Txt>}
            </Row>
          );
        })}
      </Card>

      {rec.note ? (
        <>
          <Txt variant="label" style={{ marginTop: space.xl, marginBottom: space.sm }}>
            {t('record.note')}
          </Txt>
          <Card>
            <Txt>{rec.note}</Txt>
          </Card>
        </>
      ) : null}

      <Button
        label={t('record.newAttempt')}
        style={{ marginTop: space.xl }}
        onPress={() => nav.push({ name: 'editRecord', draft: { name: rec.name, exerciseId: rec.exerciseId, unit: rec.unit, value: 0, reps: rec.reps } })}
      />
    </Screen>
  );
}

const UNITS: RecordUnit[] = ['reps', 'sec', 'kg', 'time'];
// "Pistol" matches "pistol squat"; accents don't matter ("fondos" = "fóndos").
// A row of the list under the name box: a competition, or an exercise.
type Option = { key: string; name: string; exercise?: Exercise };
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T12:00:00`).getTime());

// Add or edit one PR. `draft` pre-fills a new one, e.g. from a logged best.
export function RecordEditorScreen({ id, draft }: { id?: string; draft?: Partial<PersonalRecord> }) {
  const t = useT();
  const nav = useNav();
  const { records, saveRecord, deleteRecord, exercises } = useApp();
  const existing = id ? records.find((r) => r.id === id) : undefined;
  const [rec, setRec] = useState<PersonalRecord>(
    () => existing ?? { id: uid('pr'), name: '', unit: 'reps', value: 0, date: isoDay(Date.now()), updatedAt: 0, ...draft },
  );
  const [searching, setSearching] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<PersonalRecord>) => {
    setError(null);
    setRec((r) => ({ ...r, ...patch }));
  };

  const save = () => {
    if (!rec.name.trim()) return setError(t('record.needName'));
    if (!(rec.value > 0)) return setError(t('record.needValue'));
    saveRecord({
      ...rec,
      name: rec.name.trim(),
      note: rec.note?.trim() || undefined,
      reps: rec.unit === 'kg' ? rec.reps : undefined,
      date: isDay(rec.date) ? rec.date : isoDay(Date.now()),
    });
    nav.pop();
  };

  // The list under the name box: competitions, then exercises; names that start with the text first.
  const matches = useMemo(() => {
    const all: Option[] = [...COMPETITIONS.map((name) => ({ key: `comp:${name}`, name })), ...exercises.map((e) => ({ key: e.id, name: e.name, exercise: e }))];
    const q = fold(rec.name);
    if (!q) return all;
    const hits = all.filter((o) => fold(o.name).includes(q));
    return [...hits.filter((o) => fold(o.name).startsWith(q)), ...hits.filter((o) => !fold(o.name).startsWith(q))];
  }, [exercises, rec.name]);
  const showList = searching && !rec.exerciseId && matches.length > 0;

  const pick = ({ name, exercise: e }: Option) => {
    if (!e) set({ name, unit: 'time' });
    else {
      const unit: RecordUnit = e.kind === 'hold' ? 'sec' : rec.unit === 'time' || (rec.unit === 'sec' && e.kind === 'reps') ? 'reps' : rec.unit;
      set({ name, exerciseId: e.id, unit });
    }
    setSearching(false);
  };

  const minutes = Math.floor(rec.value / 60);
  const seconds = rec.value % 60;

  return (
    <Screen
      title={existing ? t('record.edit') : t('record.new')}
      onBack={nav.pop}
      footer={
        <View style={{ gap: space.sm }}>
          {error ? (
            <Txt variant="small" color={colors.danger} style={{ textAlign: 'center' }}>
              {error}
            </Txt>
          ) : null}
          <Button label={t('common.save')} size="lg" onPress={save} />
        </View>
      }
    >
      <View style={{ gap: space.lg }}>
        <View style={{ gap: space.sm }}>
          <Field
            label={t('record.name')}
            value={rec.name}
            placeholder={t('record.namePlaceholder')}
            onChangeText={(name) => {
              set({ name, exerciseId: undefined });
              setSearching(true);
            }}
            inputProps={{
              autoCorrect: false,
              onFocus: () => {
                if (blurTimer.current) clearTimeout(blurTimer.current);
                setSearching(true);
              },
              // Wait a moment so a tap on the list still lands.
              onBlur: () => {
                blurTimer.current = setTimeout(() => setSearching(false), 200);
              },
            }}
          />
          {showList ? (
            <View style={{ maxHeight: 264, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' }}>
              <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
                {matches.map((o, i) => (
                  <Pressable
                    key={o.key}
                    onPress={() => pick(o)}
                    accessibilityRole="button"
                    style={({ pressed }) => ({
                      paddingVertical: 11,
                      paddingHorizontal: space.md,
                      borderTopWidth: i ? 1 : 0,
                      borderTopColor: colors.border,
                      backgroundColor: pressed ? colors.surface2 : 'transparent',
                    })}
                  >
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Txt style={{ flex: 1 }} numberOfLines={1}>
                        {o.name}
                      </Txt>
                      {o.exercise ? (
                        <Txt variant="tiny" color={colors.muted}>
                          {t(`record.unit.${o.exercise.kind === 'hold' ? 'sec' : 'reps'}`)}
                        </Txt>
                      ) : (
                        <Txt variant="tiny" color={colors.accentInk}>
                          {t('record.competition')}
                        </Txt>
                      )}
                    </Row>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}
          {searching && rec.name.trim() && !rec.exerciseId && !matches.length ? (
            <Txt variant="tiny" color={colors.muted}>
              {t('record.customName')}
            </Txt>
          ) : null}
        </View>

        <View style={{ gap: space.sm }}>
          <Txt variant="small" color={colors.muted}>
            {t('record.unit')}
          </Txt>
          <Segmented small value={rec.unit} onChange={(unit) => set({ unit })} options={UNITS.map((u) => ({ value: u, label: t(`record.unit.${u}`) }))} />
          <Txt variant="tiny" color={colors.muted}>
            {t(`record.unit.${rec.unit}.help`)}
          </Txt>
        </View>

        <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: space.lg, gap: space.md }}>
          {rec.unit === 'time' ? (
            <Row gap={space.lg} style={{ flexWrap: 'wrap' }}>
              <NumberField label={t('record.min')} value={minutes} max={600} onChange={(m) => set({ value: (m ?? 0) * 60 + seconds })} />
              <NumberField label={t('record.secs')} value={seconds} max={59} onChange={(s) => set({ value: minutes * 60 + (s ?? 0) })} />
            </Row>
          ) : (
            <Row gap={space.lg} style={{ flexWrap: 'wrap' }}>
              <NumberField
                label={t(`record.value.${rec.unit}`)}
                value={rec.value}
                max={rec.unit === 'sec' ? 3600 : 999}
                step={rec.unit === 'kg' ? 2 : 1}
                suffix={rec.unit === 'sec' ? 's' : rec.unit === 'kg' ? 'kg' : undefined}
                onChange={(value) => set({ value: value ?? 0 })}
              />
              {rec.unit === 'kg' ? <NumberField label={t('record.repsAt')} value={rec.reps} allowEmpty min={1} max={100} onChange={(reps) => set({ reps })} /> : null}
            </Row>
          )}
          <Txt variant="h2" color={colors.accentInk}>
            {rec.value > 0 ? recordValue(rec) : '–'}
          </Txt>
        </View>

        <Field
          label={t('record.date')}
          value={rec.date}
          placeholder="2026-10-26"
          onChangeText={(date) => set({ date })}
          inputProps={{ autoCapitalize: 'none', inputMode: 'numeric' }}
        />
        <Field label={`${t('record.note')} (${t('common.optional')})`} value={rec.note ?? ''} placeholder={t('record.notePlaceholder')} onChangeText={(note) => set({ note })} />

        {existing ? (
          <Button
            label={t('common.delete')}
            variant="danger"
            onPress={() =>
              confirm(
                t('common.confirmDelete'),
                () => {
                  deleteRecord(existing.id);
                  nav.pop();
                },
                t('common.delete'),
                t('common.cancel'),
              )
            }
          />
        ) : null}
      </View>
    </Screen>
  );
}
