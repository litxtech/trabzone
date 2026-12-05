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
import { usePollsCanManage } from '@/features/polls/hooks/use-polls';
import { useIncomingFriendRequestCount } from '@/features/profile/hooks/use-friend-requests';
import { useMyRoles } from '@/features/profile/hooks/use-my-profile';
import { useRideProfile } from '@/features/ride/hooks/use-ride';
import { isIdentityVerified } from '@/features/ride/utils/identity';
import { SUPPORT_EMAIL } from '@/features/safety/constants';
import { useSafetyState } from '@/features/safety/hooks/use-safety';
import { useAuthStore } from '@/stores/auth-store';
import { useSettingsStore, type ThemeMode } from '@/stores/settings-store';

const THEME_LABEL: Record<ThemeMode, string> = {
  system: 'Sistem',
  light: 'Açık',
  dark: 'Koyu',
};

const STAFF_ROLES = ['admin', 'super_admin', 'moderator', 'support_agent'];

/**
 * Profil ekraninin kendi drawer'i. Profil isleriyle birlikte ayarlar
 * ekranindaki tum bolumlerin kisayollari burada toplanir; ayri bir
 * "Ayarlar" ekrani yerine her sey kendi yerine dagitilir.
 */
export function ProfileMenu({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const signOut = useAuthStore((state) => state.signOut);
  const themeMode = useSettingsStore((state) => state.themeMode);
  const { data: safety } = useSafetyState();
  const pendingRequests = useIncomingFriendRequestCount();
  const rideProfile = useRideProfile();
  const identityApproved = isIdentityVerified(rideProfile.data);
  const { data: roles } = useMyRoles();
  const isStaff = roles?.some((role) => STAFF_ROLES.includes(role)) ?? false;
  const rideModuleOn = useFeatureFlags().data?.['module.ride'] !== false;
  // `social.mentions` kapalıysa etiket satırı gösterilmez (ayarlarla aynı kural).
  const mentionsOn = useFeature('social.mentions');
  const pollsManage = usePollsCanManage();
  const canManagePolls = pollsManage.data === true;
  // Vitrin kartları hamburger menüyle aynı `drawer.menu` yapılandırmasını
  // paylaşır: yönetici düzenlemesi iki menüde de geçerli olur.
  const vitrin = useDrawerMenuItems().find((group) => group.section.key === 'vitrin');

  const go = useCallback(
    (href: string) => {
      // Önce hedefe git, sonra paneli kapat (DrawerMenu ile aynı sıralama —
      // kapanışta aradaki sayfa görünmesin).
      router.navigate(href as never);
      onClose();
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
        <DrawerDivider />
        <DrawerRow
          icon="heart-outline"
          label="Aboneliğim"
          hint="Abonelik"
          onPress={() => go('/subscription' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="shield-checkmark-outline"
          label="Doğrulamalar"
          hint={identityApproved ? 'Kimlik onaylı' : 'Kimlik doğrula'}
          onPress={() => go('/settings/verifications' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="receipt-outline"
          label="Siparişlerim"
          onPress={() => go('/marketplace/orders')}
        />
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

      <DrawerSection title="Hesap ve gizlilik">
        <DrawerRow
          icon="key-outline"
          label="Hesap ve güvenlik"
          hint="Giriş yöntemleri"
          onPress={() => go('/settings/account')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="time-outline"
          label="İşlem geçmişim"
          hint="Kullanım süresi + PDF veri"
          onPress={() => go('/settings/activity-history' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="cloud-download-outline"
          label="Veri talepleri"
          hint="KVKK · hesap verisi"
          onPress={() => go('/settings/data-requests' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="lock-closed-outline"
          label="Gizlilik"
          onPress={() => go('/settings/privacy')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="notifications-outline"
          label="Bildirimler"
          hint="Push ve türler"
          onPress={() => go('/settings/notifications' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="radio-outline"
          label="Anlık haber bildirimleri"
          hint="Bölge ve tür"
          onPress={() => go('/settings/live-news')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="time-outline"
          label="Arama geçmişi"
          hint="Geçmiş ve engeller"
          onPress={() => go('/calls' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="ban-outline"
          label="Engellenen kişiler"
          onPress={() => go('/settings/blocked')}
        />
      </DrawerSection>

      <DrawerSection title="Görünüm">
        <DrawerRow
          icon="contrast-outline"
          label="Tema ve simge"
          hint={`Şu an: ${THEME_LABEL[themeMode]}`}
          onPress={() => go('/settings/appearance')}
        />
      </DrawerSection>

      <DrawerSection title="Destek">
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
          icon="library-outline"
          label="Hakkında ve hukuki belgeler"
          hint="Tüm politikalar"
          onPress={() => go('/settings/legal')}
        />
        <DrawerDivider />
        <DrawerRow
          icon="reader-outline"
          label="Kullanım koşulları"
          onPress={() => go('/policy/terms' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="lock-closed-outline"
          label="Gizlilik politikası"
          onPress={() => go('/policy/privacy' as never)}
        />
        <DrawerDivider />
        <DrawerRow
          icon="shield-checkmark-outline"
          label="Çocuk güvenliği ayarları"
          hint={safety?.is_child_protected ? 'Koruma aktif' : undefined}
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
          icon="mail-outline"
          label="Destek e-postası"
          hint={SUPPORT_EMAIL}
          onPress={() => go('/support')}
        />
      </DrawerSection>

      {isStaff || canManagePolls ? (
        <DrawerSection title="Yönetim">
          {isStaff ? (
            <DrawerRow
              icon="newspaper-outline"
              label="Haber onayları"
              hint="Onay kuyruğu"
              onPress={() => go('/admin-news' as never)}
            />
          ) : null}
          {canManagePolls ? (
            <>
              {isStaff ? <DrawerDivider /> : null}
              <DrawerRow
                icon="podium-outline"
                label="Anket yönetimi"
                hint="Oluştur, planla, yönet"
                onPress={() => go('/settings/polls' as never)}
              />
            </>
          ) : null}
        </DrawerSection>
      ) : null}

      {/* Mağaza vitrini: menünün en altındaki tanıtım alanı. */}
      {vitrin ? (
        <DrawerStoreSection
          title={vitrin.section.title}
          subtitle={vitrin.section.subtitle}
          items={vitrin.items}
        />
      ) : null}

      <View style={styles.bottom}>
        <DrawerRow
          icon="trash-outline"
          label="Hesabımı sil"
          hint="Kalıcı"
          tone="danger"
          onPress={() => go('/settings/delete-account')}
        />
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
