// The big card at the top of Inicio (design J): a chip, the routine's name in big letters, its first blocks
// numbered, and the start button.
import React from 'react';
import { Pressable, View } from 'react-native';

import { useT } from '../i18n';
import { formatLabel } from '../lib/blocks';
import { colors, fonts, radius, space } from '../theme';
import type { Routine } from '../types';
import { Badge, Button, Row, Txt } from './ui';

export function HeroCard({
  tag,
  routine,
  name,
  meta,
  link,
  onLink,
  startLabel,
  onStart,
  done,
}: {
  tag: string;
  routine: Routine;
  name?: string;
  meta?: string;
  link?: string;
  onLink?: () => void;
  startLabel: string;
  onStart: () => void;
  /** Shown instead of the start button (today's routine already done). */
  done?: string;
}) {
  const t = useT();
  const blocks = routine.blocks;
  const shown = blocks.slice(0, 3);
  const rest = blocks.length - shown.length;
  const blockName = (i: number) =>
    blocks[i].title || formatLabel(blocks[i], t('common.rounds'), t('common.sets'), t('common.cap'), t('block.format.circuit'));
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.xl, padding: 18, paddingBottom: 16 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Badge label={tag} color={colors.accent} textColor={colors.accentText} />
        {link && onLink ? (
          <Pressable onPress={onLink} hitSlop={8} accessibilityRole="link">
            <Txt variant="small" style={{ fontWeight: '600', textDecorationLine: 'underline' }}>
              {link}
            </Txt>
          </Pressable>
        ) : null}
      </Row>
      <Txt style={{ fontFamily: fonts.display, fontSize: 48, lineHeight: 46, textTransform: 'uppercase', marginTop: space.md }} numberOfLines={3}>
        {name ?? routine.name}
      </Txt>
      {meta ? (
        <Txt variant="small" color={colors.muted} style={{ marginTop: space.sm }}>
          {meta}
        </Txt>
      ) : null}
      <View style={{ marginTop: space.md }}>
        {shown.map((b, i) => (
          <Row key={b.id} gap={14} style={{ height: 38, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Txt color={colors.muted} style={{ fontFamily: fonts.bold, fontSize: 14, width: 22 }}>
              {String(i + 1).padStart(2, '0')}
            </Txt>
            <Txt numberOfLines={1} style={{ flex: 1, fontWeight: '500' }}>
              {blockName(i)}
            </Txt>
          </Row>
        ))}
        {rest > 0 ? (
          <Row gap={14} style={{ height: 38, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Txt color={colors.muted} style={{ fontFamily: fonts.bold, fontSize: 14, width: 22 }}>
              +{rest}
            </Txt>
            <Txt numberOfLines={1} color={colors.muted} style={{ flex: 1 }}>
              {blocks
                .slice(3)
                .map((_, i) => blockName(i + 3))
                .join(' · ')}
            </Txt>
          </Row>
        ) : null}
      </View>
      {done ? (
        <Txt color={colors.success} style={{ fontWeight: '700', marginTop: space.md }}>
          ✓ {done}
        </Txt>
      ) : (
        <Button label={`${startLabel}  →`} size="lg" onPress={onStart} style={{ marginTop: space.md }} />
      )}
    </View>
  );
}
