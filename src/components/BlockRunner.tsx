// Runs one block with its timer: EMOM / interval, Tabata, sets with rest, circuit, AMRAP or For time.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { useT } from '../i18n';
import { buildTimeline, capLabel, DEFAULT_AMRAP_SEC, DEFAULT_FORTIME_SEC, flattenSets, forTimeText, itemTarget, itemsForRound, segmentAt, timelineLength } from '../lib/blocks';
import { bandById } from '../lib/bands';
import { sounds, speak, unlockAudio } from '../lib/sound';
import { useClock } from '../lib/useClock';
import { clock } from '../lib/util';
import { useApp } from '../store/AppStore';
import { colors, radius, space, fonts } from '../theme';
import type { RunState } from '../lib/activeWorkout';
import type { Seg } from '../lib/timeline';
import type { AmrapScore, Block, BlockItem, ForTimeScore, Settings } from '../types';
import { Button, NumberField, Row, Txt } from './ui';

type Props = {
  block: Block;
  onFinish: (durationSec: number, score?: AmrapScore, forTime?: ForTimeScore) => void;
  // A block picked up where it was left: it opens paused at that point, without the start sounds.
  resume?: RunState;
  // Called with the runner's position on every render, so the workout can be saved as it goes,
  // and with the part of the block the athlete is in (lead-in, work, rest, pause), for the workout's timeline.
  report?: (s: RunState, seg: Seg) => void;
};

// The lead-in counts down silently and beeps only on its last seconds (3, 2, 1).
const LEAD_BEEPS = 3;

export function BlockRunner(props: Props) {
  if (props.block.format === 'sets') return <SetsRunner {...props} />;
  if (props.block.format === 'circuit') return <CircuitRunner {...props} />;
  if (props.block.format === 'amrap') return <AmrapRunner {...props} />;
  if (props.block.format === 'fortime') return <ForTimeRunner {...props} />;
  return <TimedRunner {...props} />;
}

// ---------- shared pieces ----------

function useReport(report: Props['report'], state: RunState, seg: Seg) {
  useEffect(() => {
    report?.(state, seg);
  });
}

// The part of a stopwatch block (circuit, AMRAP, for time) the athlete is in. `ended`: the block's clock
// stopped at its end (time cap, finished) and the athlete is only entering the result, so it counts as rest.
function clockSeg(running: boolean, ms: number, leadInSec: number, resting: boolean, n: number, ended = false): Seg {
  if (ended) return { k: 'rest' };
  if (!running) return { k: 'pause' };
  if (ms / 1000 < leadInSec) return { k: 'leadin' };
  return { k: resting ? 'rest' : 'work', n };
}

// A value saved with the runner's position, or `fallback` for a fresh start.
function resumed<T>(resume: RunState | undefined, key: string, fallback: T): T {
  return resume && key in resume ? (resume[key] as T) : fallback;
}

function useCues(settings: Settings) {
  const t = useT();
  return useMemo(
    () => ({
      tick: () => sounds.tick(settings.vibration),
      start: () => {
        if (settings.startSound) sounds.start(settings.vibration);
        if (settings.voice) speak(t('voice.go'), settings.language);
      },
      round: (n: number) => {
        if (settings.roundSound) sounds.round(settings.vibration);
        if (settings.voice) speak(t('voice.round', { n }), settings.language);
      },
      rest: () => {
        if (settings.roundSound) sounds.rest(settings.vibration);
        if (settings.voice) speak(t('voice.rest'), settings.language);
      },
      end: () => {
        if (settings.endSound) sounds.end(settings.vibration);
        if (settings.voice) speak(t('voice.done'), settings.language);
      },
      say: (text: string) => {
        if (settings.voice) speak(text, settings.language);
      },
    }),
    [settings, t],
  );
}

function BigClock({ seconds, color, label, sub }: { seconds: number; color: string; label: string; sub?: string }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.lg }}>
      <Txt variant="label" color={color}>
        {label}
      </Txt>
      <Txt style={{ fontSize: 96, fontFamily: fonts.display, color, fontVariant: ['tabular-nums'], lineHeight: 108 }}>{clock(seconds)}</Txt>
      {sub ? (
        <Txt variant="h2" color={colors.text}>
          {sub}
        </Txt>
      ) : null}
    </View>
  );
}

/** The rest clock in design M: a lime card with dark ink, the same by day and by night. */
export function RestCard({ seconds, total, label, children }: { seconds: number; total: number; label: string; children?: React.ReactNode }) {
  const ink = '#111111';
  const progress = Math.min(1, Math.max(0, 1 - seconds / Math.max(1, total)));
  return (
    <View style={{ backgroundColor: colors.accent, borderRadius: radius.xl, padding: space.lg, marginTop: space.sm }}>
      <View style={{ height: 6, backgroundColor: 'rgba(17,17,17,0.15)', borderRadius: radius.pill, overflow: 'hidden' }}>
        <View style={{ height: 6, width: `${progress * 100}%`, backgroundColor: ink }} />
      </View>
      <View style={{ alignItems: 'center', paddingTop: space.lg, paddingBottom: children ? space.md : space.sm }}>
        <Txt variant="label" color={ink}>
          {label}
        </Txt>
        <Txt style={{ fontSize: 104, fontFamily: fonts.display, color: ink, fontVariant: ['tabular-nums'], lineHeight: 112 }}>{clock(seconds)}</Txt>
      </View>
      {children}
    </View>
  );
}

function ProgressBar({ value, color }: { value: number; color: string }) {
  return (
    <View style={{ height: 6, backgroundColor: colors.surface2, borderRadius: radius.pill, overflow: 'hidden' }}>
      <View style={{ height: 6, width: `${Math.min(100, Math.max(0, value * 100))}%`, backgroundColor: color }} />
    </View>
  );
}

function ItemLines({ items, big, dim }: { items: BlockItem[]; big?: boolean; dim?: boolean }) {
  const t = useT();
  const { exerciseById } = useApp();
  return (
    <View style={{ gap: big ? 6 : 2, alignItems: 'center' }}>
      {items.map((it) => (
        <Txt
          key={it.id}
          style={{ fontSize: big ? 26 : 15, fontWeight: big ? '800' : '600', textAlign: 'center' }}
          color={dim ? colors.muted : colors.text}
        >
          {itemTarget(it, t('run.max'))} {exerciseById(it.exerciseId)?.name ?? '?'}
          {it.weightKg ? <Txt style={{ fontSize: big ? 26 : 15, fontWeight: '800' }} color={colors.accentInk}>{` +${it.weightKg}kg`}</Txt> : null}
          {it.band ? <Txt style={{ fontSize: big ? 18 : 13, fontWeight: '700' }} color={bandById(it.band)?.hex === '#2B2B2B' ? colors.muted : bandById(it.band)?.hex}>{`  ● ${t(`band.${it.band}`)}`}</Txt> : null}
          {it.note ? <Txt style={{ fontSize: big ? 16 : 13 }} color={colors.muted}>{`  (${it.note})`}</Txt> : null}
        </Txt>
      ))}
    </View>
  );
}

function Controls({ running, onToggle, onFinish }: { running: boolean; onToggle: () => void; onFinish: () => void }) {
  const t = useT();
  return (
    <Row style={{ marginTop: space.xl }}>
      <Button label={running ? t('common.pause') : t('common.resume')} variant="secondary" size="lg" onPress={onToggle} flex />
      <Button label={t('run.finishBlock')} variant="ghost" size="lg" onPress={onFinish} flex />
    </Row>
  );
}

// Back / forward one round (or set), for when the athlete missed or forgot to tap.
function StepButtons({ back, forward, onBack, onForward, backDisabled }: { back: string; forward: string; onBack: () => void; onForward: () => void; backDisabled?: boolean }) {
  return (
    <Row style={{ marginTop: space.md }}>
      <Button label={`‹ ${back}`} variant="secondary" flex onPress={onBack} disabled={backDisabled} />
      <Button label={`${forward} ›`} variant="secondary" flex onPress={onForward} />
    </Row>
  );
}

// ---------- EMOM / interval and Tabata ----------

function TimedRunner({ block, onFinish, resume, report }: Props) {
  const t = useT();
  const { settings } = useApp();
  const cues = useCues(settings);
  const c = useClock(100, resume?.ms);
  const segs = useMemo(() => buildTimeline(block, settings.leadInSec), [block, settings.leadInSec]);
  const total = timelineLength(segs);
  const leadIn = settings.leadInSec;

  const tSec = c.elapsedMs / 1000;
  const idx = segmentAt(segs, tSec);
  const finished = idx >= segs.length;
  const seg = segs[Math.min(idx, segs.length - 1)];
  const remaining = finished ? 0 : seg.start + seg.duration - tSec;

  // resumed: already in this segment, so its "round N" cue isn't played again
  const lastIdx = useRef(resume ? idx : -1);
  const lastTick = useRef('');
  const done = useRef(false);
  useReport(report, { ms: c.elapsedMs }, !c.running ? { k: 'pause' } : seg.kind === 'leadin' ? { k: 'leadin' } : { k: seg.kind, n: seg.round });

  useEffect(() => {
    unlockAudio();
    if (!resume) c.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (finished) {
      if (!done.current) {
        done.current = true;
        cues.end();
        onFinish(Math.max(0, Math.round(total - leadIn)));
      }
      return;
    }
    if (idx !== lastIdx.current) {
      const prev = lastIdx.current;
      lastIdx.current = idx;
      if (seg.kind === 'work') {
        if (seg.round === 1 && (prev === -1 || segs[prev]?.kind === 'leadin')) cues.start();
        else cues.round(seg.round);
      } else if (seg.kind === 'rest') {
        cues.rest();
      }
    }
    const whole = Math.ceil(remaining);
    const key = `${idx}:${whole}`;
    const inWindow = seg.kind === 'leadin' ? whole <= Math.min(LEAD_BEEPS, seg.duration) : whole < seg.duration;
    if (key !== lastTick.current && whole > 0 && inWindow) {
      lastTick.current = key;
      if (seg.kind === 'leadin') cues.tick();
      else if (settings.lastBeepsSec > 0 && whole <= settings.lastBeepsSec) cues.tick();
      else if (seg.kind === 'work' && whole === 10 && seg.duration >= 30) cues.say(t('voice.seconds', { n: 10 }));
    }
  });

  if (finished) return <BigClock seconds={0} color={colors.success} label={t('run.blockFinished')} />;

  // Jump to the start of a round's work; past the last round ends the block.
  const goRound = (r: number) => {
    const target = segs.find((s) => s.kind === 'work' && s.round === r);
    c.reset((target ? target.start : total) * 1000, c.running);
  };
  // From a rest, back redoes the round just done; from a round, back goes to the one before.
  const backRound = seg.kind === 'rest' ? seg.round : Math.max(1, seg.round - 1);
  const forwardRound = seg.kind === 'leadin' ? 1 : seg.round + 1;

  const roundItems = itemsForRound(block, Math.max(1, seg.round));
  // No "Next" during the get ready: it would repeat round 1, which already shows as what's coming.
  const nextRound = seg.round + 1;
  const nextItems = seg.kind !== 'leadin' && nextRound <= block.rounds ? itemsForRound(block, nextRound) : [];
  const color = seg.kind === 'work' ? colors.accentInk : seg.kind === 'rest' ? colors.rest : colors.warn;
  const label = seg.kind === 'work' ? t('run.work') : seg.kind === 'rest' ? t('run.rest') : t('run.getReady');
  const workElapsed = Math.max(0, tSec - leadIn);

  return (
    <View>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt variant="small" color={colors.muted}>
          {seg.kind === 'leadin' ? ' ' : t('run.roundOf', { n: seg.round, total: block.rounds })}
        </Txt>
        <Txt variant="small" color={colors.muted}>
          {clock(workElapsed)} / {clock(total - leadIn)}
        </Txt>
      </Row>
      <View style={{ marginTop: space.sm }}>
        <ProgressBar value={workElapsed / Math.max(1, total - leadIn)} color={color} />
      </View>
      <BigClock seconds={remaining} color={color} label={label} />
      {seg.kind !== 'rest' ? <ItemLines items={roundItems} big /> : null}
      {nextItems.length > 0 && (seg.kind !== 'work' || block.perRound === 'rotate') ? (
        <View style={{ marginTop: space.lg, alignItems: 'center', gap: 4 }}>
          <Txt variant="label">{t('run.next')}</Txt>
          <ItemLines items={nextItems} dim />
        </View>
      ) : null}
      {block.rounds > 1 ? (
        <StepButtons
          back={t('common.round')}
          forward={t('common.round')}
          onBack={() => goRound(backRound)}
          onForward={() => goRound(forwardRound)}
          backDisabled={seg.kind === 'leadin'}
        />
      ) : null}
      <Controls running={c.running} onToggle={() => (c.running ? c.pause() : c.start())} onFinish={() => onFinish(Math.round(workElapsed))} />
    </View>
  );
}

// ---------- Sets with rest ----------

function SetsRunner({ block, onFinish, resume, report }: Props) {
  const t = useT();
  const { settings } = useApp();
  const cues = useCues(settings);
  const flat = useMemo(() => flattenSets(block), [block]);
  const [i, setI] = useState(() => resumed(resume, 'i', 0));
  const [mode, setMode] = useState<'leadin' | 'work' | 'rest'>(() => resumed(resume, 'mode', settings.leadInSec > 0 ? 'leadin' : 'work'));
  const [restDur, setRestDur] = useState(() => resumed(resume, 'restDur', 0));
  // How long the set just marked done had run, so going back to it picks its clock up where it stopped.
  const [doneMs, setDoneMs] = useState(() => resumed(resume, 'doneMs', 0));
  const phase = useClock(100, resume?.ms); // current lead-in / set / rest
  const total = useClock(500, resumed(resume, 'total', 0)); // whole block
  const lastTick = useRef('');
  const startedCue = useRef(!!resume && mode !== 'leadin');
  useReport(report, { ms: phase.elapsedMs, total: total.elapsedMs, i, mode, restDur, doneMs }, !phase.running ? { k: 'pause' } : mode === 'leadin' ? { k: 'leadin' } : { k: mode, n: i + 1 });

  useEffect(() => {
    unlockAudio();
    if (resume) return;
    phase.start();
    total.start();
    if (settings.leadInSec === 0) {
      startedCue.current = true;
      cues.start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sec = phase.elapsedMs / 1000;
  const leadRemaining = settings.leadInSec - sec;
  const restRemaining = restDur - sec;

  const finishBlock = () => {
    cues.end();
    onFinish(Math.round(total.elapsedMs / 1000));
  };

  const goWork = (next: number) => {
    setI(next);
    setMode('work');
    phase.reset(0, true);
  };

  useEffect(() => {
    if (mode === 'leadin') {
      if (leadRemaining <= 0) {
        if (!startedCue.current) {
          startedCue.current = true;
          cues.start();
        }
        setMode('work');
        phase.reset(0, true);
        return;
      }
      const whole = Math.ceil(leadRemaining);
      if (`l${whole}` !== lastTick.current && whole <= Math.min(LEAD_BEEPS, settings.leadInSec)) {
        lastTick.current = `l${whole}`;
        cues.tick();
      }
    }
    if (mode === 'rest') {
      if (restRemaining <= 0) {
        cues.round(flat[i + 1]?.index ?? i + 2);
        goWork(i + 1);
        return;
      }
      const whole = Math.ceil(restRemaining);
      if (`r${i}:${whole}` !== lastTick.current && settings.lastBeepsSec > 0 && whole <= settings.lastBeepsSec) {
        lastTick.current = `r${i}:${whole}`;
        cues.tick();
      }
    }
  });

  const current = flat[i];
  if (!current) return null;
  const isLast = i === flat.length - 1;

  const setDone = () => {
    if (isLast) return finishBlock();
    if (current.restSec > 0) {
      cues.rest();
      setDoneMs(phase.elapsedMs);
      setRestDur(current.restSec);
      setMode('rest');
      phase.reset(0, true);
    } else {
      cues.round(current.index + 1);
      goWork(i + 1);
    }
  };

  const togglePause = () => {
    if (phase.running) {
      phase.pause();
      total.pause();
    } else {
      phase.start();
      total.start();
    }
  };

  const header = (
    <Row style={{ justifyContent: 'space-between' }}>
      <Txt variant="small" color={colors.muted}>
        {t('run.setOf', { n: current.index, total: flat.length })}
      </Txt>
      <Txt variant="small" color={colors.muted}>
        {clock(total.elapsedMs / 1000)}
      </Txt>
    </Row>
  );

  if (mode === 'leadin') {
    return (
      <View>
        {header}
        <BigClock seconds={leadRemaining} color={colors.warn} label={t('run.getReady')} />
        <ItemLines items={current.items} big />
      </View>
    );
  }

  if (mode === 'rest') {
    const next = flat[i + 1];
    return (
      <View>
        {header}
        <RestCard seconds={restRemaining} total={restDur} label={t('run.rest')} />
        <View style={{ height: space.lg }} />
        {next ? (
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Txt variant="label">
              {t('run.next')} · {t('run.setOf', { n: next.index, total: flat.length })}
            </Txt>
            <ItemLines items={next.items} dim />
          </View>
        ) : null}
        <Row style={{ marginTop: space.xl }}>
          <Button label={t('run.plus15')} variant="secondary" size="lg" onPress={() => setRestDur((d) => d + 15)} flex />
          <Button
            label={t('run.skipRest')}
            variant="rest"
            size="lg"
            flex
            onPress={() => {
              cues.round(next?.index ?? 0);
              goWork(i + 1);
            }}
          />
        </Row>
        {/* Tapped "set done" by mistake: back to that set, its clock picking up where it stopped. */}
        <Button
          label={`‹ ${t('run.backToSet', { n: current.index })}`}
          variant="ghost"
          size="sm"
          style={{ marginTop: space.md, alignSelf: 'center' }}
          onPress={() => {
            setMode('work');
            phase.reset(doneMs, true);
          }}
        />
      </View>
    );
  }

  return (
    <View>
      {header}
      <View style={{ marginTop: space.sm }}>
        <ProgressBar value={(current.index - 1) / flat.length} color={colors.accentInk} />
      </View>
      <BigClock seconds={sec} color={colors.accentInk} label={t('run.work')} sub={`${t('common.set')} ${current.setInRow}/${current.setsInRow}`} />
      <ItemLines items={current.items} big />
      <Button label={t('run.setDone')} size="lg" style={{ marginTop: space.xl }} onPress={setDone} />
      {flat.length > 1 ? (
        <StepButtons
          back={t('common.set')}
          forward={t('common.set')}
          onBack={() => goWork(i - 1)}
          onForward={() => (isLast ? finishBlock() : goWork(i + 1))}
          backDisabled={i === 0}
        />
      ) : null}
      <Controls running={phase.running} onToggle={togglePause} onFinish={finishBlock} />
    </View>
  );
}

// ---------- Circuit (stopwatch + rounds) ----------

// Seconds counted down before the next round starts, once the athlete says they are ready.
const NEXT_ROUND_COUNTDOWN = 3;

function CircuitRunner({ block, onFinish, resume, report }: Props) {
  const t = useT();
  const { settings } = useApp();
  const cues = useCues(settings);
  const c = useClock(100, resume?.ms);
  const [round, setRound] = useState(() => resumed(resume, 'round', 1));
  // Each finished round's own time; the break between rounds is not counted in it.
  const [roundTimes, setRoundTimes] = useState<number[]>(() => resumed(resume, 'roundTimes', []));
  const [roundStart, setRoundStart] = useState(() => resumed(resume, 'roundStart', 0));
  // 'rest': a round was just finished and we wait for "start next round".
  // 'countdown': 3, 2, 1 before the next round's stopwatch starts.
  const [phase, setPhase] = useState<'work' | 'rest' | 'countdown'>(() => resumed(resume, 'phase', 'work'));
  const [phaseStart, setPhaseStart] = useState(() => resumed(resume, 'phaseStart', 0));
  const lastTick = useRef('');
  const started = useRef(!!resume && resume.ms / 1000 >= settings.leadInSec);
  useReport(report, { ms: c.elapsedMs, round, roundTimes, roundStart, phase, phaseStart }, clockSeg(c.running, c.elapsedMs, settings.leadInSec, phase !== 'work', round));

  useEffect(() => {
    unlockAudio();
    if (!resume) c.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sec = c.elapsedMs / 1000;
  const lead = settings.leadInSec - sec;
  const workSec = Math.max(0, sec - settings.leadInSec);
  const roundSec = workSec - roundStart;
  const countdown = NEXT_ROUND_COUNTDOWN - (workSec - phaseStart);
  const isLast = round >= block.rounds;

  useEffect(() => {
    if (lead > 0) {
      const whole = Math.ceil(lead);
      if (`l${whole}` !== lastTick.current && whole <= Math.min(LEAD_BEEPS, settings.leadInSec)) {
        lastTick.current = `l${whole}`;
        cues.tick();
      }
    } else if (!started.current) {
      started.current = true;
      cues.start();
    } else if (phase === 'countdown') {
      if (countdown > 0) {
        const whole = Math.ceil(countdown);
        if (`r${round}:${whole}` !== lastTick.current) {
          lastTick.current = `r${round}:${whole}`;
          cues.tick();
        }
      } else {
        setPhase('work');
        setRoundStart(workSec);
        cues.round(round);
      }
    }
  });

  const roundDone = () => {
    if (isLast) {
      cues.end();
      onFinish(Math.round(workSec));
      return;
    }
    cues.rest();
    setRoundTimes([...roundTimes, roundSec]);
    setRound(round + 1);
    setPhase('rest');
    setPhaseStart(workSec);
  };

  const startNext = () => {
    unlockAudio();
    if (!c.running) c.start();
    setPhase('countdown');
    setPhaseStart(workSec);
  };

  const lastTime = roundTimes[roundTimes.length - 1] ?? 0;

  return (
    <View>
      {block.rounds > 1 ? <RoundDots total={block.rounds} done={round - 1} /> : null}
      {lead > 0 ? (
        <BigClock seconds={lead} color={colors.warn} label={t('run.getReady')} />
      ) : phase === 'rest' ? (
        <View accessibilityRole="alert" style={{ alignItems: 'center', paddingVertical: space.lg, gap: 6 }}>
          <View style={{ backgroundColor: colors.success, borderRadius: radius.pill, paddingHorizontal: space.lg, paddingVertical: 6 }}>
            <Txt style={{ fontWeight: '800', fontSize: 18 }} color={colors.accentText}>
              {t('run.roundComplete', { n: round - 1 })}
            </Txt>
          </View>
          <Txt style={{ fontSize: 64, fontFamily: fonts.display, fontVariant: ['tabular-nums'] }} color={colors.success}>
            {clock(lastTime)}
          </Txt>
          <Txt variant="small" color={colors.muted}>
            {`${t('run.restTime')} ${clock(workSec - phaseStart)}`}
          </Txt>
          <Txt variant="h2" style={{ textAlign: 'center', marginTop: space.sm }}>
            {t('run.readyNext', { n: round, total: block.rounds })}
          </Txt>
        </View>
      ) : phase === 'countdown' ? (
        <View accessibilityRole="alert" style={{ alignItems: 'center', paddingVertical: space.lg }}>
          <Txt variant="label" color={colors.warn}>
            {t('run.startsIn', { n: round })}
          </Txt>
          <Txt style={{ fontSize: 140, fontFamily: fonts.display, color: colors.warn, fontVariant: ['tabular-nums'], lineHeight: 156 }}>
            {Math.max(1, Math.ceil(countdown))}
          </Txt>
        </View>
      ) : (
        <View>
          {block.rounds > 1 ? (
            <Txt variant="title" color={colors.accentInk} style={{ textAlign: 'center', marginTop: space.md }}>
              {t('run.roundOf', { n: round, total: block.rounds })}
            </Txt>
          ) : null}
          <BigClock
            seconds={roundSec}
            color={colors.accentInk}
            label={t('run.stopwatch')}
            sub={roundTimes.length ? `${t('run.total')} ${clock(workSec)}` : undefined}
          />
        </View>
      )}
      <ItemLines items={block.items} big={block.items.length <= 3} dim={phase !== 'work'} />
      {roundTimes.length ? (
        <Row style={{ justifyContent: 'center', flexWrap: 'wrap', marginTop: space.md }} gap={space.md}>
          {roundTimes.map((time, i) => (
            <Txt key={i} variant="small" color={colors.muted}>
              {`R${i + 1} ${clock(time)}`}
            </Txt>
          ))}
        </Row>
      ) : null}
      {phase === 'rest' ? (
        <>
          <Button label={t('run.startRound', { n: round })} size="lg" style={{ marginTop: space.xl }} onPress={startNext} />
          {/* Tapped "round done" by mistake: back to that round, its stopwatch picking up where it stopped. */}
          <Button
            label={t('run.undoRound')}
            variant="ghost"
            size="sm"
            style={{ marginTop: space.sm, alignSelf: 'center' }}
            onPress={() => {
              setRound(round - 1);
              setRoundTimes(roundTimes.slice(0, -1));
              setRoundStart(workSec - lastTime);
              setPhase('work');
            }}
          />
        </>
      ) : (
        <Button
          label={block.rounds > 1 ? (isLast ? t('run.lastRoundDone') : t('run.roundDoneOf', { n: round, total: block.rounds })) : t('run.roundDone')}
          size="lg"
          style={{ marginTop: space.xl }}
          onPress={roundDone}
          disabled={lead > 0 || phase === 'countdown'}
        />
      )}
      <Controls running={c.running} onToggle={() => (c.running ? c.pause() : c.start())} onFinish={() => onFinish(Math.round(workSec))} />
    </View>
  );
}

// ---------- AMRAP ----------

// Beeps on the last seconds of the time cap, and the clock turns orange for the final stretch.
const AMRAP_FINAL_SEC = 10;

function AmrapRunner({ block, onFinish, resume, report }: Props) {
  const t = useT();
  const { settings } = useApp();
  const cues = useCues(settings);
  const c = useClock(100, resume?.ms);
  const cap = block.capSec ?? DEFAULT_AMRAP_SEC;
  // Time on the clock when each round was finished.
  const [splits, setSplits] = useState<number[]>(() => resumed(resume, 'splits', []));
  const [over, setOver] = useState(() => resumed(resume, 'over', false));
  const [extraReps, setExtraReps] = useState(() => resumed(resume, 'extraReps', 0));
  const lastTick = useRef('');
  const started = useRef(!!resume && resume.ms / 1000 >= settings.leadInSec);
  useReport(report, { ms: c.elapsedMs, splits, over, extraReps }, clockSeg(c.running, c.elapsedMs, settings.leadInSec, false, splits.length + 1, over));

  useEffect(() => {
    unlockAudio();
    if (!resume) c.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sec = c.elapsedMs / 1000;
  const lead = settings.leadInSec - sec;
  const workSec = Math.min(cap, Math.max(0, sec - settings.leadInSec));
  const left = cap - workSec;
  const rounds = splits.length;

  const stop = () => {
    c.pause();
    setOver(true);
  };

  useEffect(() => {
    if (over) return;
    if (lead > 0) {
      const whole = Math.ceil(lead);
      if (`l${whole}` !== lastTick.current && whole <= Math.min(LEAD_BEEPS, settings.leadInSec)) {
        lastTick.current = `l${whole}`;
        cues.tick();
      }
      return;
    }
    if (!started.current) {
      started.current = true;
      cues.start();
    }
    if (left <= 0) {
      cues.end();
      stop();
      return;
    }
    const whole = Math.ceil(left);
    if (whole <= LEAD_BEEPS && `e${whole}` !== lastTick.current) {
      lastTick.current = `e${whole}`;
      cues.tick();
    }
  });

  const addRound = () => {
    if (settings.roundSound) sounds.round(settings.vibration);
    setSplits([...splits, workSec]);
  };

  if (over) {
    return (
      <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.lg }}>
        <Txt variant="title" color={colors.success}>
          {t('run.timeUp')}
        </Txt>
        <Txt style={{ fontSize: 96, fontFamily: fonts.display, lineHeight: 108, fontVariant: ['tabular-nums'] }} color={colors.accentInk}>
          {rounds}
        </Txt>
        <Txt variant="h2">{t('run.amrapRounds', { n: rounds })}</Txt>
        <View style={{ marginTop: space.md }}>
          <NumberField label={t('run.extraReps')} value={extraReps} min={0} max={999} width={80} onChange={(v) => setExtraReps(v ?? 0)} />
        </View>
        <Txt variant="h2" color={colors.accentInk} style={{ marginTop: space.sm }}>
          {t('run.score', { rounds, reps: extraReps })}
        </Txt>
        <Button
          label={t('run.saveScore')}
          size="lg"
          style={{ marginTop: space.lg, alignSelf: 'stretch' }}
          onPress={() => onFinish(Math.round(workSec), { rounds, reps: extraReps, ...roundTimes(splits) })}
        />
      </View>
    );
  }

  const final = lead <= 0 && left <= AMRAP_FINAL_SEC;
  return (
    <View>
      <Txt variant="label" color={colors.muted} style={{ textAlign: 'center' }}>
        {`AMRAP ${capLabel(cap)}`}
      </Txt>
      {lead > 0 ? (
        <BigClock seconds={lead} color={colors.warn} label={t('run.getReady')} />
      ) : (
        <BigClock seconds={left} color={final ? colors.warn : colors.accentInk} label={t('run.timeLeft')} />
      )}
      <View style={{ alignItems: 'center', marginBottom: space.md }}>
        <Txt variant="label" color={colors.muted}>
          {t('run.fullRounds')}
        </Txt>
        <Txt style={{ fontSize: 56, fontFamily: fonts.display, lineHeight: 64, fontVariant: ['tabular-nums'] }}>{rounds}</Txt>
      </View>
      <ItemLines items={block.items} big={block.items.length <= 3} />
      {splits.length ? (
        <Row style={{ justifyContent: 'center', flexWrap: 'wrap', marginTop: space.md }} gap={space.md}>
          {splits.map((end, i) => (
            <Txt key={i} variant="small" color={colors.muted}>
              {`R${i + 1} ${clock(end - (i ? splits[i - 1] : 0))}`}
            </Txt>
          ))}
        </Row>
      ) : null}
      <Button label={t('run.addRound')} size="lg" style={{ marginTop: space.xl, minHeight: 72 }} onPress={addRound} disabled={lead > 0} />
      {rounds > 0 ? (
        <Button label={t('run.undoRound')} variant="ghost" size="sm" style={{ marginTop: space.sm, alignSelf: 'center' }} onPress={() => setSplits(splits.slice(0, -1))} />
      ) : null}
      <Controls running={c.running} onToggle={() => (c.running ? c.pause() : c.start())} onFinish={stop} />
    </View>
  );
}

// ---------- For time ----------

// The stopwatch counts up until the athlete finishes or the time cap is reached.
// Finished: the score is the time. Capped: the score is the rounds and reps done.
function ForTimeRunner({ block, onFinish, resume, report }: Props) {
  const t = useT();
  const { settings } = useApp();
  const cues = useCues(settings);
  const c = useClock(100, resume?.ms);
  const cap = block.capSec ?? DEFAULT_FORTIME_SEC;
  // Time on the clock when each round was finished.
  const [splits, setSplits] = useState<number[]>(() => resumed(resume, 'splits', []));
  const [result, setResult] = useState<{ kind: 'done'; timeSec: number } | { kind: 'capped' } | null>(() => resumed(resume, 'result', null));
  const [reps, setReps] = useState(() => resumed(resume, 'reps', 0));
  const lastTick = useRef('');
  const started = useRef(!!resume && resume.ms / 1000 >= settings.leadInSec);
  useReport(report, { ms: c.elapsedMs, splits, result, reps }, clockSeg(c.running, c.elapsedMs, settings.leadInSec, false, splits.length + 1, result != null));

  useEffect(() => {
    unlockAudio();
    if (!resume) c.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sec = c.elapsedMs / 1000;
  const lead = settings.leadInSec - sec;
  const workSec = Math.min(cap, Math.max(0, sec - settings.leadInSec));
  const left = cap - workSec;
  const multi = block.rounds > 1;
  const round = splits.length + 1;

  const finish = () => {
    c.pause();
    cues.end();
    setResult({ kind: 'done', timeSec: workSec });
  };
  const capped = () => {
    c.pause();
    setResult({ kind: 'capped' });
  };

  useEffect(() => {
    if (result) return;
    if (lead > 0) {
      const whole = Math.ceil(lead);
      if (`l${whole}` !== lastTick.current && whole <= Math.min(LEAD_BEEPS, settings.leadInSec)) {
        lastTick.current = `l${whole}`;
        cues.tick();
      }
      return;
    }
    if (!started.current) {
      started.current = true;
      cues.start();
    }
    if (left <= 0) {
      cues.end();
      capped();
      return;
    }
    const whole = Math.ceil(left);
    if (whole <= LEAD_BEEPS && `e${whole}` !== lastTick.current) {
      lastTick.current = `e${whole}`;
      cues.tick();
    }
  });

  const roundDone = () => {
    if (round >= block.rounds) return finish();
    cues.round(round + 1);
    setSplits([...splits, workSec]);
  };
  // Finished (or ended) by mistake: back to the running clock, unless the time cap is what ended it.
  const back =
    left > 0 ? (
      <Button
        label={`‹ ${t('run.backToBlock')}`}
        variant="ghost"
        size="sm"
        onPress={() => {
          setResult(null);
          c.start();
        }}
      />
    ) : null;

  const splitRow = splits.length ? (
    <Row style={{ justifyContent: 'center', flexWrap: 'wrap', marginTop: space.md }} gap={space.md}>
      {splits.map((end, i) => (
        <Txt key={i} variant="small" color={colors.muted}>
          {`R${i + 1} ${clock(end - (i ? splits[i - 1] : 0))}`}
        </Txt>
      ))}
    </Row>
  ) : null;

  if (result?.kind === 'done') {
    return (
      <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.lg }}>
        <Txt variant="title" color={colors.success}>
          {t('run.yourTime')}
        </Txt>
        <Txt style={{ fontSize: 96, fontFamily: fonts.display, lineHeight: 108, fontVariant: ['tabular-nums'] }} color={colors.accentInk}>
          {clock(result.timeSec)}
        </Txt>
        <Txt variant="small" color={colors.muted}>
          {t('run.cap', { time: capLabel(cap) })}
        </Txt>
        {splitRow}
        <Button
          label={t('run.saveScore')}
          size="lg"
          style={{ marginTop: space.lg, alignSelf: 'stretch' }}
          onPress={() =>
            onFinish(Math.round(result.timeSec), undefined, { timeSec: Math.round(result.timeSec), rounds: block.rounds, ...roundTimes(multi ? [...splits, result.timeSec] : []) })
          }
        />
        {back}
      </View>
    );
  }

  if (result?.kind === 'capped') {
    const rounds = splits.length;
    return (
      <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.lg }}>
        <Txt variant="title" color={colors.warn}>
          {left <= 0 ? t('run.capReached') : t('run.blockFinished')}
        </Txt>
        <Txt style={{ fontSize: 64, fontFamily: fonts.display, lineHeight: 72, fontVariant: ['tabular-nums'] }} color={colors.muted}>
          {clock(workSec)}
        </Txt>
        {multi ? <Txt variant="h2">{t('run.amrapRounds', { n: rounds })}</Txt> : null}
        {splitRow}
        <View style={{ marginTop: space.md }}>
          <NumberField label={multi ? t('run.extraReps') : t('run.repsDone')} value={reps} min={0} max={9999} width={80} onChange={(v) => setReps(v ?? 0)} />
        </View>
        <Txt variant="h2" color={colors.accentInk} style={{ marginTop: space.sm }}>
          {`For time · ${forTimeText(t, { reps, rounds })}`}
        </Txt>
        <Button
          label={t('run.saveScore')}
          size="lg"
          style={{ marginTop: space.lg, alignSelf: 'stretch' }}
          onPress={() => onFinish(Math.round(workSec), undefined, { reps, rounds, ...roundTimes(splits) })}
        />
        {back}
      </View>
    );
  }

  const final = lead <= 0 && left <= AMRAP_FINAL_SEC;
  return (
    <View>
      {multi ? <RoundDots total={block.rounds} done={splits.length} /> : null}
      <Txt variant="label" color={colors.muted} style={{ textAlign: 'center', marginTop: multi ? space.md : 0 }}>
        {`For time · ${t('run.cap', { time: capLabel(cap) })}`}
      </Txt>
      {lead > 0 ? (
        <BigClock seconds={lead} color={colors.warn} label={t('run.getReady')} />
      ) : (
        <BigClock seconds={workSec} color={final ? colors.warn : colors.accentInk} label={t('run.stopwatch')} sub={t('run.capIn', { time: clock(left) })} />
      )}
      <ItemLines items={block.items} big={block.items.length <= 3} />
      {splitRow}
      {multi && round < block.rounds ? (
        <Button
          label={t('run.roundDoneOf', { n: round, total: block.rounds })}
          size="lg"
          style={{ marginTop: space.xl }}
          onPress={roundDone}
          disabled={lead > 0}
        />
      ) : (
        <Button label={`🏁 ${t('run.finished')}`} size="lg" style={{ marginTop: space.xl, minHeight: 72 }} onPress={finish} disabled={lead > 0} />
      )}
      {splits.length ? (
        <Button
          label={t('run.undoRound')}
          variant="ghost"
          size="sm"
          style={{ marginTop: space.sm, alignSelf: 'center' }}
          onPress={() => setSplits(splits.slice(0, -1))}
        />
      ) : null}
      <Controls running={c.running} onToggle={() => (c.running ? c.pause() : c.start())} onFinish={capped} />
    </View>
  );
}

// One dot per round: done rounds filled with a check, the current one outlined.
function RoundDots({ total, done }: { total: number; done: number }) {
  return (
    <Row style={{ justifyContent: 'center', flexWrap: 'wrap' }} gap={space.sm}>
      {Array.from({ length: total }, (_, i) => {
        const isDone = i < done;
        const current = i === done;
        return (
          <View
            key={i}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 2,
              borderColor: isDone ? colors.success : current ? colors.accent : colors.border,
              backgroundColor: isDone ? colors.success : 'transparent',
            }}
          >
            <Txt style={{ fontWeight: '800', fontSize: 15 }} color={isDone ? colors.accentText : current ? colors.accent : colors.faint}>
              {isDone ? '✓' : i + 1}
            </Txt>
          </View>
        );
      })}
    </Row>
  );
}

/** Each round's time from the clock times when rounds ended (nothing when there are none). */
function roundTimes(ends: number[]): { roundSec?: number[] } {
  if (!ends.length) return {};
  return { roundSec: ends.map((end, i) => Math.round(end - (i ? ends[i - 1] : 0))) };
}
