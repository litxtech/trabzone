import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/ui/AppText';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useTheme } from '@/theme/ThemeProvider';

const GOLD_HI = '#F7D488';
const GOLD_MID = '#E4A92F';
const GOLD_LO = '#C4871A';

/**
 * Rozet dağıtımı geçici olarak kapalı: tik yalnızca gerçek (ücretli)
 * abonelere verilecek; abonelik sistemi yayına alınana kadar hiçbir
 * yüzeyde çizilmez. Dağıtım başlayınca `true` yapılır.
 */
export const SUPPORTER_BADGE_LIVE = false;

/**
 * Trabzone Destekçisi tiki — abonesi olan kullanıcıların adının yanında
 * görünür. Altın degrade daire içinde beyaz onay işareti; içeriden
 * periyodik ince bir parlama süpürmesi geçer. Mavi doğrulama tikinden ve
 * lacivert/altın Kurucu rozetinden görsel olarak ayrılır.
 *
 * `is_supporter` alanları sunucuda `tz_show_supporter_badge` ile hesaplanır;
 * rozetini gizleyen kullanıcıya tik basılmaz. Abonelik sistemi bayrakla
 * kapatıldığında bileşen hiçbir yüzeyde çizilmez.
 */
export function SupporterBadge({
  size = 13,
  showLabel = false,
}: {
  size?: number;
  showLabel?: boolean;
}) {
  const { theme } = useTheme();
  const subscriptionOn = useFeature('subscription.enabled');
  const reduceMotion = useReduceMotion();
  // Liste satırlarında (PostCard, yorum, sohbet) onlarca örnek aynı anda
  // yaşayabildiği için parlama yalnızca ekran görünürken çalışır; odak
  // dışı ekranlarda sonsuz animasyon JS/UI yükü üretirdi.
  const screenActive = useScreenActive();
  const sheenOn = SUPPORTER_BADGE_LIVE && subscriptionOn && !reduceMotion && screenActive;
  const sheen = useSharedValue(0);

  useEffect(() => {
    if (!sheenOn) {
      sheen.value = 0;
      return;
    }
    // ~2.8 sn bekleyip 1.4 sn'lik süpürme: göze çarpan ama yorucu olmayan
    // parlama ritmi. Örnek başına rastgele başlangıç gecikmesi, aynı
    // listedeki rozetlerin aynı karede süpürmesini (periyodik kasma)
    // engeller.
    sheen.value = withDelay(
      Math.random() * 4200,
      withRepeat(
        withSequence(
          withTiming(0, { duration: 2800, easing: Easing.linear }),
          withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
      ),
    );
    return () => {
      sheen.value = 0;
    };
  }, [sheen, sheenOn]);

  const sheenStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: interpolate(sheen.value, [0, 1], [-size * 1.5, size * 1.5]) },
      { rotate: '22deg' },
    ],
  }));

  if (!SUPPORTER_BADGE_LIVE || !subscriptionOn) {
    return null;
  }

  const checkSize = Math.max(7, Math.round(size * 0.62));

  return (
    <View style={styles.wrap} accessibilityLabel="Trabzone Destekçisi">
      <View
        style={[
          styles.badge,
          { width: size, height: size, borderRadius: size / 2 },
        ]}
      >
        <LinearGradient
          colors={[GOLD_HI, GOLD_MID, GOLD_LO]}
          start={{ x: 0.2, y: 0 }}
          end={{ x: 0.85, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {sheenOn ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.sheen,
              {
                left: 0,
                top: -size * 0.6,
                width: size * 0.6,
                height: size * 2.2,
              },
              sheenStyle,
            ]}
          >
            <LinearGradient
              colors={[
                'rgba(255,255,255,0)',
                'rgba(255,255,255,0.9)',
                'rgba(255,255,255,0)',
              ]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        ) : null}
        <Ionicons name="checkmark" size={checkSize} color="#FFFFFF" />
      </View>
      {showLabel ? (
        <AppText
          variant="caption"
          color="primary"
          style={{ fontFamily: theme.typography.caption.fontFamily, fontWeight: '700' }}
        >
          Destekçi
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  sheen: {
    position: 'absolute',
  },
});
