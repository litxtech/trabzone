import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

import { announcementMediaUrl, parseInlineText, type InlineSegment } from '../announcement-utils';
import type { AnnouncementBlock } from '../announcement-types';

export type AnnouncementLinkPress = (url: string, linkKey?: string) => void;

function InlineText({
  text,
  baseStyle,
  onLinkPress,
  linkKey,
}: {
  text: string;
  baseStyle: object;
  onLinkPress?: AnnouncementLinkPress;
  linkKey?: string;
}) {
  const { theme } = useTheme();
  const segments = useMemo(() => parseInlineText(text), [text]);

  return (
    <AppText variant="body" style={baseStyle}>
      {segments.map((segment: InlineSegment, index: number) =>
        segment.href && onLinkPress ? (
          <AppText
            key={index}
            variant="body"
            onPress={() => onLinkPress(segment.href as string, linkKey)}
            style={{ color: theme.colors.primaryDeep, textDecorationLine: 'underline' }}
          >
            {segment.text}
          </AppText>
        ) : (
          <AppText
            key={index}
            variant="body"
            style={[
              baseStyle,
              segment.bold ? styles.bold : null,
              segment.italic ? styles.italic : null,
            ]}
          >
            {segment.text}
          </AppText>
        ),
      )}
    </AppText>
  );
}

function BlockImage({
  block,
  onLinkPress,
}: {
  block: Extract<AnnouncementBlock, { type: 'image' }>;
  onLinkPress?: AnnouncementLinkPress;
}) {
  const { theme } = useTheme();
  const aspectRatio = block.size === 'small' ? 1.1 : block.size === 'large' ? 1.9 : 1.6;

  return (
    <View
      style={[
        styles.imageWrap,
        block.size === 'small' ? styles.imageWrapSmall : null,
      ]}
    >
      <Image
        source={{ uri: announcementMediaUrl(block.src) ?? block.src }}
        style={[
          styles.image,
          { aspectRatio, borderRadius: theme.radius.md, backgroundColor: theme.colors.surfaceMuted },
        ]}
        contentFit="cover"
        transition={200}
        cachePolicy="memory-disk"
        accessibilityLabel={block.alt || block.caption || 'Duyuru görseli'}
        onError={() => undefined}
      />
      {block.caption ? (
        <AppText variant="caption" color="textTertiary" align="center" style={styles.caption}>
          {block.caption}
        </AppText>
      ) : null}
    </View>
  );
}

function BlockButton({
  block,
  onLinkPress,
  linkKey,
}: {
  block: Extract<AnnouncementBlock, { type: 'button' }>;
  onLinkPress?: AnnouncementLinkPress;
  linkKey?: string;
}) {
  const { theme } = useTheme();
  const style = block.style ?? 'primary';
  const bg =
    style === 'primary'
      ? theme.colors.primary
      : style === 'secondary'
        ? theme.colors.primarySoft
        : 'transparent';
  const fg =
    style === 'primary' ? theme.colors.onPrimary : theme.colors.primaryDeep;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={block.label}
      onPress={() => onLinkPress?.(block.url, linkKey)}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderColor: style === 'outline' ? theme.colors.primary : 'transparent',
          borderWidth: style === 'outline' ? StyleSheet.hairlineWidth * 2 : 0,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <AppText variant="label" style={{ color: fg }}>
        {block.label}
      </AppText>
      <Ionicons name="open-outline" size={14} color={fg} />
    </Pressable>
  );
}

/**
 * Blok tabanlı duyuru içeriğini tema uyumlu render eder. Hem mobil detay
 * ekranı hem admin önizlemesi aynı bileşeni kullanır; bağlantı ve görsel
 * basma olayları çağırana devredilir (izleme orada yapılır).
 */
export function AnnouncementContent({
  blocks,
  onLinkPress,
  onImagePress,
}: {
  blocks: AnnouncementBlock[];
  onLinkPress?: AnnouncementLinkPress;
  onImagePress?: (src: string) => void;
}) {
  const { theme } = useTheme();

  return (
    <View style={styles.container}>
      {blocks.map((block, index) => {
        const key = `b${index}`;
        switch (block.type) {
          case 'heading':
            return (
              <AppText
                key={key}
                variant={block.level === 3 ? 'title' : 'h3'}
                style={[styles.heading, { color: theme.colors.text }]}
              >
                {block.text}
              </AppText>
            );
          case 'quote':
            return (
              <View
                key={key}
                style={[
                  styles.quote,
                  { borderLeftColor: theme.colors.primary, backgroundColor: theme.colors.surfaceMuted },
                ]}
              >
                <InlineText text={block.text} baseStyle={styles.quoteText} onLinkPress={onLinkPress} linkKey={key} />
              </View>
            );
          case 'list': {
            const ordered = Boolean(block.ordered);
            return (
              <View key={key} style={styles.list}>
                {block.items.map((item, itemIndex) => (
                  <View key={`${key}-i${itemIndex}`} style={styles.listItem}>
                    <AppText variant="body" color="textSecondary" style={styles.listMarker}>
                      {ordered ? `${itemIndex + 1}.` : '•'}
                    </AppText>
                    <View style={styles.listText}>
                      <InlineText
                        text={item.text}
                        baseStyle={styles.listBody}
                        onLinkPress={onLinkPress}
                        linkKey={`${key}-i${itemIndex}`}
                      />
                    </View>
                  </View>
                ))}
              </View>
            );
          }
          case 'image':
            return (
              <Pressable
                key={key}
                accessibilityRole="imagebutton"
                accessibilityLabel={block.alt || block.caption || 'Görsel'}
                onPress={onImagePress ? () => onImagePress(block.src) : undefined}
                disabled={!onImagePress}
              >
                <BlockImage block={block} />
              </Pressable>
            );
          case 'divider':
            return <View key={key} style={[styles.divider, { backgroundColor: theme.colors.divider }]} />;
          case 'button':
            return <BlockButton key={key} block={block} onLinkPress={onLinkPress} linkKey={key} />;
          case 'paragraph':
          default:
            return (
              <InlineText
                key={key}
                text={block.type === 'paragraph' ? block.text : ''}
                baseStyle={styles.paragraph}
                onLinkPress={onLinkPress}
                linkKey={key}
              />
            );
        }
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14 },
  paragraph: { lineHeight: 24, fontSize: 15 },
  heading: { marginTop: 6, lineHeight: 28 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  quote: {
    borderLeftWidth: 3,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  quoteText: { fontStyle: 'italic', lineHeight: 22 },
  list: { gap: 8 },
  listItem: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  listMarker: { width: 20, marginTop: 2, textAlign: 'right' },
  listText: { flex: 1 },
  listBody: { lineHeight: 23, fontSize: 15 },
  imageWrap: { width: '100%', gap: 6 },
  imageWrapSmall: { width: '72%', alignSelf: 'flex-start' },
  image: { width: '100%' },
  caption: { paddingHorizontal: 4 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignSelf: 'stretch',
  },
});
