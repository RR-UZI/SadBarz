// SadBarz logos: the "SB" mark (sad face in the B) and the $adBarz wordmark, white at night and black by day.
import React from 'react';
import { Image, type ImageStyle, type StyleProp } from 'react-native';

import { themeName } from '../theme';

const MARK_RATIO = 682 / 649; // width / height of assets/logo-mark.png
const WORDMARK_RATIO = 901 / 342; // width / height of assets/logo-wordmark.png

export function LogoMark({ size = 32, style }: { size?: number; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={themeName() === 'day' ? require('../../assets/logo-mark-dark.png') : require('../../assets/logo-mark.png')}
      style={[{ width: size * MARK_RATIO, height: size }, style]}
      resizeMode="contain"
      accessibilityLabel="SadBarz"
    />
  );
}

/** The $adBarz wordmark, `height` tall. */
export function LogoWordmark({ height = 50, style }: { height?: number; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={themeName() === 'day' ? require('../../assets/logo-wordmark-dark.png') : require('../../assets/logo-wordmark.png')}
      style={[{ width: height * WORDMARK_RATIO, height }, style]}
      resizeMode="contain"
      accessibilityLabel="SadBarz"
    />
  );
}
