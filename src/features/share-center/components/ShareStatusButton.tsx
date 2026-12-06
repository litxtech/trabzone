import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useEffect, useState } from 'react';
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
/** Son iş güncellemesinden sonra simgenin görünür kaldığı süre. */
const ICON_LINGER_MS = 2 * 60_000;

/**
 * Header'daki paylaşım durum simgesi.
 *
 * Aktif iş varken yumuşak bir nefes alma animasyonuyla canlı durur; işler
 * bittikten sonra kısa bir süre (ICON_LINGER_MS) daha görünür kalıp
 * kendiliğinden kaybolur — bir sonraki paylaşıma kadar gizli kalır.
 * Rozet süren iş sayısını, kırmızı nokta ise bakılmamış hata olduğunu gösterir.
 */
export const ShareStatusButton = memo(function ShareStatusButton() {
  const { theme } = useTheme();
  const router = useRouter();
  const reduceMotion = useReduceMotion();

  const jobs = useShareCenter((state) => state.jobs);
  const activeCount = jobs.filter((job) => isActiveStatus(job.status)).length;
  const failedCount = jobs.filter((job) => job.status === 'failed').length;
  // Bitmiş işlerin en son güncelleme zamanı: simge bu anın üzerine
  // ICON_LINGER_MS kadar görünür kalır, sonra kaybolur.
  const latestFinishedAt = jobs.reduce(
    (acc, job) => (!isActiveStatus(job.status) ? Math.max(acc, job.updatedAt) : acc),
    0,
  );
  const [now, setNow] = useState(() => Date.now());
  const visible = activeCount > 0 || (latestFinishedAt > 0 && now - latestFinishedAt < ICON_LINGER_MS);

  // `jobs` referansı süre dolunca değişmediği için gizlenme anını zamanlayıcı
  // tetikler: kalan süre bitince tek seferlik re-render simgeyi söndürür.
  useEffect(() => {
    if (activeCount > 0 || latestFinishedAt === 0) {
      return;
    }
    const remaining = latestFinishedAt + ICON_LINGER_MS - Date.now();
    if (remaining <= 0) {
      return;
    }
    const timer = setTimeout(() => setNow(Date.now()), remaining + 50);
    return () => clearTimeout(timer);
  }, [activeCount, latestFinishedAt]);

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
