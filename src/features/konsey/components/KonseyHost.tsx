import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';

import { warmKonseyAudio } from '../audio/konsey-audio';
import { useKonseySession } from '../konsey-store';
import {
  attachKonseyAppState,
  resetKonseySession,
  resumeKonseyIfMember,
} from '../session/konsey-session';

const NOTICE_MS = 3400;

/**
 * KONSEY'in uygulama genelindeki yuvası.
 *
 *  - Uygulama öne geldiğinde üyelik kalp atışını tazeler (AppState).
 *  - Oturum/hesap kapanınca topluluktan temiz çıkış yapar — yoksa üye
 *    satırı 90 sn boyunca listede hayalet görünür.
 *  - Kısa bildirimleri (katıldın, kesildin, ses kapandı) üstte gösterir.
 *
 * Ses oturumu ekrandan bağımsız yaşar: kullanıcı konseydeyken başka
 * ekranlara geçebilir, bağlantı `konseyAudio` üzerinde sürer.
 */
export function KonseyHost() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const notice = useKonseySession((state) => state.notice);
  const clearNotice = useKonseySession((state) => state.clearNotice);

  useEffect(() => attachKonseyAppState(), []);

  // Mikrofon/ses altyapısı açılışta hazırlanır: tembel LiveKit modülleri
  // ve WebRTC köprüsü ilk "Katıl"/basış beklemeden yüklenir; kısa gecikme
  // ilk çizimi rakipsiz bırakır. Kalıcı üyelik satırı duruyorsa ses
  // oturumu da aynı turda sessizce geri kurulur (bildirim göstermez).
  // Development build'de LiveKit/WebRTC zinciri (livekit-client,
  // @livekit/react-native, react-native-webrtc) Metro dev bundle'ında
  // senkron evaluate edilir; açılışta ısıtmak cold start'ı çok yavaşlatır.
  // Dev'de ilk Konsey etkileşimine bırakılır, üyelik geri kurulumu da
  // basış/ekran akışında tembel olarak yapılır.
  useEffect(() => {
    if (__DEV__) {
      return;
    }
    const timer = setTimeout(() => {
      warmKonseyAudio();
      void resumeKonseyIfMember();
    }, 400);
    return () => clearTimeout(timer);
  }, []);

  // Hesap değişimi/çıkış: önceki hesabın üyeliği ve sesi artık durmasın.
  useEffect(() => {
    let previousUid = useAuthStore.getState().session?.user?.id ?? null;
    return useAuthStore.subscribe((state) => {
      const uid = state.session?.user?.id ?? null;
      if (uid === previousUid) {
        return;
      }
      previousUid = uid;
      void resetKonseySession();
    });
  }, []);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = setTimeout(clearNotice, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, clearNotice]);

  if (!notice) {
    return null;
  }

  const toneColor =
    notice.tone === 'success'
      ? theme.colors.success
      : notice.tone === 'error'
        ? theme.colors.danger
        : theme.colors.primary;
  const toneIcon =
    notice.tone === 'success'
      ? 'checkmark-circle'
      : notice.tone === 'error'
        ? 'alert-circle'
        : 'information-circle';

  return (
    <View style={[styles.host, { top: insets.top + 8 }]} pointerEvents="box-none">
      <Animated.View
        entering={FadeInDown.duration(220)}
        exiting={FadeOutUp.duration(180)}
        style={[
          styles.notice,
          {
            backgroundColor: theme.colors.surfaceElevated,
            borderColor: theme.colors.border,
            shadowColor: theme.colors.shadow,
          },
        ]}
      >
        <Ionicons name={toneIcon} size={18} color={toneColor} />
        <AppText variant="label" color={theme.colors.text} style={styles.noticeText}>
          {notice.text}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Bildirimi kapat"
          hitSlop={8}
          onPress={clearNotice}
          style={({ pressed }) => [{ opacity: pressed ? 0.5 : 1 }]}
        >
          <Ionicons name="close" size={15} color={theme.colors.textSecondary} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 200,
    elevation: 12,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '92%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  noticeText: {
    flexShrink: 1,
  },
});
