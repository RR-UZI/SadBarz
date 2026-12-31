// The bar at the top of every screen while there's no internet. Training keeps working: workouts are saved
// on the phone and go up to the account when the connection is back, with a spinning circle and then a ✓.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { useT } from '../i18n';
import { DONE_MS, nextPhase, UPLOADING_MAX_MS, type BarPhase } from '../lib/offlineBar';
import { useApp } from '../store/AppStore';
import { colors, radius, space } from '../theme';

const DOT = 18;

/** The phase the bar is in, following the connection and the sync. */
export function useOfflineBar(): BarPhase {
  const { online, sync } = useApp();
  const [phase, setPhase] = useState<BarPhase>(online ? 'hidden' : 'offline');
  const backAt = useRef(0);
  if (!online) backAt.current = 0;
  else if (phase === 'offline' && !backAt.current) backAt.current = Date.now();
  const syncedSince = sync.status === 'synced' && !!sync.at && !!backAt.current && sync.at >= backAt.current;
  const next = nextPhase(phase, online, sync.status, syncedSince);
  if (next !== phase) setPhase(next);

  // The ✓ goes away after a moment; a sync that keeps failing stops showing the circle (Settings says why).
  useEffect(() => {
    if (phase !== 'done' && phase !== 'uploading') return;
    const id = setTimeout(() => setPhase('hidden'), phase === 'done' ? DONE_MS : UPLOADING_MAX_MS);
    return () => clearTimeout(id);
  }, [phase]);
  return phase;
}

export function OfflineBar({ phase, top }: { phase: BarPhase; top: number }) {
  const t = useT();
  if (phase === 'hidden') return null;
  const tone = phase === 'done' ? colors.success : phase === 'uploading' ? colors.accentInk : colors.muted;
  return (
    <View
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      testID="offline-bar"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: colors.surface2,
        borderBottomWidth: 1,
        borderBottomColor: tone,
        paddingTop: top + 8,
        paddingBottom: 8,
        paddingHorizontal: 16,
      }}
    >
      <View style={{ width: DOT, height: DOT, alignItems: 'center', justifyContent: 'center' }}>
        {phase === 'uploading' ? (
          <ActivityIndicator size="small" color={colors.accentInk} />
        ) : phase === 'done' ? (
          <View style={{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: colors.bg, fontSize: 12, fontWeight: '900', lineHeight: 14 }}>✓</Text>
          </View>
        ) : (
          <View style={{ width: DOT - 4, height: DOT - 4, borderRadius: DOT / 2, borderWidth: 2, borderColor: colors.faint }} />
        )}
      </View>
      <Text style={{ flex: 1, color: colors.text, fontSize: 13 }}>{t(`offline.${phase}`)}</Text>
    </View>
  );
}

/** On screens that only work online (coach, Health): says so while there's no internet, nothing otherwise. */
export function NeedsInternet() {
  const t = useT();
  const { online } = useApp();
  if (online) return null;
  return (
    <View testID="needs-internet" style={{ backgroundColor: colors.surface2, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: space.md }}>
      <Text style={{ color: colors.muted, fontSize: 13 }}>{t('offline.needed')}</Text>
    </View>
  );
}
