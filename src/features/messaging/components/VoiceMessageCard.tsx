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
 * Saydam zeminli sesli mesaj kartı: oynat/duraklat, ilerleme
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
  const accent = mine ? '#FFFFFF' : theme.colors.primary;
  const trackBg = mine ? 'rgba(255,255,255,0.26)' : theme.colors.surfaceMuted;
  const fillBg = accent;

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Duraklat' : 'Sesli mesajı oynat'}
        disabled={!canPlay}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.playButton,
          {
            backgroundColor: mine ? 'rgba(255,255,255,0.20)' : theme.colors.primarySoft,
            borderColor: mine ? 'rgba(255,255,255,0.35)' : theme.colors.primary + '33',
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={fg} />
        ) : (
          <Ionicons
            name={playing ? 'pause' : 'play'}
            size={19}
            color={accent}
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
            <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: fillBg }]}>
              {progress > 0.01 ? (
                <View style={[styles.knob, { backgroundColor: fillBg, borderColor: trackBg }]} />
              ) : null}
            </View>
          </View>
        </Pressable>
        <View style={styles.timeRow}>
          <AppText variant="caption" color={mine ? 'rgba(255,255,255,0.85)' : 'textTertiary'}>
            {formatAudioDuration(positionSec)}
          </AppText>
          <AppText variant="caption" color={fgSoft} style={styles.totalTime}>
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
              borderColor: mine ? 'rgba(255,255,255,0.35)' : theme.colors.border,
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
    gap: 12,
    width: 236,
    maxWidth: '100%',
  },
  playButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: { flex: 1, gap: 4 },
  seekArea: { height: 20, justifyContent: 'center' },
  track: { height: 5, borderRadius: 3 },
  fill: {
    height: 5,
    borderRadius: 3,
    justifyContent: 'center',
  },
  knob: {
    position: 'absolute',
    right: -4,
    top: '50%',
    width: 9,
    height: 9,
    marginTop: -4.5,
    borderRadius: 5,
    borderWidth: 2,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalTime: { fontVariant: ['tabular-nums'] },
  rateChip: {
    minWidth: 36,
    height: 26,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 7,
  },
  rateText: { fontWeight: '700' },
  durationOnly: { minWidth: 30, textAlign: 'right' },
});
