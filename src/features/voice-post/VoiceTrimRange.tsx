import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { VoiceWaveStrip } from './VoiceWaveStrip';

export type VoiceRange = { start: number; end: number };

function clock(ms: number) {
  return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(Math.floor(ms / 10) % 100).padStart(2, '0')}`;
}

type Part = 'start' | 'end' | 'window';
const GRIP = 14;

function shift(range: VoiceRange, part: Part, delta: number, duration: number): VoiceRange {
  if (part === 'start')
    return { ...range, start: Math.max(0, Math.min(range.end - 250, range.start + delta)) };
  if (part === 'end')
    return { ...range, end: Math.min(duration, Math.max(range.start + 250, range.end + delta)) };
  const offset = Math.max(-range.start, Math.min(duration - range.end, delta));
  return { start: range.start + offset, end: range.end + offset };
}

export function VoiceTrimRange({
  duration,
  peaks,
  value,
  position,
  onChange,
  onSeek,
  disabled,
}: {
  duration: number;
  peaks: number[];
  value: VoiceRange | null;
  position: number;
  onChange: (range: VoiceRange) => void;
  onSeek: (ms: number) => void;
  disabled: boolean;
}) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(0);
  // Sürükleme boyunca kare yalnızca yerel `draft` ile çizilir — üst bileşen
  // (ve oynatıcı sınırları) yalnızca parmak kalkınca tek seferde güncellenir,
  // böylece sürükleme takılmadan akar.
  const [draft, setDraft] = useState<VoiceRange | null>(null);
  const drag = useRef<{ part: Part; origin: number; range: VoiceRange; tap: number } | null>(null);
  const selection = draft ?? value ?? { start: 0, end: duration };
  const span = Math.max(0, width - 2 * GRIP);
  const fraction = (ms: number) => Math.max(0, Math.min(1, ms / Math.max(duration, 1)));
  const left = GRIP + span * fraction(selection.start);
  const right = GRIP + span * fraction(selection.end);
  const shiftAt = (x: number): VoiceRange | null => {
    if (!drag.current || !span || !value) return null;
    const { range, part, origin } = drag.current;
    return shift(range, part, Math.round(((x - origin) * duration) / span), duration);
  };
  return (
    <View style={styles.card}>
      <View
        style={[styles.track, { backgroundColor: theme.colors.surfaceMuted }]}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Ses içinde sar"
        accessibilityValue={{ text: clock(position) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (!disabled)
            onSeek(
              Math.max(
                selection.start,
                Math.min(
                  selection.end,
                  position + (nativeEvent.actionName === 'increment' ? 1000 : -1000),
                ),
              ),
            );
        }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => !disabled && span > 0}
        onResponderGrant={({ nativeEvent: e }) => {
          const x = e.locationX;
          const part =
            x < left + Math.min(12, (right - left) / 3)
              ? 'start'
              : x > right - Math.min(12, (right - left) / 3)
                ? 'end'
                : 'window';
          drag.current = {
            part,
            origin: e.pageX,
            range: selection,
            tap: Math.round(((x - GRIP) * duration) / span),
          };
        }}
        onResponderMove={(e) => {
          const next = shiftAt(e.nativeEvent.pageX);
          if (next) setDraft(next);
        }}
        onResponderRelease={(e) => {
          const gesture = drag.current;
          drag.current = null;
          setDraft(null);
          if (gesture && Math.abs(e.nativeEvent.pageX - gesture.origin) < 4) {
            onSeek(Math.max(selection.start, Math.min(selection.end - 1, gesture.tap)));
            return;
          }
          const next = shiftAt(e.nativeEvent.pageX);
          if (!next) return;
          onChange(next);
          // Bırakılan tutamacın olduğu noktaya sar — kulak sınırı anında duyar.
          if (gesture?.part === 'start') onSeek(next.start);
          else if (gesture?.part === 'end') onSeek(next.end);
        }}
        onResponderTerminationRequest={() => false}
        onResponderTerminate={() => {
          drag.current = null;
          setDraft(null);
        }}
      >
        <View pointerEvents="none" style={styles.trace}>
          <VoiceWaveStrip
            peaks={peaks}
            color={theme.colors.borderStrong}
            highlight={theme.colors.primary}
            start={fraction(selection.start)}
            end={fraction(value ? value.end : position)}
          />
        </View>
        {span > 0 && value ? (
          <View
            pointerEvents="none"
            style={[
              styles.frame,
              {
                left: left - GRIP,
                width: right - left + GRIP * 2,
                borderColor: theme.colors.primary,
              },
            ]}
          >
            {['left', 'right'].map((key) => (
              <View key={key} style={[styles.grip, { backgroundColor: theme.colors.primary }]}>
                <View style={[styles.notch, { backgroundColor: theme.colors.onPrimary }]} />
              </View>
            ))}
          </View>
        ) : null}
        <View
          pointerEvents="none"
          style={[
            styles.cursor,
            { left: GRIP + span * fraction(position), backgroundColor: theme.colors.text },
          ]}
        />
      </View>
      {value ? (
        <View style={styles.row}>
          {(['start', 'end'] as const).map((key) => (
            <View
              key={key}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={key === 'start' ? 'Başlangıç' : 'Bitiş'}
              accessibilityValue={{ text: clock(value[key]) }}
              accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={({ nativeEvent }) =>
                onChange(
                  shift(value, key, nativeEvent.actionName === 'increment' ? 250 : -250, duration),
                )
              }
            >
              <AppText variant="caption" color="textSecondary">
                {key === 'start' ? 'Başlangıç' : 'Bitiş'} · {clock(value[key])}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 8 },
  cursor: { position: 'absolute', width: 2, top: 5, bottom: 5, borderRadius: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap' },
  track: { height: 60, borderRadius: 10, overflow: 'hidden', justifyContent: 'center' },
  trace: { height: 38, marginHorizontal: GRIP },
  frame: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 10,
    overflow: 'hidden',
    borderTopWidth: 3,
    borderBottomWidth: 3,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  grip: { width: GRIP, alignItems: 'center', justifyContent: 'center' },
  notch: { width: 3, height: 20, borderRadius: 2 },
});
