import { useEffect } from 'react';
import { AppState, Modal, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useTheme } from '@/theme/ThemeProvider';

import { startIapListeners } from './iap';
import { SubscriptionPitch } from './SubscriptionPitch';
import { useSubscriptionStore } from './subscription-store';

/**
 * Uygulama içi abonelik kapısı: sunucu `subscription_required` döndürdüğünde
 * (yorum, mesaj, arama, gönderi…) modal olarak abonelik ekranını açar.
 * Ayrıca IAP dinleyicilerini kurar ve durumu öne gelişte tazeler.
 */
export function SubscriptionGateHost() {
  const { theme } = useTheme();
  // Abonelik sistemi yönetici bayrağıyla kapatılabilir; kapalıyken kapı ve
  // bitiş bildirimi hiç açılmaz (hak süreleri arka planda işlemeye devam eder).
  const featureEnabled = useFeature('subscription.enabled');
  const gateVisible = useSubscriptionStore((s) => s.gateVisible);
  const closeGate = useSubscriptionStore((s) => s.closeGate);
  const refresh = useSubscriptionStore((s) => s.refresh);
  const status = useSubscriptionStore((s) => s.status);
  const loaded = useSubscriptionStore((s) => s.loaded);
  const expiredPromptedKey = useSubscriptionStore((s) => s.expiredPromptedKey);
  const markExpiredPrompted = useSubscriptionStore((s) => s.markExpiredPrompted);
  const setFeatureEnabled = useSubscriptionStore((s) => s.setFeatureEnabled);

  // Bayrağı store'a yansıt: openGate çağrıları kapalı modda sessizce yutulur.
  useEffect(() => {
    setFeatureEnabled(featureEnabled);
    if (!featureEnabled) {
      useSubscriptionStore.getState().closeGate();
    }
  }, [featureEnabled, setFeatureEnabled]);

  useEffect(() => {
    startIapListeners(() => void refresh());
    void refresh();

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refresh();
      }
    });
    return () => subscription.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Üyelik aktifse açık kalan kapıyı kapat.
  useEffect(() => {
    if (gateVisible && status?.is_supporter) {
      closeGate();
    }
  }, [gateVisible, status?.is_supporter, closeGate]);

  // Deneme/üyelik süresi bittiğinde bir kez bilgilendirme ekranı göster.
  useEffect(() => {
    if (!featureEnabled || !loaded || !status || status.is_supporter || gateVisible || status.status !== 'expired') {
      return;
    }
    const key = status.trial_ends_at ?? status.supporter_expires_at;
    if (!key || expiredPromptedKey === key) {
      return;
    }
    markExpiredPrompted(key);
    useSubscriptionStore.getState().openGate();
  }, [loaded, status, gateVisible, expiredPromptedKey, markExpiredPrompted, featureEnabled]);

  if (!featureEnabled) {
    return null;
  }

  return (
    <Modal
      visible={gateVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={closeGate}
    >
      <View style={[styles.sheet, { backgroundColor: theme.colors.background }]}>
        <View style={styles.grabber} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kapat"
          onPress={closeGate}
          style={styles.closeWrap}
        >
          <AppText variant="bodyStrong" color="primaryDeep">
            Kapat
          </AppText>
        </Pressable>
        <View style={styles.body}>
          <SubscriptionPitch
            variant={
              status?.trial_ends_at || status?.subscription || status?.supporter_expires_at
                ? 'expired'
                : 'pitch'
            }
            onClose={closeGate}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, paddingTop: 12 },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(128,128,128,0.35)',
    marginBottom: 8,
  },
  closeWrap: { alignItems: 'flex-end', paddingHorizontal: 20, paddingBottom: 4 },
  body: { flex: 1, paddingHorizontal: 20, paddingBottom: 32 },
});
