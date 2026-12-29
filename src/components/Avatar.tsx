import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View, type ImageStyle, type StyleProp } from 'react-native';

import { colors } from '../theme';

// Round profile photo, or the athlete's initials when there is none. With `full`, the sharp photo is drawn
// over the small one (which shows while it loads, without internet, or if it isn't uploaded yet).
export function Avatar({ uri, full, name, size = 40 }: { uri?: string | null; full?: string | null; name?: string; size?: number }) {
  const initials = (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: 'hidden',
        backgroundColor: colors.surface2,
        borderWidth: Math.max(1, size / 40),
        borderColor: colors.accent,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {uri ? (
        <SharpPhoto thumb={uri} full={full} style={{ width: size, height: size }} />
      ) : (
        <Text style={{ color: colors.accentInk, fontWeight: '900', fontSize: size * 0.38 }}>{initials || '?'}</Text>
      )}
    </View>
  );
}

/** The small photo with the full one on top once it loads (tried again a few times if it fails, e.g. no signal). */
export function SharpPhoto({ thumb, full, style }: { thumb: string; full?: string | null; style: StyleProp<ImageStyle> }) {
  const [tries, setTries] = useState(0);
  useEffect(() => setTries(0), [full]);
  const failed = () => {
    if (tries < 3) setTimeout(() => setTries((n) => n + 1), 3000 * (tries + 1));
  };
  return (
    <View style={style}>
      <Image source={{ uri: thumb }} style={StyleSheet.absoluteFill} accessibilityIgnoresInvertColors />
      {full ? <Image key={tries} source={{ uri: full }} onError={failed} style={StyleSheet.absoluteFill} accessibilityIgnoresInvertColors /> : null}
    </View>
  );
}
