import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

import { useVoicePlayer } from '../voice/VoicePlayerProvider';
import {
  formatAudioDuration,
  voiceDurationMs,
  voiceSourceUri,
  type VoiceTarget,
} from '../voice/voice-utils';
import type { ChatMessage } from '../services/messaging-service';

/**
 * WhatsApp tarzı cam (glass) sesli mesaj kartı: oynat/duraklat, ilerleme
 * çubuğu (dokunarak sarma), süre ve hız seçici. Üstteki `VoicePlayerProvider`
 * sayesinde ardışık sesliler otomatik sırayla çalar.
 */
export function VoiceMessageCard({
  message,
  signed,
}: {
  message: ChatMessage;
  signed?: Record<string, string>;
}) {
  const { theme } = useTheme();
  const voice = useVoicePlayer();
  const mine = message.is_mine;

  const uri = voiceSourceUri(message, signed);
  const durationMs = voiceDurationMs(message);
  const durationSec = durationMs ? durationMs / 1000 : 0;

  const active = voice?.activeId === message.id;
  const playing = active && voice?.playing;
  const loading = active && Boolean(voice?.loading);
  const positionSec = active ? (voice?.positionSec ?? 0) : 0;
  const totalSec = active && (voice?.durationSec ?? 0) > 0 ? (voice?.durationSec ?? 0) : durationSec;
  const progress = totalSec > 0 ? Math.min(1, positionSec / totalSec) : 0;

  const trackWidth = useRef(0);
  const [trackW, setTrackW] = useState(0);

  const onToggle = useCallback(() => {
    if (!voice || !uri) {
      return;
    }
    const target: VoiceTarget = { id: message.id, uri };
    voice.toggle(target);
  }, [message.id, uri, voice]);

  const onSeek = useCallback(
    (x: number) => {
      if (!voice || !active || totalSec <= 0 || trackW <= 0) {
        return;
      }
      const ratio = Math.min(1, Math.max(0, x / trackW));
      voice.seekTo(ratio * totalSec);
    },
    [active, totalSec, trackW, voice],
  );

  const canPlay = Boolean(voice && uri);

  const fg = mine ? '#FFFFFF' : theme.colors.text;
  const fgSoft = mine ? 'rgba(255,255,255,0.72)' : theme.colors.textSecondary;
  const trackBg = mine ? 'rgba(255,255,255,0.28)' : theme.colors.surfaceMuted;
  const fillBg = mine ? '#FFFFFF' : theme.colors.primary;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: mine ? 'rgba(255,255,255,0.16)' : 'rgba(148,163,184,0.14)',
          borderColor: mine ? 'rgba(255,255,255,0.26)' : theme.colors.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Duraklat' : 'Sesli mesajı oynat'}
        disabled={!canPlay}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.playButton,
          {
            backgroundColor: mine ? 'rgba(255,255,255,0.22)' : theme.colors.primarySoft,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={fg} />
        ) : (
          <Ionicons
            name={playing ? 'pause' : 'play'}
            size={17}
            color={fg}
            style={playing ? undefined : { marginLeft: 2 }}
          />
        )}
      </Pressable>

      <View style={styles.middle}>
        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="Ses içinde sar"
          onLayout={(event) => {
            const w = event.nativeEvent.layout.width;
            trackWidth.current = w;
            setTrackW(w);
          }}
          onPress={(event) => onSeek(event.nativeEvent.locationX)}
          style={styles.seekArea}
        >
          <View style={[styles.track, { backgroundColor: trackBg }]}>
            <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: fillBg }]} />
          </View>
        </Pressable>
        <View style={styles.timeRow}>
          <AppText variant="caption" color={mine ? 'rgba(255,255,255,0.85)' : 'textTertiary'}>
            {formatAudioDuration(positionSec)}
          </AppText>
          <AppText variant="caption" color={fgSoft}>
            {formatAudioDuration(totalSec)}
          </AppText>
        </View>
      </View>

      {active && voice ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Oynatma hızını değiştir"
          onPress={voice.cycleRate}
          style={({ pressed }) => [
            styles.rateChip,
            {
              backgroundColor: mine ? 'rgba(255,255,255,0.18)' : theme.colors.surfaceMuted,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <AppText
            variant="caption"
            color={mine ? '#FFFFFF' : 'textSecondary'}
            style={styles.rateText}
          >
            {voice.rate}x
          </AppText>
        </Pressable>
      ) : (
        <AppText variant="caption" color={fgSoft} style={styles.durationOnly}>
          {formatAudioDuration(durationSec)}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: 230,
    maxWidth: '100%',
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  playButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: { flex: 1, gap: 3 },
  seekArea: { height: 18, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rateChip: {
    minWidth: 34,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  rateText: { fontWeight: '700' },
  durationOnly: { minWidth: 30, textAlign: 'right' },
});
