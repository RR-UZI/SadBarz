// Beeps, voice cues and vibration for the timer.
// Web: beeps are generated with the Web Audio API, voice uses speechSynthesis.
// Phone: the same beeps as small sound files (assets/sounds) played with expo-audio, voice with expo-speech,
// and vibration with expo-haptics.
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';

import type { Language } from '../types';

type AudioCtx = {
  currentTime: number;
  state: string;
  destination: unknown;
  resume: () => Promise<void>;
  createOscillator: () => any;
  createGain: () => any;
};

let ctx: AudioCtx | null = null;
let volume = 0.8;

// ---------- Phone ----------

type SoundName = 'tick' | 'start' | 'round' | 'rest' | 'end';
const FILES: Record<SoundName, number> = {
  tick: require('../../assets/sounds/tick.wav'),
  start: require('../../assets/sounds/start.wav'),
  round: require('../../assets/sounds/round.wav'),
  rest: require('../../assets/sounds/rest.wav'),
  end: require('../../assets/sounds/end.wav'),
};
const players: Partial<Record<SoundName, AudioPlayer>> = {};
let ready = false;

/** Loads every beep ahead of time, so the first one isn't late while its file loads. The audio session stays
 * on between beeps: switching it on for each one delays it on iPhone. */
function prepare() {
  if (ready) return;
  ready = true;
  void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' }).catch(() => {});
  for (const name of Object.keys(FILES) as SoundName[]) {
    try {
      players[name] ??= createAudioPlayer(FILES[name], { downloadFirst: true, keepAudioSessionActive: true });
    } catch {
      // that beep stays silent
    }
  }
}

/** Plays one of the beeps on the phone: over music (which keeps playing) and with the silent switch on. */
function play(name: SoundName) {
  if (Platform.OS === 'web' || volume <= 0) return;
  try {
    prepare();
    const p = players[name];
    if (!p) return;
    p.volume = volume;
    // A beep that already played is at its end: back to the start first, then play (playing before the seek
    // finishes is what made a beep come late or not at all).
    if (p.currentTime > 0) {
      p.seekTo(0)
        .then(() => p.play())
        .catch(() => p.play());
    } else p.play();
  } catch {
    // ignore audio errors, the timer keeps going
  }
}

export function setVolume(v: number) {
  volume = Math.max(0, Math.min(1, v));
}

// Browsers only allow sound after a tap, so call this from Start buttons.
export function unlockAudio() {
  if (Platform.OS !== 'web') return prepare();
  try {
    const g = globalThis as any;
    const Ctor = g.AudioContext || g.webkitAudioContext;
    if (!Ctor) return;
    if (!ctx) ctx = new Ctor();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
}

function tone(freq: number, startOffset: number, duration: number) {
  if (!ctx || volume <= 0) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t0 = ctx.currentTime + startOffset;
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.25 * volume, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  } catch {
    // ignore audio errors, the timer keeps going
  }
}

function buzz(style: 'light' | 'heavy' | 'success', vibration: boolean) {
  if (!vibration || Platform.OS === 'web') return;
  try {
    if (style === 'success') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    else void Haptics.impactAsync(style === 'heavy' ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // no haptics available
  }
}

export const sounds = {
  tick(vibration: boolean) {
    play('tick');
    tone(880, 0, 0.09);
    buzz('light', vibration);
  },
  start(vibration: boolean) {
    play('start');
    tone(1320, 0, 0.12);
    tone(1760, 0.14, 0.35);
    buzz('heavy', vibration);
  },
  round(vibration: boolean) {
    play('round');
    tone(1320, 0, 0.3);
    buzz('heavy', vibration);
  },
  rest(vibration: boolean) {
    play('rest');
    tone(660, 0, 0.3);
    buzz('light', vibration);
  },
  end(vibration: boolean) {
    play('end');
    tone(1320, 0, 0.18);
    tone(1320, 0.25, 0.18);
    tone(1760, 0.5, 0.6);
    buzz('success', vibration);
  },
};

export function speak(text: string, lang: Language) {
  if (Platform.OS !== 'web') {
    try {
      void Speech.stop();
      Speech.speak(text, { language: lang === 'es' ? 'es-MX' : 'en-US', volume });
    } catch {
      // no voice available
    }
    return;
  }
  try {
    const synth = (globalThis as any).speechSynthesis;
    const Utter = (globalThis as any).SpeechSynthesisUtterance;
    if (!synth || !Utter) return;
    const u = new Utter(text);
    u.lang = lang === 'es' ? 'es-MX' : 'en-US';
    u.volume = volume;
    synth.cancel();
    synth.speak(u);
  } catch {
    // no voice available
  }
}
