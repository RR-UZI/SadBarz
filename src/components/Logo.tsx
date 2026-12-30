// SadBarz logos: the "SB" mark (sad face in the B) and the $adBarz wordmark.
// One white image each, tinted with the text color, so they always match the theme being shown
// (also on a screen drawn before a theme change, like a workout's summary).
import React from 'react';
import { Image, type ImageStyle, type StyleProp } from 'react-native';

import { colors } from '../theme';

const MARK_RATIO = 682 / 649; // width / height of assets/logo-mark.png
const WORDMARK_RATIO = 901 / 342; // width / height of assets/logo-wordmark.png

export function LogoMark({ size = 32, style }: { size?: number; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={require('../../assets/logo-mark.png')}
      style={[{ width: size * MARK_RATIO, height: size, tintColor: colors.text }, style]}
      resizeMode="contain"
      accessibilityLabel="SadBarz"
    />
  );
}

/** The $adBarz wordmark, `height` tall. */
export function LogoWordmark({ height = 50, style }: { height?: number; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={require('../../assets/logo-wordmark.png')}
      style={[{ width: height * WORDMARK_RATIO, height, tintColor: colors.text }, style]}
      resizeMode="contain"
      accessibilityLabel="SadBarz"
    />
  );
}
