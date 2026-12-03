import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

import { recoverInterruptedShares } from '../share-runner';
import { useShareCenter } from '../share-store';

const NOTICE_MS = 3400;

/**
 * Paylaşım merkezinin uygulama genelindeki yuvası.
 *
 *  - Açılışta yarım kalan işleri "tekrar dene" durumuna çeker.
 *  - Bir iş yayınlandığında akış/profil/reels sorgularını tazeler.
 *  - Kısa bildirimleri ekranın üstünde gösterir.
 */
export function ShareCenterHost() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const notice = useShareCenter((state) => state.notice);
  const clearNotice = useShareCenter((state) => state.clearNotice);

  // Açılışta kesilmiş işleri kurtar. Kalıcı depo asenkron hidre olur; işler
  // yüklenmeden recovery çalışırsa liste boş görünür ve hiçbir şey yapılmaz.
  useEffect(() => {
    if (useShareCenter.persist.hasHydrated()) {
      recoverInterruptedShares();
      return;
    }
    const unsubscribe = useShareCenter.persist.onFinishHydration(() => {
      recoverInterruptedShares();
    });
    return unsubscribe;
  }, []);

  // Yayına geçişleri izle → ilgili sorguları tazele.
  const seenPublished = useRef(new Set<string>());
  useEffect(() => {
    // Önceden yayınlanmış işleri "görüldü" say: açılışta gereksiz invalidasyon
    // yağmuru olmasın.
    for (const job of useShareCenter.getState().jobs) {
      if (job.status === 'published') {
        seenPublished.current.add(job.id);
      }
    }
    const unsubscribe = useShareCenter.subscribe((state) => {
      for (const job of state.jobs) {
        if (job.status === 'published' && !seenPublished.current.has(job.id)) {
          seenPublished.current.add(job.id);
          void queryClient.invalidateQueries({ queryKey: ['feed', 'list'] });
          void queryClient.invalidateQueries({ queryKey: ['feed', 'profile'] });
          void queryClient.invalidateQueries({ queryKey: ['reels'] });
          void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
        }
      }
    });
    return unsubscribe;
  }, [queryClient]);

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
