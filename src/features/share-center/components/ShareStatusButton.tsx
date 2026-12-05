import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/ui';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import { useShareCenter } from '../share-store';
import { isActiveStatus } from '../share-types';

const ACTION_SIZE = 44;

/**
 * Header'daki paylaşım durum simgesi.
 *
 * Aktif iş yokken ve görülecek sonuç kalmadığında tamamen gizlenir; aktif
 * iş varken yumuşak bir nefes alma animasyonuyla canlı durur. Rozet süren
 * iş sayısını, kırmızı nokta ise bakılmamış hata olduğunu gösterir.
 */
export const ShareStatusButton = memo(function ShareStatusButton() {
  const { theme } = useTheme();
  const router = useRouter();
  const reduceMotion = useReduceMotion();

  const jobs = useShareCenter((state) => state.jobs);
  const activeCount = jobs.filter((job) => isActiveStatus(job.status)).length;
  const failedCount = jobs.filter((job) => job.status === 'failed').length;
  // Aktif iş yoksa simge gereksiz görünmez: yalnızca son yarım saatte
  // biten/durdurulan işler ve okunmamış hatalar simgeyi gösterir.
  const recentFinished = jobs.some(
    (job) =>
      !isActiveStatus(job.status) && job.status !== 'failed' && job.updatedAt > Date.now() - 30 * 60_000,
  );
  const visible = activeCount > 0 || failedCount > 0 || recentFinished;

  const pulse = useSharedValue(1);
  const screenActive = useScreenActive();
  useEffect(() => {
    if (reduceMotion || activeCount === 0 || !screenActive) {
      pulse.value = withTiming(1, { duration: 150 });
      return;
    }
    pulse.value = withRepeat(
      withTiming(0.82, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
  }, [activeCount, pulse, reduceMotion, screenActive]);
  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  if (!visible) {
    return null;
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        activeCount > 0 ? `Paylaşımlarım, ${activeCount} işlem sürüyor` : 'Paylaşımlarım'
      }
      onPress={() => {
        haptics.tap();
        router.push('/shares' as never);
      }}
      style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}
    >
      <Animated.View style={pulseStyle}>
        <Ionicons name="cloud-upload-outline" size={22} color={theme.colors.text} />
      </Animated.View>
      {activeCount > 0 ? (
        <View
          style={[
            styles.badge,
            { backgroundColor: theme.colors.primary, borderColor: theme.colors.background },
          ]}
        >
          <AppText
            variant="caption"
            color="#FFFFFF"
            allowFontScaling={false}
            style={styles.badgeText}
          >
            {activeCount > 9 ? '9+' : activeCount}
          </AppText>
        </View>
      ) : failedCount > 0 ? (
        <View
          style={[
            styles.errorDot,
            { backgroundColor: theme.colors.danger, borderColor: theme.colors.background },
          ]}
        />
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  action: {
    width: ACTION_SIZE,
    height: ACTION_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.55,
  },
  badge: {
    position: 'absolute',
    top: 6,
    right: 5,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 9,
    lineHeight: 12,
  },
  errorDot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
  },
});
