import { useRouter } from '@/utils/router';
import { useCallback } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DrawerIdentity } from '@/components/navigation/DrawerIdentity';
import { DrawerDivider, DrawerRow, DrawerSection } from '@/components/navigation/DrawerRow';
import { DrawerStoreSection } from '@/components/navigation/DrawerStoreSection';
import { AppText } from '@/components/ui';
import { useFeature, useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { useDrawerMenuItems } from '@/features/navigation/drawer-menu';
import { useIncomingFriendRequestCount } from '@/features/profile/hooks/use-friend-requests';
import { useRideProfile } from '@/features/ride/hooks/use-ride';
import { isIdentityVerified } from '@/features/ride/utils/identity';
import { useAuthStore } from '@/stores/auth-store';

/**
 * Profil ekranının kendi drawer'ı. Yalnızca profil kapsamlı işler burada:
 * profil düzenleme, bağlantılar, hareketler, doğrulama/rozetler, ilan ve
 * yolculuk listeleri. Hesap/gizlilik/bildirim/destek/hukuki öğeler
 * Ayarlar sayfasında yaşar; buradan oraya tek giriş satırıyla gidilir.
 */
export function ProfileMenu({ onClose }: { onClose: (href?: string) => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const signOut = useAuthStore((state) => state.signOut);
  const pendingRequests = useIncomingFriendRequestCount();
  const rideProfile = useRideProfile();
  const identityApproved = isIdentityVerified(rideProfile.data);
  const flags = useFeatureFlags().data;
  const rideModuleOn = flags?.['module.ride'] !== false;
  const marketplaceOn = flags?.['module.marketplace'] !== false;
  const realEstateOn = flags?.['module.real_estate'] !== false;
  const pollsOn = flags?.['module.polls'] !== false;
  const capsOn = flags?.['module.caps'] !== false;
  const checkinOn = flags?.['module.checkin'] !== false;
  // `social.mentions` kapalıysa etiket satırı gösterilmez (ayarlarla aynı kural).
  const mentionsOn = useFeature('social.mentions');
  // Abonelik sistemi kapatılınca giriş noktası da gizlenir.
  const subscriptionOn = useFeature('subscription.enabled');
  // Vitrin kartları hamburger menüyle aynı `drawer.menu` yapılandırmasını
  // paylaşır: yönetici düzenlemesi iki menüde de geçerli olur.
  const vitrin = useDrawerMenuItems().find((group) => group.section.key === 'vitrin');

  const go = useCallback(
    (href: string) => {
      router.navigate(href as never);
      onClose(href);
    },
    [onClose, router],
  );

  const confirmSignOut = useCallback(() => {
    onClose();
    if (Platform.OS === 'web') {
      void signOut();
      return;
    }
    Alert.alert('Çıkış yap', 'Hesabından çıkmak istediğine emin misin?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Çıkış Yap', style: 'destructive', onPress: () => void signOut() },
    ]);
  }, [onClose, signOut]);

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.flex}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 20 }]}
      showsVerticalScrollIndicator={false}
    >
      <DrawerIdentity onPress={() => go('/profile')} caption="Profil kartın" />

      <DrawerSection title="Profil">
        <DrawerRow
          icon="create-outline"
          label="Profili düzenle"
          onPress={() => go('/settings/edit-profile')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="people-outline"
          label="Bağlantılar"
          badge={pendingRequests}
          onPress={() => go('/settings/friends')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="pulse-outline"
          label="Hareketler"
          hint="Yorum · beğeni · kayıt · izleme"
          onPress={() => go('/activity' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="bookmark-outline"
          label="Kaydedilenler"
          onPress={() => go('/activity?tab=saved' as never)}
        />
        {mentionsOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="at-outline"
              label="Etiketler"
              hint="Seni etiketleyenler"
              onPress={() => go('/settings/mentions' as never)}
            />
          </>
        ) : null}
        {subscriptionOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="heart-outline"
              label="Aboneliğim"
              hint="Abonelik"
              onPress={() => go('/subscription' as never)}
            />
          </>
        ) : null}
        <DrawerDivider />
        <DrawerRow
          icon="shield-checkmark-outline"
          label="Doğrulamalar"
          hint={identityApproved ? 'Kimlik onaylı' : 'Kimlik doğrula'}
          onPress={() => go('/settings/verifications' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="ribbon-outline"
          label="Doğrulama rozetleri"
          hint="Rozetlerini yönet"
          onPress={() => go('/settings/badges')}
        />
        {checkinOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="compass-outline"
              label="Check-in Dünyam"
              hint="Keşiflerin · puanın · rozetlerin"
              onPress={() => go('/checkin-world' as never)}
            />
          </>
        ) : null}
        {marketplaceOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="albums-outline"
              label="Pazar ilanlarım"
              onPress={() => go('/marketplace/my-listings' as never)}
            />
            <DrawerDivider />
            <DrawerRow
              icon="receipt-outline"
              label="Siparişlerim"
              onPress={() => go('/marketplace/orders')}
            />
          </>
        ) : null}
        {realEstateOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="home-outline"
              label="Emlak ilanlarım"
              onPress={() => go('/marketplace/real-estate/my-listings' as never)}
            />
          </>
        ) : null}
        {marketplaceOn || realEstateOn || rideModuleOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="wallet-outline"
              label="Kazançlarım"
              hint="Cüzdan ve hesap hareketleri"
              onPress={() => go('/wallet' as never)}
            />
          </>
        ) : null}
        {pollsOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="stats-chart-outline"
              label="Anketlerim"
              hint="Oluştur, yönet, istatistik"
              onPress={() => go('/polls' as never)}
            />
          </>
        ) : null}
        {capsOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="happy-outline"
              label="Caps'lerim"
              hint="Oluştur · keşfet · paylaş"
              onPress={() => go('/caps' as never)}
            />
          </>
        ) : null}
        {rideModuleOn ? (
          <>
            <DrawerDivider />
            <DrawerRow
              icon="albums-outline"
              label="Yolculuklarım"
              onPress={() => go('/ride/trips')}
            />
          </>
        ) : null}
      </DrawerSection>

      <DrawerSection title="Hesap">
        <DrawerRow
          icon="settings-outline"
          label="Ayarlar"
          hint="Hesap · gizlilik · görünüm · destek"
          onPress={() => go('/settings' as never)}
        />
      </DrawerSection>

      {/* Mağaza vitrini: menünün en altındaki tanıtım alanı. */}
      {vitrin ? (
        <DrawerStoreSection
          title={vitrin.section.title}
          subtitle={vitrin.section.subtitle}
          items={vitrin.items}
          onClose={onClose}
        />
      ) : null}

      <View style={styles.bottom}>
        <DrawerRow
          icon="log-out-outline"
          label="Çıkış Yap"
          tone="danger"
          onPress={confirmSignOut}
        />
        <AppText variant="caption" color="textTertiary" align="center">
          Trabzone
        </AppText>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 12, paddingTop: 12, gap: 18 },
  bottom: { gap: 10, paddingTop: 4 },
});
