import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { AppText } from '@/components/ui';
import { formatAudioDuration } from '@/features/messaging/voice/voice-utils';
import { useTheme } from '@/theme/ThemeProvider';

import { useVoicePostPlayer } from './player';

/** Dalga biçimi çubuğu sayısı; saklanan tepe sayısından bağımsız sabit. */
const BAR_COUNT = 44;

/**
 * Akıştaki sesli gönderi oynatıcısı. Kayıt sırasında toplanan tepe
 * değerleri (`post_media.waveform`) gerçek dalga biçimini verir; oynanan
 * bölümün barları vurgu renginde boyanır, dokunma ile istenen noktaya
 * sarılır. Çalma `VoicePostPlayerProvider` üzerinden tekilleştirilir.
 */
export function VoicePostCard({
  mediaId,
  uri,
  waveform,
  durationMs,
}: {
  mediaId: string;
  uri: string;
  waveform?: number[] | null;
  durationMs?: number | null;
}) {
  const { theme } = useTheme();
  const voice = useVoicePostPlayer();

  const durationSec = durationMs ? durationMs / 1000 : 0;

  const active = voice?.activeId === mediaId;
  const playing = active && voice?.playing;
  const loading = active && Boolean(voice?.loading);
  const positionSec = active ? (voice?.positionSec ?? 0) : 0;
  const totalSec = active && (voice?.durationSec ?? 0) > 0 ? voice.durationSec : durationSec;
  const progress = totalSec > 0 ? Math.min(1, positionSec / totalSec) : 0;

  const bars = useMemo(() => {
    const source =
      waveform && waveform.length > 0
        ? waveform
        : // Dalga biçimi yoksa (eski gönderi) süreye göre sakin sentetik
          // profil üret; dosya çözülmez, yalnızca görünüm içindir.
          Array.from({ length: BAR_COUNT }, (_, i) => {
            const t = i / BAR_COUNT;
            return 0.25 + 0.55 * Math.abs(Math.sin(t * Math.PI * 3 + 0.6));
          });
    // İstenen bar sayısına yeniden örnekle.
    const out = new Array<number>(BAR_COUNT).fill(0);
    const per = source.length / BAR_COUNT;
    for (let i = 0; i < BAR_COUNT; i += 1) {
      const idx = Math.min(source.length - 1, Math.floor(i * per));
      out[i] = Math.min(1, Math.max(0.06, source[idx] ?? 0));
    }
    return out;
  }, [waveform]);

  const trackWidth = useRef(0);
  const [trackW, setTrackW] = useState(0);

  const onToggle = useCallback(() => {
    voice?.toggle({ id: mediaId, uri });
  }, [mediaId, uri, voice]);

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
  const accent = theme.colors.primary;
  const playedIndex = Math.floor(progress * bars.length);

  return (
    <View style={[styles.card, { borderColor: theme.colors.border }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Duraklat' : 'Sesli gönderiyi oynat'}
        disabled={!canPlay}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.playButton,
          {
            backgroundColor: theme.colors.primarySoft,
            borderColor: `${theme.colors.primary}33`,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={accent} />
        ) : (
          <Ionicons
            name={playing ? 'pause' : 'play'}
            size={20}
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
          style={styles.waveArea}
        >
          <View style={styles.bars}>
            {bars.map((peak, index) => {
              const played = index < playedIndex;
              return (
                <View
                  key={index}
                  style={[
                    styles.bar,
                    {
                      height: `${Math.round(12 + peak * 88)}%`,
                      backgroundColor: played ? accent : theme.colors.borderStrong,
                      opacity: played ? 1 : 0.55,
                    },
                  ]}
                />
              );
            })}
          </View>
        </Pressable>
        <View style={styles.timeRow}>
          <AppText variant="caption" color="textTertiary">
            {formatAudioDuration(active ? positionSec : 0)}
          </AppText>
          <AppText variant="caption" color="textTertiary" style={styles.totalTime}>
            {formatAudioDuration(totalSec || durationSec)}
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
              borderColor: theme.colors.border,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <AppText variant="caption" color="textSecondary" style={styles.rateText}>
            {voice.rate}x
          </AppText>
        </Pressable>
      ) : (
        <View style={styles.durationBadge}>
          <Ionicons name="mic" size={12} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textTertiary" style={styles.durationText}>
            {formatAudioDuration(durationSec)}
          </AppText>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 10,
    padding: 12,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  playButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: { flex: 1, gap: 6 },
  waveArea: { height: 40, justifyContent: 'center' },
  bars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: '100%',
  },
  bar: {
    flex: 1,
    borderRadius: 2,
    minWidth: 2,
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
  durationBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minWidth: 44,
    justifyContent: 'center',
  },
  durationText: { fontVariant: ['tabular-nums'] },
});
