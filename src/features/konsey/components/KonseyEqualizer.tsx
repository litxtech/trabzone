import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useScreenActive } from '@/hooks/use-screen-active';

const EQ_DURATIONS = [420, 560, 490];

/**
 * Canlı ses göstergesi — üç çubuklu mini ekolayzır. Tüm animasyonlar
 * UI thread'de (reanimated) çalışır; düşük performanslı cihazlarda
 * da akıcı kalır.
 */
export function KonseyEqualizer({
  color,
  height = 11,
  barWidth = 3,
}: {
  color: string;
  /** Toplam çubuk yüksekliği (etiket/rozet içinde küçültülebilir). */
  height?: number;
  barWidth?: number;
}) {
  return (
    <View style={[styles.eq, { height }]}>
      {EQ_DURATIONS.map((duration) => (
        <EqBar key={duration} duration={duration} color={color} height={height} barWidth={barWidth} />
      ))}
    </View>
  );
}

function EqBar({
  duration,
  color,
  height,
  barWidth,
}: {
  duration: number;
  color: string;
  height: number;
  barWidth: number;
}) {
  const active = useScreenActive();
  const bar = useSharedValue(0.4);
  useEffect(() => {
    if (!active) {
      bar.value = 0.4;
      return;
    }
    bar.value = withRepeat(
      withTiming(1, { duration, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
    return () => {
      bar.value = 0.4;
    };
  }, [bar, duration, active]);
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleY: 0.3 + bar.value * 0.7 }],
  }));
  return (
    <Animated.View
      style={[
        styles.eqBar,
        { backgroundColor: color, width: barWidth, height },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  eq: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
  },
  eqBar: {
    borderRadius: 1.5,
  },
});
