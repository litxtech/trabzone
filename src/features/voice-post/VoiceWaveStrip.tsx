import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

const BAR_COUNT = 48;

export const VoiceWaveStrip = memo(function VoiceWaveStrip({ peaks, color, highlight, start = 0, end = 0 }: {
  peaks: number[];
  color: string;
  highlight: string;
  start?: number;
  end?: number;
}) {
  const heights = useMemo(() => Array.from({ length: BAR_COUNT }, (_, i) => {
    const peak = peaks[Math.floor(i * peaks.length / BAR_COUNT)] ?? 0;
    return `${Math.round(10 + 90 * Math.min(1, Math.max(0, peak)))}%` as const;
  }), [peaks]);
  return (
    <View pointerEvents="none" style={styles.wave}>
      {heights.map((height, i) => (
        <View key={i} style={[styles.bar, { height,
          backgroundColor: (i + 0.5) / BAR_COUNT >= start && (i + 0.5) / BAR_COUNT < end ? highlight : color,
        }]} />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  wave: { flexDirection: 'row', height: '100%', alignItems: 'center', gap: 2 },
  bar: { flex: 1, borderRadius: 3 },
});
