import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import {
  fetchDistrictWeather,
  weatherInfo,
  type DistrictWeather,
} from '../weather-service';

type WeatherPeekProps = {
  visible: boolean;
  onClose: () => void;
};

/**
 * Feed basligindaki "trabzone." markasinin canli noktasina dokununca
 * acilan kompakt hava durumu onizlemesi.
 *
 * Ustte Trabzon merkez (Ortahisar) guncel kosullari, altta 18 ilcenin
 * sicakliklari. Veri Open-Meteo'dan gelir ve 10 dk onbelleklenir.
 * Kapatmak icin bosluga (backdrop) veya geri tusuna dokunulur.
 */
export const WeatherPeek = memo(function WeatherPeek({ visible, onClose }: WeatherPeekProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const [items, setItems] = useState<DistrictWeather[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setFailed(false);
    fetchDistrictWeather()
      .then((data) => setItems(data))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!visible) return;
    if (!items) load();
    // items bagimlilik degil: veri onbellekteyse tekrar istek atilmaz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, items]);

  useEffect(() => {
    if (!visible) setFailed(false);
  }, [visible]);

  const enter = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (!visible) return;
    enter.set(0);
    enter.set(
      withTiming(1, {
        duration: reduceMotion ? 120 : 320,
        easing: Easing.out(Easing.cubic),
      }),
    );
  }, [visible, enter, reduceMotion]);

  const cardStyle = useAnimatedStyle(() => ({
    opacity: enter.get(),
    transform: [
      { translateY: reduceMotion ? 0 : (1 - enter.get()) * -18 },
      { scale: reduceMotion ? 1 : 0.97 + enter.get() * 0.03 },
    ],
  }));

  const dismiss = useCallback(() => {
    haptics.tap();
    onClose();
  }, [onClose]);

  // Ilk kayit Ortahisar (merkez); baslikta "Trabzon" olarak gosterilir.
  const center = items?.[0];
  const centerInfo = center ? weatherInfo(center.code) : null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={dismiss}
    >
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hava durumunu kapat"
          onPress={dismiss}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]}
        />
        <Animated.View
          style={[
            styles.cardWrap,
            { top: insets.top + 64, maxWidth: 380 },
            cardStyle,
          ]}
        >
          <LinearGradient
            colors={
              theme.scheme === 'dark' ? theme.gradients.darkGlass : theme.gradients.glass
            }
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              styles.card,
              theme.shadows.card,
              { borderColor: theme.colors.glassBorder },
            ]}
          >
            <View
              pointerEvents="none"
              style={[
                styles.glassHighlight,
                { backgroundColor: theme.colors.glassHighlight },
              ]}
            />

            {loading && !items ? (
              <View style={styles.stateRow}>
                <ActivityIndicator color={theme.colors.primary} />
                <AppText variant="body" color={theme.colors.textSecondary}>
                  Hava durumu alınıyor…
                </AppText>
              </View>
            ) : failed || !items ? (
              <View style={styles.stateRow}>
                <AppText variant="body" color={theme.colors.textSecondary}>
                  Hava durumu alınamadı.
                </AppText>
                <Pressable
                  accessibilityRole="button"
                  onPress={load}
                  style={({ pressed }) => [
                    styles.retry,
                    { backgroundColor: theme.colors.primarySoft },
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <AppText variant="caption" color={theme.colors.primaryDeep}>
                    Tekrar dene
                  </AppText>
                </Pressable>
              </View>
            ) : (
              <>
                {/* Trabzon merkez (Ortahisar) — gunluk guncel kosullar */}
                <View style={styles.centerRow}>
                  {centerInfo ? (
                    <Ionicons
                      name={centerInfo.icon}
                      size={44}
                      color={theme.colors.primary}
                    />
                  ) : null}
                  <View style={styles.centerText}>
                    <AppText variant="title" color={theme.colors.text}>
                      Trabzon
                    </AppText>
                    <AppText variant="caption" color={theme.colors.textSecondary}>
                      {centerInfo?.label}
                      {center?.tMin != null && center?.tMax != null
                        ? ` · ${Math.round(center.tMin)}° / ${Math.round(center.tMax)}°`
                        : ''}
                      {center?.wind != null ? ` · ${Math.round(center.wind)} km/sa` : ''}
                    </AppText>
                  </View>
                  <AppText variant="display" color={theme.colors.text}>
                    {center?.temp ?? '—'}°
                  </AppText>
                </View>

                <View
                  style={[styles.divider, { backgroundColor: theme.colors.divider }]}
                />

                {/* 18 ilce */}
                <View style={styles.grid}>
                  {(items ?? []).map((item) => {
                    const info = weatherInfo(item.code);
                    const isCenter = item.name === 'Ortahisar';
                    return (
                      <View
                        key={item.name}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: theme.colors.inputBackground,
                            borderColor: isCenter
                              ? theme.colors.primarySoft
                              : theme.colors.border,
                          },
                        ]}
                      >
                        <Ionicons
                          name={info.icon}
                          size={15}
                          color={isCenter ? theme.colors.primary : theme.colors.textSecondary}
                        />
                        <AppText
                          variant="caption"
                          color={theme.colors.text}
                          numberOfLines={1}
                          style={styles.chipName}
                        >
                          {item.name}
                        </AppText>
                        <AppText variant="caption" color={theme.colors.textSecondary}>
                          {item.temp}°
                        </AppText>
                      </View>
                    );
                  })}
                </View>
              </>
            )}
          </LinearGradient>
        </Animated.View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-start',
  },
  cardWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignSelf: 'center',
    width: '100%',
  },
  card: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    overflow: 'hidden',
  },
  glassHighlight: {
    position: 'absolute',
    top: 0,
    left: 12,
    right: 12,
    height: StyleSheet.hairlineWidth,
  },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 14,
  },
  retry: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  pressed: {
    opacity: 0.7,
  },
  centerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  centerText: {
    flex: 1,
    minWidth: 0,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 12,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    width: '31.5%',
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipName: {
    flex: 1,
    minWidth: 0,
  },
});
