// Workout mode: runs a routine block by block.
// ready -> running -> review (Done / Repeat / Skip / Finish) -> break -> ready ... -> summary
// Progress is saved on the device as it goes: leaving with the back button keeps it, and Home offers to continue.
// Any block can be edited mid-workout (✎): the running one pauses while it's edited and carries on from the same point.
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { BlockEditor } from '../components/BlockEditor';
import { BlockFeedback } from '../components/BlockFeedback';
import { BlockRunner } from '../components/BlockRunner';
import { LogoMark } from '../components/Logo';
import { Badge, Button, Card, NumberField, Row, Screen, ToggleRow, Txt } from '../components/ui';
import { useT } from '../i18n';
import { type ActiveWorkout, clearActiveWorkout, type RunState, saveActiveWorkout, type SavedPhase } from '../lib/activeWorkout';
import { defaultEntries, flattenSets, forTimeText, totalReps } from '../lib/blocks';
import { confirm } from '../lib/confirm';
import { sounds, unlockAudio } from '../lib/sound';
import { type Mark, nextMarks, type Seg } from '../lib/timeline';
import { exportToGoogle } from '../lib/workoutHeart';
import { clock, uid } from '../lib/util';
import { useNav } from '../navigation';
import { useApp } from '../store/AppStore';
import { useAuth } from '../store/Auth';
import { colors, radius, space } from '../theme';
import type { AmrapScore, Block, BlockLog, ForTimeScore, LogEntry, Routine, Workout } from '../types';
import { BlockSummary } from './RoutinesScreen';

type Phase =
  | { kind: 'ready'; afterBreak?: boolean }
  | { kind: 'running'; run: number }
  | { kind: 'review'; durationSec: number }
  | { kind: 'pickBreak'; nextIndex: number }
  | { kind: 'break'; nextIndex: number; seconds: number }
  | { kind: 'summary' };

// Keeps the screen on while a workout or timer runs.
// On the web (iPhone Safari above all) the browser drops the wake lock every time the page is hidden:
// the phone locking, unlocking with Face ID, a notification pulled down, another app. So it's asked for
// again whenever the page comes back, and on the next tap if the browser refused it (Safari can want a tap).
export function useKeepAwake(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    if (Platform.OS !== 'web') {
      activateKeepAwakeAsync('sadbarz-workout').catch(() => {});
      return () => {
        // may reject if the lock never activated
        Promise.resolve()
          .then(() => deactivateKeepAwake('sadbarz-workout'))
          .catch(() => {});
      };
    }
    type Sentinel = { released: boolean; release: () => Promise<void> };
    const wakeLock = typeof navigator !== 'undefined' ? (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<Sentinel> } }).wakeLock : undefined;
    if (!wakeLock || typeof document === 'undefined') return;
    let lock: Sentinel | null = null;
    let asking = false;
    let stopped = false;
    const request = () => {
      if (stopped || asking || (lock && !lock.released) || document.visibilityState !== 'visible') return;
      asking = true;
      wakeLock
        .request('screen')
        .then((l) => {
          asking = false;
          if (stopped) l.release().catch(() => {});
          else lock = l;
        })
        .catch(() => {
          asking = false;
        });
    };
    request();
    document.addEventListener('visibilitychange', request);
    window.addEventListener('focus', request);
    document.addEventListener('pointerdown', request, true);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', request);
      window.removeEventListener('focus', request);
      document.removeEventListener('pointerdown', request, true);
      lock?.release().catch(() => {});
    };
  }, [enabled]);
}

// The saved phase back as a live one: a block that was running comes back as run 1.
const RESUMED_RUN = 1;
function restorePhase(p: SavedPhase): Phase {
  return p.kind === 'running' ? { kind: 'running', run: RESUMED_RUN } : p;
}

// The running block's position, made to fit the block after an edit. A block whose format
// changed can't carry on from where it was, so it starts over (undefined).
function fitRun(before: Block, after: Block, s: RunState | undefined): RunState | undefined {
  if (!s || before.format !== after.format) return undefined;
  if (after.format === 'sets') {
    const last = Math.max(0, flattenSets(after).length - 1);
    const i = Number(s.i ?? 0);
    return i > last ? { ...s, i: last, mode: 'work', ms: 0 } : s;
  }
  if (after.format === 'circuit') return { ...s, round: Math.min(Number(s.round ?? 1), after.rounds) };
  return s;
}

export function WorkoutScreen({ routineId, routine: given, resume }: { routineId: string; routine?: Routine; resume?: ActiveWorkout }) {
  const t = useT();
  const nav = useNav();
  const { routines, settings, saveWorkout, saveRoutine } = useApp();
  const { user } = useAuth();
  // This workout's own copy: blocks edited mid-workout change it (and the saved routine only if asked).
  const [routine, setRoutine] = useState<Routine | undefined>(() => resume?.routine ?? given ?? routines.find((r) => r.id === routineId));
  const blocks = routine?.blocks ?? [];

  const [index, setIndex] = useState(resume?.index ?? 0);
  const [phase, setPhase] = useState<Phase>(() => (resume ? restorePhase(resume.phase) : { kind: 'ready' }));
  const [logs, setLogs] = useState<BlockLog[]>(resume?.logs ?? []);
  const [entries, setEntries] = useState<LogEntry[]>(resume?.entries ?? []);
  const [score, setScore] = useState<AmrapScore | undefined>(resume?.score);
  const [forTime, setForTime] = useState<ForTimeScore | undefined>(resume?.forTime);
  const startedAt = useRef(resume?.startedAt ?? Date.now());
  const runCount = useRef(resume?.phase.kind === 'running' ? RESUMED_RUN : 0);
  // The run that picks up from a saved position (a resumed workout, or after an edit), and that position.
  const resumeRun = useRef<{ run: number; state: RunState } | null>(
    resume?.phase.kind === 'running' && resume.run ? { run: RESUMED_RUN, state: resume.run } : null,
  );
  // When each block, set and rest happened (see lib/timeline). Picked up after the app was closed, that gap
  // is marked idle from when the workout was last saved.
  const marks = useRef<Mark[]>(resume ? nextMarks(resume.timeline ?? [], resume.startedAt, resume.savedAt, { k: 'idle' }) : []);
  const mark = (seg: Seg, b?: number) => {
    marks.current = nextMarks(marks.current, startedAt.current, Date.now(), seg, b);
  };
  // A block being edited mid-workout: the block as it was, and the draft.
  const [editing, setEditing] = useState<{ before: Block; draft: Block } | null>(null);
  const [alsoRoutine, setAlsoRoutine] = useState(false);

  useKeepAwake(settings.keepAwake);

  // ---- the rest clock ----
  // Kept here, by wall-clock time, not inside the rest screen: editing a block during the rest takes that
  // screen away, and the rest has to keep counting (and end) while the block is edited.
  const [rest, setRest] = useState<RestClock | null>(null);
  const restFired = useRef(false);
  const restBeep = useRef('');
  const [, restTick] = useState(0);
  const resting = phase.kind === 'break' && !!rest;
  const restLeft = rest ? Math.max(0, (rest.endsAt != null ? rest.endsAt - Date.now() : rest.leftMs) / 1000) : 0;
  useEffect(() => {
    if (!resting || rest?.endsAt == null) return;
    const id = setInterval(() => restTick((x) => x + 1), 100);
    return () => clearInterval(id);
  }, [resting, rest?.endsAt]);

  // ---- saving progress ----
  // The running block's position, as its runner last reported it.
  const run = useRef<RunState | undefined>(resume?.run);
  // Finished or thrown away: nothing more to save.
  const closed = useRef(false);
  const snapshot = (): ActiveWorkout | null => {
    if (!routine) return null;
    // Nothing done yet: choosing where to start isn't progress worth keeping.
    if (!resume && logs.length === 0 && phase.kind === 'ready') return null;
    const saved: SavedPhase =
      phase.kind === 'running' ? { kind: 'running' } : phase.kind === 'break' ? { kind: 'ready', afterBreak: true } : phase;
    return {
      userId: user?.id ?? null,
      routine,
      index,
      phase: saved,
      logs,
      entries,
      score,
      forTime,
      run: phase.kind === 'running' ? run.current : undefined,
      timeline: marks.current,
      startedAt: startedAt.current,
      savedAt: Date.now(),
    };
  };
  const save = useRef(() => {});
  save.current = () => {
    if (closed.current) return;
    const s = snapshot();
    if (s) saveActiveWorkout(s);
  };
  const close = () => {
    closed.current = true;
    clearActiveWorkout();
  };
  useEffect(() => save.current(), [index, phase, logs, entries, score, forTime]);
  // Outside a running block (its runner reports its own parts): the rest between blocks, or idle.
  const breakPaused = rest?.endsAt == null;
  useEffect(() => {
    if (phase.kind === 'running') return;
    mark(phase.kind === 'break' && rest ? { k: breakPaused ? 'pause' : 'rest' } : { k: 'idle' });
  });
  useEffect(() => {
    // the running clock moves without a re-render here, so save it every few seconds, and when the page goes away
    const id = setInterval(() => save.current(), 2000);
    const onHide = () => save.current();
    const doc = typeof document !== 'undefined' ? document : null;
    const onVisibility = () => doc?.visibilityState === 'hidden' && onHide();
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', onHide);
    doc?.addEventListener?.('visibilitychange', onVisibility);
    return () => {
      clearInterval(id);
      if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('pagehide', onHide);
      doc?.removeEventListener?.('visibilitychange', onVisibility);
      save.current();
    };
  }, []);

  const block = blocks[index];

  const statusOf = (b: Block) => {
    const mine = logs.filter((l) => l.blockId === b.id);
    if (mine.some((l) => l.status === 'done')) return 'done' as const;
    if (mine.some((l) => l.status === 'skipped')) return 'skipped' as const;
    return 'todo' as const;
  };

  const startBlock = () => {
    unlockAudio();
    runCount.current += 1;
    setPhase({ kind: 'running', run: runCount.current });
  };

  const addLog = (status: BlockLog['status'], durationSec: number, e: LogEntry[]) => {
    if (!block) return logs;
    const log: BlockLog = { blockId: block.id, title: block.title || '', format: block.format, status, durationSec, entries: e };
    if (score && status === 'done') log.score = score;
    if (forTime && status === 'done') log.forTime = forTime;
    const next = [...logs, log];
    setLogs(next);
    return next;
  };

  // Feedback on the block just finished (rest screens and the summary): edits the last log.
  const lastLog = logs[logs.length - 1];
  const feedback =
    lastLog && lastLog.status === 'done' ? (
      <BlockFeedback
        key={logs.length}
        log={lastLog}
        onChange={(patch) => setLogs((ls) => ls.map((l, i) => (i === ls.length - 1 ? { ...l, ...patch } : l)))}
      />
    ) : null;

  // The next block with nothing logged, from `from` on, then any left before it (the athlete may have started mid-routine).
  const nextToDo = (from: number, done: BlockLog[]) => {
    const todo = (i: number) => !done.some((l) => l.blockId === blocks[i].id);
    for (let i = from; i < blocks.length; i++) if (todo(i)) return i;
    for (let i = 0; i < Math.min(from, blocks.length); i++) if (todo(i)) return i;
    return blocks.length;
  };

  // After a block: go to a break (or straight on), or the summary if nothing is left.
  // Repeating passes the same index; otherwise it moves to the next block not done yet.
  const afterBlock = (requested: number, withBreak: boolean, done: BlockLog[]) => {
    const nextIndex = requested === index ? index : nextToDo(requested, done);
    if (nextIndex >= blocks.length) {
      setPhase({ kind: 'summary' });
      return;
    }
    if (!withBreak) {
      setIndex(nextIndex);
      setPhase({ kind: 'ready' });
      return;
    }
    if (settings.breakMode === 'fixed') startBreak(nextIndex, settings.fixedBreakSec);
    else setPhase({ kind: 'pickBreak', nextIndex });
  };

  const startBreak = (nextIndex: number, seconds: number) => {
    unlockAudio();
    setIndex(nextIndex);
    if (seconds <= 0) {
      setPhase({ kind: 'ready' });
      return;
    }
    restFired.current = false;
    restBeep.current = '';
    setRest({ total: seconds, endsAt: Date.now() + seconds * 1000, leftMs: seconds * 1000 });
    setPhase({ kind: 'break', nextIndex, seconds });
  };

  const breakOver = () => {
    if (settings.autoStartNext) startBlock();
    else setPhase({ kind: 'ready', afterBreak: true });
  };

  // Beeps in the last seconds, and the end: the next block (or its Start screen). If the rest ends while a block
  // is being edited, it waits on the Start screen when the editor closes, so nothing starts behind the editor.
  useEffect(() => {
    if (!resting) return;
    if (restLeft <= 0) {
      if (restFired.current) return;
      restFired.current = true;
      if (settings.endSound) sounds.end(settings.vibration);
      if (!editing) breakOver();
      return;
    }
    const whole = Math.ceil(restLeft);
    if (settings.lastBeepsSec > 0 && whole <= settings.lastBeepsSec && `${whole}` !== restBeep.current) {
      restBeep.current = `${whole}`;
      sounds.tick(settings.vibration);
    }
  });
  const restControls = {
    plus15: () => setRest((r) => (r ? { total: r.total + 15, endsAt: r.endsAt != null ? r.endsAt + 15000 : null, leftMs: r.leftMs + 15000 } : r)),
    toggle: () =>
      setRest((r) => {
        if (!r) return r;
        if (r.endsAt != null) return { ...r, endsAt: null, leftMs: Math.max(0, r.endsAt - Date.now()) };
        return { ...r, endsAt: Date.now() + r.leftMs };
      }),
    skip: () => {
      restFired.current = true;
      breakOver();
    },
  };

  const finishWorkout = (finalLogs: BlockLog[]) => {
    if (!routine) return;
    close();
    if (finalLogs.length === 0) {
      nav.pop();
      return;
    }
    const w: Workout = {
      id: uid('wo'),
      routineId: routine.id,
      routineName: routine.name,
      totalBlocks: blocks.length,
      startedAt: startedAt.current,
      finishedAt: Date.now(),
      blocks: finalLogs,
    };
    if (marks.current.length > 0) w.timeline = marks.current;
    saveWorkout(w);
    // Pro with a watch: a copy in Google Health too, as a Calisthenics session (in the background; without
    // internet it waits on the phone and goes when the connection is back).
    if (user?.plan === 'pro') exportToGoogle(w, user.id);
    nav.reset('history');
  };

  // Leaving keeps the progress (saved as it goes); Home and the routine offer to continue.
  const exit = () => {
    if (phase.kind === 'summary') return finishWorkout(logs);
    save.current();
    nav.pop();
  };

  if (!routine || !block) {
    return (
      <Screen title="" onBack={nav.pop}>
        <Txt color={colors.muted}>—</Txt>
      </Screen>
    );
  }

  const title = t('run.blockOf', { n: index + 1, total: blocks.length });

  // ---- editing a block mid-workout ----
  const editBlock = (b: Block) => setEditing({ before: b, draft: b });
  const editButton = (b: Block) => <Button label={`✎ ${t('common.edit')}`} variant="ghost" size="sm" onPress={() => editBlock(b)} />;
  // The runner was taken off screen while editing: put it back where it was, paused.
  const backToRun = (before: Block, after: Block) => {
    if (phase.kind !== 'running' || before.id !== block.id) return;
    const s = fitRun(before, after, run.current);
    if (!s) {
      setPhase({ kind: 'ready' });
      return;
    }
    runCount.current += 1;
    resumeRun.current = { run: runCount.current, state: s };
    run.current = s;
    setPhase({ kind: 'running', run: runCount.current });
  };
  // The rest ran out while the editor was open: wait on the Start screen.
  const restOverWhileEditing = () => {
    if (phase.kind === 'break' && restFired.current) setPhase({ kind: 'ready', afterBreak: true });
  };
  const cancelEdit = () => {
    if (!editing) return;
    setEditing(null);
    backToRun(editing.before, editing.before);
    restOverWhileEditing();
  };
  const saveEdit = () => {
    if (!editing) return;
    const b = editing.draft;
    const swap = (r: Routine): Routine => ({ ...r, blocks: r.blocks.map((x) => (x.id === b.id ? b : x)) });
    setRoutine(swap(routine));
    const saved = routines.find((r) => r.id === routine.id);
    if (alsoRoutine && saved) saveRoutine(swap(saved));
    setEditing(null);
    backToRun(editing.before, b);
    restOverWhileEditing();
  };
  if (editing) {
    const saved = routines.some((r) => r.id === routine.id && r.blocks.some((x) => x.id === editing.draft.id));
    const runningThis = phase.kind === 'running' && editing.before.id === block.id;
    return (
      <Screen
        title={t('run.editBlock')}
        onBack={cancelEdit}
        footer={
          <Row>
            <Button label={t('common.cancel')} variant="ghost" flex onPress={cancelEdit} />
            <Button label={runningThis ? t('run.saveAndContinue') : t('common.save')} flex onPress={saveEdit} />
          </Row>
        }
      >
        {resting ? (
          <Card style={{ borderColor: colors.rest, marginBottom: space.md }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt variant="label" color={colors.rest}>
                {restLeft > 0 ? t('run.rest') : t('run.breakOver')}
              </Txt>
              <Txt style={{ fontSize: 28, fontWeight: '900', color: colors.rest, fontVariant: ['tabular-nums'] }}>{clock(restLeft)}</Txt>
            </Row>
          </Card>
        ) : null}
        <Txt variant="small" color={colors.muted} style={{ marginBottom: space.md }}>
          {runningThis ? t('run.editPaused') : resting ? t('run.editDuringRest') : t('run.editHint')}
        </Txt>
        <BlockEditor block={editing.draft} onChange={(draft) => setEditing((e) => (e ? { ...e, draft } : e))} />
        {saved ? (
          <View style={{ marginTop: space.lg }}>
            <ToggleRow label={t('run.alsoRoutine')} value={alsoRoutine} onChange={setAlsoRoutine} />
          </View>
        ) : null}
      </Screen>
    );
  }

  // ---- running ----
  if (phase.kind === 'running') {
    return (
      <Screen title={block.title || title} onBack={exit} right={editButton(block)}>
        <Txt variant="small" color={colors.muted} style={{ textAlign: 'center', marginBottom: space.sm }}>
          {routine.name} · {title}
        </Txt>
        <BlockRunner
          key={phase.run}
          block={block}
          resume={resumeRun.current?.run === phase.run ? resumeRun.current.state : undefined}
          report={(s, seg) => {
            run.current = s;
            // the block becomes the next log, whether it ends up done or skipped
            mark(seg, logs.length);
          }}
          onFinish={(durationSec, amrap, ft) => {
            setEntries(defaultEntries(block, amrap?.rounds ?? (ft && ft.timeSec == null ? ft.rounds : undefined)));
            setScore(amrap);
            setForTime(ft);
            setPhase({ kind: 'review', durationSec });
          }}
        />
      </Screen>
    );
  }

  // ---- review: Done / Repeat / Skip / Finish ----
  // Blocks the athlete ends with a tap (a set, a round, "finished") can be reopened where they were, paused,
  // when that tap was a mistake. Timed blocks end with their clock, so there is nothing to go back to.
  const canGoBack = ['sets', 'circuit', 'fortime'].includes(block.format) && !!run.current;
  const backToBlock = () => {
    if (!run.current) return;
    runCount.current += 1;
    resumeRun.current = { run: runCount.current, state: run.current };
    setPhase({ kind: 'running', run: runCount.current });
  };
  if (phase.kind === 'review') {
    return (
      <Screen title={t('run.blockFinished')} onBack={exit}>
        <Card style={{ borderColor: colors.success }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="h2">{block.title || title}</Txt>
            <Txt color={colors.muted}>{clock(phase.durationSec)}</Txt>
          </Row>
          <Txt variant="label" style={{ marginTop: space.lg, marginBottom: space.sm }}>
            {t('run.checkWhatYouDid')}
          </Txt>
          {score ? (
            <Txt variant="h2" color={colors.accent} style={{ marginBottom: space.sm }}>
              {`AMRAP · ${t('run.score', { rounds: score.rounds, reps: score.reps })}`}
            </Txt>
          ) : null}
          {forTime ? (
            <Txt variant="h2" color={colors.accent} style={{ marginBottom: space.sm }}>
              {`For time · ${forTimeText(t, forTime)}`}
            </Txt>
          ) : null}
          <EntryEditor entries={entries} onChange={setEntries} sets={block.format === 'sets'} />
        </Card>

        <Txt variant="label" style={{ marginTop: space.xl, marginBottom: space.sm }}>
          {t('run.whatNow')}
        </Txt>
        <View style={{ gap: space.sm }}>
          <Button
            label={`✓ ${t('run.markDone')}`}
            size="lg"
            onPress={() => {
              afterBlock(index + 1, true, addLog('done', phase.durationSec, entries));
            }}
          />
          <Row>
            <Button
              label={`↻ ${t('run.repeat')}`}
              variant="secondary"
              flex
              onPress={() => {
                afterBlock(index, true, addLog('done', phase.durationSec, entries));
              }}
            />
            <Button
              label={`⤼ ${t('run.skip')}`}
              variant="secondary"
              flex
              onPress={() => {
                afterBlock(index + 1, false, addLog('skipped', phase.durationSec, []));
              }}
            />
          </Row>
          <Button
            label={t('run.finishWorkout')}
            variant="ghost"
            onPress={() => {
              addLog('done', phase.durationSec, entries);
              setPhase({ kind: 'summary' });
            }}
          />
          {canGoBack ? <Button label={`‹ ${t('run.backToBlock')}`} variant="ghost" size="sm" onPress={backToBlock} /> : null}
        </View>
      </Screen>
    );
  }

  // ---- pick a break: 1, 2, 3, 5 min (+ the routine's own rest) ----
  if (phase.kind === 'pickBreak') {
    const suggested = blocks[index]?.restAfterSec;
    const options = Array.from(new Set([60, 120, 180, 300, ...(suggested ? [suggested] : [])])).sort((a, b) => a - b);
    const next = blocks[phase.nextIndex];
    return (
      <Screen title={t('run.breakTitle')} onBack={exit}>
        <View style={{ gap: space.sm }}>
          {options.map((s) => {
            const isSuggested = s === suggested;
            return (
              <Button
                key={s}
                label={`${s % 60 === 0 ? `${s / 60} ${t('common.min')}` : clock(s)}${isSuggested ? `  ·  ${t('run.routineRest')}` : ''}`}
                variant={isSuggested ? 'rest' : 'secondary'}
                size="lg"
                onPress={() => startBreak(phase.nextIndex, s)}
              />
            );
          })}
          <Button label={t('run.skipBreak')} variant="ghost" onPress={() => startBreak(phase.nextIndex, 0)} />
        </View>
        {feedback ? <View style={{ marginTop: space.xl }}>{feedback}</View> : null}
        {next ? (
          <Card style={{ marginTop: space.xl }}>
            <Row style={{ justifyContent: 'space-between', marginBottom: space.sm }}>
              <Txt variant="label">{t('run.upNext')}</Txt>
              {editButton(next)}
            </Row>
            <BlockSummary block={next} />
          </Card>
        ) : null}
      </Screen>
    );
  }

  // ---- break countdown ----
  if (phase.kind === 'break') {
    return (
      <Screen title={t('run.rest')} onBack={exit}>
        {rest ? <BreakCountdown left={restLeft} total={rest.total} running={rest.endsAt != null} {...restControls} /> : null}
        {feedback ? <View style={{ marginTop: space.lg }}>{feedback}</View> : null}
        <Card style={{ marginTop: space.lg }}>
          <Row style={{ justifyContent: 'space-between', marginBottom: space.sm }}>
            <Txt variant="label">
              {t('run.upNext')} · {title}
            </Txt>
            {editButton(block)}
          </Row>
          <BlockSummary block={block} />
        </Card>
      </Screen>
    );
  }

  // ---- summary ----
  if (phase.kind === 'summary') {
    const done = logs.filter((l) => l.status === 'done');
    const reps = done.reduce((s, l) => s + totalReps(l.entries), 0);
    const minutes = (Date.now() - startedAt.current) / 1000;
    return (
      <Screen
        title={t('run.summary')}
        footer={
          <Row>
            <Button
              label={t('run.discard')}
              variant="ghost"
              flex
              onPress={() =>
                confirm(
                  t('common.confirmDelete'),
                  () => {
                    close();
                    nav.pop();
                  },
                  t('run.discard'),
                  t('common.cancel'),
                )
              }
            />
            <Button label={t('run.saveWorkout')} flex onPress={() => finishWorkout(logs)} />
          </Row>
        }
      >
        <View style={{ alignItems: 'center', marginBottom: space.md }}>
          <LogoMark size={80} />
        </View>
        <Txt variant="title" style={{ textAlign: 'center' }}>
          {routine.name}
        </Txt>
        <Row style={{ justifyContent: 'space-around', marginTop: space.xl }}>
          <Stat label={t('run.totalTime')} value={clock(minutes)} />
          <Stat label={t('run.blocksDone')} value={`${new Set(done.map((l) => l.blockId)).size}/${blocks.length}`} />
          <Stat label={t('run.totalReps')} value={String(reps)} />
        </Row>
        <View style={{ gap: space.sm, marginTop: space.xl }}>
          {blocks.map((b, i) => (
            <BlockStatusRow key={b.id} index={i} title={b.title || b.format.toUpperCase()} status={statusOf(b)} />
          ))}
        </View>
        {feedback ? <View style={{ marginTop: space.xl }}>{feedback}</View> : null}
      </Screen>
    );
  }

  // ---- ready: waiting for Start ----
  return (
    <Screen
      title={routine.name}
      onBack={exit}
      footer={
        <View style={{ gap: space.sm }}>
          <Button label={`▶ ${t('common.start')}`} size="lg" onPress={startBlock} />
          <Row>
            <Button
              label={`⤼ ${t('run.skip')}`}
              variant="ghost"
              flex
              onPress={() => {
                afterBlock(index + 1, false, addLog('skipped', 0, []));
              }}
            />
            <Button label={t('run.finishWorkout')} variant="ghost" flex onPress={() => setPhase({ kind: 'summary' })} />
          </Row>
        </View>
      }
    >
      {phase.afterBreak ? (
        <Card style={{ borderColor: colors.rest, marginBottom: space.lg, alignItems: 'center' }}>
          <Txt variant="h2" color={colors.rest}>
            {t('run.breakOver')}
          </Txt>
        </Card>
      ) : null}
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt variant="label">{title}</Txt>
        {editButton(block)}
      </Row>
      <Card style={{ marginTop: space.sm, borderColor: colors.accent }}>
        <BlockSummary block={block} />
      </Card>
      <Txt variant="small" color={colors.muted} style={{ textAlign: 'center', marginTop: space.md }}>
        {t('run.tapToStart')}
      </Txt>
      <View style={{ gap: space.sm, marginTop: space.xl }}>
        {blocks.map((b, i) => (
          <BlockStatusRow
            key={b.id}
            index={i}
            title={b.title || b.format.toUpperCase()}
            status={statusOf(b)}
            current={i === index}
            // Tap a block to start from it instead.
            onPress={() => {
              setIndex(i);
              setPhase({ kind: 'ready' });
            }}
          />
        ))}
      </View>
    </Screen>
  );
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <Txt variant="title" color={colors.accent}>
        {value}
      </Txt>
      <Txt variant="small" color={colors.muted}>
        {label}
      </Txt>
    </View>
  );
}

export function BlockStatusRow({
  title,
  index,
  status,
  current,
  onPress,
}: {
  title: string;
  index: number;
  status: 'done' | 'skipped' | 'todo';
  current?: boolean;
  onPress?: () => void;
}) {
  const t = useT();
  const color = status === 'done' ? colors.success : status === 'skipped' ? colors.warn : colors.surface2;
  const textColor = status === 'todo' ? colors.muted : colors.accentText;
  const row = (
    <Row
      style={{
        justifyContent: 'space-between',
        padding: space.md,
        borderRadius: radius.md,
        backgroundColor: current ? colors.surface2 : colors.surface,
        borderWidth: 1,
        borderColor: current ? colors.accent : colors.border,
      }}
    >
      <Txt numberOfLines={1} style={{ flex: 1 }}>
        {index + 1}. {title}
      </Txt>
      <Badge label={t(`run.status.${status}`)} color={color} textColor={textColor} />
    </Row>
  );
  if (!onPress) return row;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: current }}>
      {row}
    </Pressable>
  );
}

function EntryEditor({ entries, onChange, sets }: { entries: LogEntry[]; onChange: (e: LogEntry[]) => void; sets: boolean }) {
  const t = useT();
  const { exerciseById } = useApp();
  const update = (i: number, patch: Partial<LogEntry>) => onChange(entries.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  return (
    <View style={{ gap: space.md }}>
      {entries.map((e, i) => {
        const ex = exerciseById(e.exerciseId);
        return (
          <View key={i} style={{ gap: 6, paddingBottom: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Txt style={{ fontWeight: '700' }}>
              {ex?.name ?? '?'}
              {e.band ? <Txt color={colors.muted} style={{ fontWeight: '400' }}>{` · ${t(`band.${e.band}`).toLowerCase()}`}</Txt> : null}
            </Txt>
            <Row gap={space.md} style={{ flexWrap: 'wrap' }}>
              <NumberField label={sets ? t('run.setsDone') : t('run.roundsDone')} value={e.rounds} width={44} onChange={(v) => update(i, { rounds: v ?? 0 })} />
              {ex?.kind === 'reps' ? <NumberField label={t('block.reps')} value={e.reps} width={48} allowEmpty onChange={(v) => update(i, { reps: v })} /> : null}
              {ex?.kind === 'hold' || e.seconds != null ? (
                <NumberField label={t('block.seconds')} value={e.seconds} width={48} allowEmpty step={5} onChange={(v) => update(i, { seconds: v })} />
              ) : null}
              {ex?.kind === 'distance' ? <NumberField label={t('block.meters')} value={e.meters} width={56} allowEmpty step={50} onChange={(v) => update(i, { meters: v })} /> : null}
              {ex?.kind === 'calories' ? <NumberField label={t('block.calories')} value={e.calories} width={48} allowEmpty onChange={(v) => update(i, { calories: v })} /> : null}
              <NumberField label={t('block.weight')} value={e.weightKg} width={44} allowEmpty step={5} onChange={(v) => update(i, { weightKg: v || undefined })} />
            </Row>
          </View>
        );
      })}
    </View>
  );
}

// The rest clock: the time is kept by the workout screen (see `rest` there), this only shows it.
type RestClock = { total: number; endsAt: number | null; leftMs: number };

function BreakCountdown({ left, total, running, plus15, toggle, skip }: { left: number; total: number; running: boolean; plus15: () => void; toggle: () => void; skip: () => void }) {
  const t = useT();
  const progress = Math.max(0, Math.min(1, 1 - left / Math.max(1, total)));
  return (
    <View>
      <View style={{ height: 6, backgroundColor: colors.surface2, borderRadius: radius.pill, overflow: 'hidden' }}>
        <View style={{ height: 6, width: `${progress * 100}%`, backgroundColor: colors.rest }} />
      </View>
      <View style={{ alignItems: 'center', paddingVertical: space.lg }}>
        <Txt variant="label" color={colors.rest}>
          {t('run.rest')}
        </Txt>
        <Txt style={{ fontSize: 96, fontWeight: '900', color: colors.rest, lineHeight: 108, fontVariant: ['tabular-nums'] }}>{clock(left)}</Txt>
      </View>
      <Row>
        <Button label={t('run.plus15')} variant="secondary" size="lg" flex onPress={plus15} />
        <Button label={running ? t('common.pause') : t('common.resume')} variant="secondary" size="lg" flex onPress={toggle} />
        <Button label={t('run.skipRest')} variant="rest" size="lg" flex onPress={skip} />
      </Row>
    </View>
  );
}
