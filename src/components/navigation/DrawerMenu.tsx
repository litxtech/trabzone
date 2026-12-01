import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { useRouter } from '@/utils/router';
import { useCallback } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DrawerIdentity } from '@/components/navigation/DrawerIdentity';
import { DrawerDivider, DrawerRow, DrawerSection } from '@/components/navigation/DrawerRow';
import { AppText } from '@/components/ui';
import { useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { useSafetyState } from '@/features/safety/hooks/use-safety';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';

export function DrawerMenu({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const signOut = useAuthStore((state) => state.signOut);
  const { data: safety } = useSafetyState();
  // Yönetici panelindeki `module.*` bayrakları menü girişlerini canlı gizler.
  const flags = useFeatureFlags().data;
  const moduleOn = (key: string) => flags?.[`module.${key}`] !== false;

  const go = useCallback(
    (href: string) => {
      onClose();
      router.navigate(href as never);
    },
    [onClose, router],
  );

  const confirmSignOut = useCallback(() => {
    onClose();
    // Alert on web has no confirm flow, sign out directly there.
    if (Platform.OS === 'web') {
      void signOut();
      return;
    }
    Alert.alert('Çıkış yap', 'Hesabından çıkmak istediğine emin misin?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Çıkış Yap', style: 'destructive', onPress: () => void signOut() },
    ]);
  }, [onClose, signOut]);

  const version = Constants.expoConfig?.version ?? '1.0.0';

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.flex}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 20 }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Ana sayfa artik metin satiri degil, en ustte tek bir simge. */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ana sayfaya git"
          onPress={() => go('/feed')}
          hitSlop={8}
          style={({ pressed }) => [
            styles.homeButton,
            {
              backgroundColor: pressed ? theme.colors.primarySoft : theme.colors.surfaceMuted,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Ionicons name="home" size={20} color={theme.colors.primaryDeep} />
        </Pressable>
      </View>

      <DrawerIdentity onPress={() => go('/profile')} caption="Profilini görüntüle" />

      <DrawerSection title="Keşfet">
        {moduleOn('explore') ? (
          <>
            <DrawerRow
              icon="compass"
              label="Trabzon Keşfet"
              hint="İşletmeler · Emlak · Alan arama"
              tone="primary"
              onPress={() => go('/explore')}
            />
            <DrawerDivider />
          </>
        ) : null}
        {moduleOn('map') ? (
          <>
            <DrawerRow
              icon="map"
              label="Etkileşim Haritası"
              hint="Bağlantılar · Yolculuk · Mekân"
              onPress={() => go('/map')}
            />
            <DrawerDivider />
          </>
        ) : null}
        {moduleOn('real_estate') ? (
          <>
            <DrawerRow
              icon="home-outline"
              label="Trabzone Emlak"
              onPress={() => go('/marketplace/real-estate')}
            />
            <DrawerDivider />
          </>
        ) : null}
        {moduleOn('marketplace') ? (
          <>
            <DrawerRow
              icon="storefront-outline"
              label="Marketplace"
              onPress={() => go('/marketplace')}
            />
            <DrawerDivider />
          </>
        ) : null}
        <DrawerRow
          icon="receipt-outline"
          label="Siparişlerim"
          onPress={() => go('/marketplace/orders')}
        />
        <DrawerDivider />
        {moduleOn('blog') ? (
          <DrawerRow
            icon="newspaper-outline"
            label="Trabzon Blog"
            hint="Gezi · Yaşam · Yerel rehberler"
            onPress={() => go('/blog')}
          />
        ) : null}
      </DrawerSection>

      {moduleOn('live') ? (
        <DrawerSection title="Canlı Yayın">
          <DrawerRow
            icon="radio-outline"
            label="Canlı yayınlar"
            hint="Şu an yayında olanlar"
            tone="primary"
            onPress={() => go('/live')}
          />
          <DrawerDivider />
          <DrawerRow
            icon="mic-outline"
            label="Ses odaları"
            hint="Canlı sesli sohbet odaları"
            tone="primary"
            onPress={() => go('/audio-rooms')}
          />
        </DrawerSection>
      ) : null}

      {moduleOn('ride') ? (
      <DrawerSection title="Yolculuk">
        <DrawerRow
          icon="car-sport"
          label="Yolculuk Paylaşımı"
          hint="Ara · Paylaş · Rezervasyon"
          tone="primary"
          onPress={() => go('/ride')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="navigate-outline"
          label="Yolculuk ara"
          onPress={() => go('/ride/search')}
        />
        <DrawerDivider />
        <DrawerRow icon="albums-outline" label="Yolculuklarım" onPress={() => go('/ride/trips')} />
        <DrawerDivider />
        <DrawerRow
          icon="repeat-outline"
          label="Düzenli yolculuklar"
          onPress={() => go('/ride/recurring')}
        />
      </DrawerSection>
      ) : null}

      {moduleOn('pharmacy') || moduleOn('earthquake') ? (
      <DrawerSection title="Sağlık">
        {moduleOn('pharmacy') ? (
          <>
            <DrawerRow
              icon="medkit"
              label="Eczaneler"
              hint="Nöbetçi eczane · Adres · Yol tarifi"
              tone="primary"
              onPress={() => go('/eczaneler')}
            />
            <DrawerDivider />
            <DrawerRow
              icon="map-outline"
              label="Nöbetçi eczane haritası"
              onPress={() => go('/eczaneler/harita')}
            />
            <DrawerDivider />
          </>
        ) : null}
        {moduleOn('earthquake') ? (
          <DrawerRow
            icon="pulse-outline"
            label="Deprem Merkezi"
            hint="Trabzon ve çevresindeki son depremler"
            onPress={() => go('/deprem')}
          />
        ) : null}
      </DrawerSection>
      ) : null}

      <DrawerSection title="Destek ve güvenlik">
        <DrawerRow
          icon="headset-outline"
          label="Yardım ve Destek"
          tone="primary"
          onPress={() => go('/support')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="clipboard-outline"
          label="Başvurularım"
          badge={safety?.notifications_unread ?? 0}
          onPress={() => go('/support/my-requests')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="shield-checkmark-outline"
          label="Güvenlik ve gizlilik"
          onPress={() => go('/settings/privacy')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="lock-closed-outline"
          label="Çocuk güvenliği ayarları"
          onPress={() => go('/settings/child-safety')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="document-text-outline"
          label="Çocuk güvenliği politikası"
          onPress={() => go('/policy/child-safety')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="shield-half-outline"
          label="Güvenlik merkezi"
          onPress={() => go('/ride/safety')}
        />
      </DrawerSection>

      {/*
        Yönetim paneli uygulamadan kaldırıldı; yalnızca web yönetim
        panelinden (admin.trabzoneapp.com/admin) erişilir. Uygulama
        derlemelerine panel kodu dahil edilmez.
      */}

      <View style={styles.bottom}>
        <DrawerRow
          icon="log-out-outline"
          label="Çıkış Yap"
          tone="danger"
          onPress={confirmSignOut}
        />
        <AppText variant="caption" color="textTertiary" align="center">
          Trabzone v{version}
        </AppText>
        <AppText variant="caption" color="textTertiary" align="center" style={styles.legal}>
          Topluluk güvenliği önceliğimizdir.
        </AppText>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 12, paddingTop: 10, gap: 18 },
  topBar: { flexDirection: 'row', alignItems: 'center' },
  homeButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottom: { gap: 10, paddingTop: 4 },
  legal: { opacity: 0.8 },
});
