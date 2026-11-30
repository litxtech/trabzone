import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { AppText } from '@/components/ui/AppText';
import { useTheme } from '@/theme/ThemeProvider';
import { resolveChatTheme, type ResolvedChatTheme } from '../resolve-theme';
import type { ChatTheme } from '../theme-model';

/**
 * Canlı önizleme: mini sohbet ekranı (header + iki balon + composer).
 * Editördeki taslak temayı birebir yansıtır.
 */
export function ChatThemePreview({
  theme: chatTheme,
  height = 320,
}: {
  theme: ChatTheme;
  height?: number;
}) {
  const { theme } = useTheme();
  const r = resolveChatTheme(theme, chatTheme);
  if (!r) {
    return null;
  }
  return <PreviewBody resolved={r} chatTheme={chatTheme} height={height} />;
}

function PreviewBody({
  resolved,
  chatTheme,
  height,
}: {
  resolved: ResolvedChatTheme;
  chatTheme: ChatTheme;
  height: number;
}) {
  const bg = chatTheme.background;
  return (
    <View style={[styles.frame, { height, borderRadius: 18 }]}>
      <AreaBackground bg={bg} scrim={resolved.scrim} scrimOpacity={resolved.scrimOpacity} />

      {/* Header */}
      <View style={[styles.header, { backgroundColor: resolved.header.bg }]}>
        <Ionicons name="chevron-back" size={18} color={resolved.header.icon} />
        <View style={styles.headerAvatar}>
          <AppText variant="caption" color={resolved.header.text} style={{ fontWeight: '700' }}>
            T
          </AppText>
        </View>
        <View style={styles.headerText}>
          <AppText variant="caption" color={resolved.header.text} numberOfLines={1} style={{ fontWeight: '600' }}>
            Test Kullanıcı
          </AppText>
          <AppText variant="caption" color={resolved.header.subtitle} numberOfLines={1}>
            Çevrimiçi
          </AppText>
        </View>
        <Ionicons name="call-outline" size={15} color={resolved.header.icon} />
        <Ionicons name="videocam-outline" size={16} color={resolved.header.icon} />
      </View>

      {/* Mesajlar */}
      <View style={styles.messages}>
        <Bubble
          outgoing={false}
          text="Selam! Nasılsın?"
          meta="14:32"
          colors={resolved.incoming}
        />
        <Bubble
          outgoing
          text="İyilik sen nasılsın?"
          meta="14:33"
          tick="read"
          colors={resolved.outgoing}
        />
      </View>

      {/* Composer */}
      <View style={[styles.composer, { backgroundColor: resolved.composer.bg }]}>
        <View
          style={[
            styles.inputShell,
            {
              backgroundColor: resolved.composer.input,
              borderColor: resolved.composer.border ?? 'transparent',
              borderWidth: StyleSheet.hairlineWidth,
              borderRadius: resolved.composer.radius,
            },
          ]}
        >
          <Ionicons name="happy-outline" size={15} color={resolved.composer.icon} />
          <AppText variant="caption" color={resolved.composer.placeholder} style={{ flex: 1 }}>
            Mesaj yaz...
          </AppText>
          <Ionicons name="mic-outline" size={15} color={resolved.composer.icon} />
        </View>
        <View
          style={[
            styles.sendBtn,
            { backgroundColor: resolved.composer.send, borderRadius: resolved.composer.radius },
          ]}
        >
          <Ionicons name="send" size={14} color={resolved.composer.sendText} />
        </View>
      </View>
    </View>
  );
}

function Bubble({
  outgoing,
  text,
  meta,
  tick,
  colors,
}: {
  outgoing: boolean;
  text: string;
  meta: string;
  tick?: 'sent' | 'read';
  colors: { bg: string; text: string; meta: string; tick: string };
}) {
  return (
    <View style={[styles.bubble, outgoing ? styles.bubbleOut : styles.bubbleIn, { backgroundColor: colors.bg }]}>
      <AppText variant="caption" color={colors.text} style={{ fontWeight: '500' }}>
        {text}
      </AppText>
      <View style={styles.bubbleMeta}>
        <AppText variant="caption" color={colors.meta} style={{ fontSize: 9 }}>
          {meta}
        </AppText>
        {outgoing ? (
          <Ionicons
            name={tick === 'read' ? 'checkmark-done' : 'checkmark'}
            size={10}
            color={colors.tick}
          />
        ) : null}
      </View>
    </View>
  );
}

function AreaBackground({
  bg,
  scrim,
  scrimOpacity,
}: {
  bg: ChatTheme['background'];
  scrim: string | null;
  scrimOpacity: number;
}) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {bg.kind === 'color' ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: bg.color }]} />
      ) : null}
      {bg.kind === 'gradient' ? (
        <LinearGradient
          colors={[bg.from, bg.to]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {bg.kind === 'image' ? (
        <Image
          source={{ uri: bg.image.url }}
          style={[
            { position: 'absolute', left: '-7.5%', top: '-7.5%', width: '115%', height: '115%' },
            {
              transform: [
                { translateX: bg.image.offsetX },
                { translateY: bg.image.offsetY },
                { scale: bg.image.scale },
              ],
            },
          ]}
          contentFit="cover"
        />
      ) : null}
      {bg.kind === 'image' && bg.image.dim > 0 ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(0,0,0,${bg.image.dim})` }]} />
      ) : null}
      {scrim && scrimOpacity > 0 ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: scrim, opacity: scrimOpacity }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(128,128,128,0.35)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  headerAvatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(128,128,128,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: { flex: 1, gap: 1 },
  messages: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 10,
    paddingBottom: 8,
    gap: 6,
  },
  bubble: {
    maxWidth: '78%',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 2,
  },
  bubbleIn: { alignSelf: 'flex-start', borderBottomLeftRadius: 4 },
  bubbleOut: { alignSelf: 'flex-end', borderBottomRightRadius: 4 },
  bubbleMeta: { flexDirection: 'row', alignItems: 'center', gap: 3, alignSelf: 'flex-end' },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  inputShell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  sendBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
