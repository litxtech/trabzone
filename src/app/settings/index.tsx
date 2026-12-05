import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useRef } from 'react';
import { useRouter } from '@/utils/router';
import { Alert, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar, Card, IconButton, Screen } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useNewsCanReview } from '@/features/live-news/hooks/use-live-news';
import { usePollsCanManage } from '@/features/polls/hooks/use-polls';
import { accountEmailDisplay } from '@/features/auth/account-email';
import { useIncomingFriendRequestCount } from '@/features/profile/hooks/use-friend-requests';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import {
  APP_STORE_URL,
  PLAY_STORE_URL,
} from '@/features/navigation/drawer-menu';
import { useRideProfile } from '@/features/ride/hooks/use-ride';
import { isIdentityVerified } from '@/features/ride/utils/identity';
import { SUPPORT_EMAIL } from '@/features/safety/constants';
import { siteBase } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { haptics } from '@/utils/haptics';
import { useAuthStore, useSession } from '@/stores/auth-store';
import { useSettingsStore, type ThemeMode } from '@/stores/settings-store';
import { useTheme } from '@/theme/ThemeProvider';

const THEME_LABEL: Record<ThemeMode, string> = {
  system: 'Sistem',
  light: 'Açık',
  dark: 'Koyu',
};

const SHARE_MESSAGE =
  'Trabzon ve Karadeniz artık cebinde!\n\n' +
  'Trabzone ile şehrindeki gelişmeleri takip et, paylaşım yap, yeni insanlarla ' +
  "tanış ve Karadeniz'in gündeminden haberdar ol.\n\n" +
  'Sen de Trabzone’a katıl!';

const SHARE_URL = Platform.select({
  ios: APP_STORE_URL,
  android: PLAY_STORE_URL,
  default: `${siteBase()}/`,
});

export default function SettingsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const session = useSession();
  const signOut = useAuthStore((state) => state.signOut);
  const themeMode = useSettingsStore((state) => state.themeMode);
  const { data: profile } = useMyProfile();
  const rideProfile = useRideProfile();
  const pendingRequests = useIncomingFriendRequestCount();
  const newsReview = useNewsCanReview();
  const canReviewNews = newsReview.data === true;
  const pollsManage = usePollsCanManage();
  const canManagePolls = pollsManage.data === true;
  const identityApproved = isIdentityVerified(rideProfile.data);
  // Native paylaşım sayfası açıkken ikinci bir tanesinin açılmasını engeller.
  const shareOpen = useRef(false);
  const shareApp = useCallback(() => {
    if (shareOpen.current) {
      return;
    }
    shareOpen.current = true;
    haptics.tap();
    void shareContent({
      title: "Trabzone'u paylaş",
      message: SHARE_MESSAGE,
      url: SHARE_URL,
    }).finally(() => {
      shareOpen.current = false;
    });
  }, []);
  // `social.mentions` kapalıysa etiket satırı gösterilmez (gizlilik sayfasıyla aynı kural).
  const mentionsOn = useFeature('social.mentions');

  const fullName = profile ? `${profile.first_name} ${profile.last_name}`.trim() : 'Trabzone üyesi';
  const emailDisplay = accountEmailDisplay(session?.user.email);
  const avatarUrl = mediaPublicUrl('avatar', profile?.avatar_path);

  const confirmSignOut = () => {
    if (Platform.OS === 'web') {
      void signOut();
      return;
    }
    Alert.alert('Çıkış yap', 'Hesabından çıkmak istediğine emin misin?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Çıkış Yap', style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <View style={styles.header}>
        <IconButton
          name="chevron-back"
          accessibilityLabel="Geri"
          variant="surface"
          size={20}
          onPress={() => router.back()}
        />
        <AppText variant="h3">Ayarlar</AppText>
        <View style={styles.headerSpacer} />
      </View>

      <Card style={styles.accountCard}>
        <Avatar uri={avatarUrl} name={fullName} size={54} ring />
        <View style={styles.accountText}>
          <AppText variant="title" numberOfLines={1}>
            {fullName}
          </AppText>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {profile ? `@${profile.username}` : 'Profil yükleniyor'}
          </AppText>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {emailDisplay.email ?? '—'}
          </AppText>
          {emailDisplay.isAppleRelay ? (
            <AppText variant="caption" color="textTertiary" numberOfLines={2}>
              Apple gizli e-posta
            </AppText>
          ) : null}
        </View>
      </Card>

      <View style={styles.section}>
        <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
          HESAP
        </AppText>
        <Card padding={0}>
          <SettingRow
            icon="person-circle-outline"
            label="Profili düzenle"
            onPress={() => router.push('/settings/edit-profile')}
          />
          <Divider />
          <SettingRow
            icon="key-outline"
            label="Hesap ve güvenlik"
            value="Giriş yöntemleri"
            onPress={() => router.push('/settings/account')}
          />
          <Divider />
          <SettingRow
            icon="time-outline"
            label="İşlem geçmişim"
            value="Kullanım süresi + PDF veri"
            onPress={() => router.push('/settings/activity-history' as never)}
          />
          <Divider />
          <SettingRow
            icon="cloud-download-outline"
            label="Veri talepleri"
            value="KVKK · hesap verisi"
            onPress={() => router.push('/settings/data-requests' as never)}
          />
          <Divider />
          <SettingRow
            icon="shield-checkmark-outline"
            label="Doğrulamalar"
            value={identityApproved ? 'Kimlik onaylı' : 'Kimlik doğrula'}
            onPress={() => router.push('/settings/verifications' as never)}
          />
          <Divider />
          <SettingRow
            icon="ribbon-outline"
            label="Doğrulama rozetleri"
            value="Rozetlerini yönet"
            onPress={() => router.push('/settings/badges')}
          />
          <Divider />
          <SettingRow
            icon="lock-closed-outline"
            label="Gizlilik"
            onPress={() => router.push('/settings/privacy')}
          />
          <Divider />
          <SettingRow
            icon="notifications-outline"
            label="Bildirimler"
            value="Push ve türler"
            onPress={() => router.push('/settings/notifications' as never)}
          />
          <Divider />
          <SettingRow
            icon="notifications-outline"
            label="Anlık haber bildirimleri"
            value="Bölge ve tür"
            onPress={() => router.push('/settings/live-news')}
          />
          <Divider />
          <SettingRow
            icon="time-outline"
            label="Arama geçmişi"
            value="Geçmiş ve engeller"
            onPress={() => router.push('/calls' as never)}
          />
          <Divider />
          <SettingRow
            icon="ban-outline"
            label="Engellenen kişiler"
            onPress={() => router.push('/settings/blocked')}
          />
          <Divider />
          <SettingRow
            icon="people-outline"
            label="Bağlantılar"
            value={pendingRequests > 0 ? `${pendingRequests} istek` : undefined}
            onPress={() => router.push('/settings/friends')}
          />
          {mentionsOn ? (
            <>
              <Divider />
              <SettingRow
                icon="at-outline"
                label="Etiketler"
                value="Seni etiketleyenler"
                onPress={() => router.push('/settings/mentions' as never)}
              />
            </>
          ) : null}
          <Divider />
          <SettingRow
            icon="heart-outline"
            label="Aboneliğim"
            value="Abonelik"
            onPress={() => router.push('/subscription' as never)}
          />
        </Card>
      </View>

      <View style={styles.section}>
        <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
          GÖRÜNÜM
        </AppText>
        <Card padding={0}>
          <SettingRow
            icon="contrast-outline"
            label="Tema ve simge"
            value={THEME_LABEL[themeMode]}
            onPress={() => router.push('/settings/appearance')}
          />
        </Card>
      </View>

      <View style={styles.section}>
        <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
          GÜVENLİK VE DESTEK
        </AppText>
        <Card padding={0}>
          <SettingRow
            icon="library-outline"
            label="Hakkında ve hukuki belgeler"
            value="Tüm politikalar"
            onPress={() => router.push('/settings/legal')}
          />
          <Divider />
          <SettingRow
            icon="shield-checkmark-outline"
            label="Çocuk güvenliği ayarları"
            onPress={() => router.push('/settings/child-safety')}
          />
          <Divider />
          <SettingRow
            icon="headset-outline"
            label="Destek merkezi"
            value="Talepte bulun"
            onPress={() => router.push('/support')}
          />
          <Divider />
          <SettingRow
            icon="clipboard-outline"
            label="Başvurularım"
            onPress={() => router.push('/support/my-requests')}
          />
          <Divider />
          <SettingRow
            icon="document-text-outline"
            label="Çocuk güvenliği politikası"
            onPress={() => router.push('/policy/child-safety')}
          />
          <Divider />
          <SettingRow
            icon="reader-outline"
            label="Kullanım koşulları"
            onPress={() => router.push({ pathname: '/policy/[slug]', params: { slug: 'terms' } })}
          />
          <Divider />
          <SettingRow
            icon="lock-closed-outline"
            label="Gizlilik politikası"
            onPress={() => router.push({ pathname: '/policy/[slug]', params: { slug: 'privacy' } })}
          />
          <Divider />
          <SettingRow
            icon="mail-outline"
            label="Destek e-postası"
            value={SUPPORT_EMAIL}
            onPress={() => router.push('/support')}
          />
        </Card>
      </View>

      {canReviewNews || canManagePolls ? (
        <View style={styles.section}>
          <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
            YÖNETİM
          </AppText>
          <Card padding={0}>
            {canReviewNews ? (
              <>
                <SettingRow
                  icon="newspaper-outline"
                  label="Haber onayları"
                  value="Kaynak kuyruğu"
                  onPress={() => router.push('/admin-news' as never)}
                />
                {canManagePolls ? <Divider /> : null}
              </>
            ) : null}
            {canManagePolls ? (
              <SettingRow
                icon="podium-outline"
                label="Anket yönetimi"
                value="Oluştur, planla, yönet"
                onPress={() => router.push('/settings/polls' as never)}
              />
            ) : null}
          </Card>
        </View>
      ) : null}

      <View style={styles.section}>
        <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
          UYGULAMA
        </AppText>
        <Card padding={0}>
          <SettingRow
            icon="share-social-outline"
            label="Arkadaşlarınla paylaş"
            value="Davet et"
            onPress={shareApp}
          />
          <Divider />
          <SettingRow
            icon="logo-apple-appstore"
            label="App Store"
            value="Değerlendir"
            onPress={() => void Linking.openURL(APP_STORE_URL).catch(() => undefined)}
          />
          <Divider />
          <SettingRow
            icon="logo-google-playstore"
            label="Google Play"
            value="Değerlendir"
            onPress={() => void Linking.openURL(PLAY_STORE_URL).catch(() => undefined)}
          />
        </Card>
      </View>

      <View style={styles.section}>
        <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
          HESAP
        </AppText>
        <Card padding={0}>
          <SettingRow
            icon="trash-outline"
            label="Hesabımı sil"
            value="Kalıcı"
            danger
            onPress={() => router.push('/settings/delete-account')}
          />
        </Card>
        <AppText variant="caption" color="textTertiary" style={styles.sectionNote}>
          Hesabını ve tüm içeriklerini kalıcı olarak siler. Bu işlem geri alınamaz.
        </AppText>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Çıkış yap"
        onPress={confirmSignOut}
        style={({ pressed }) => [
          styles.signOut,
          {
            backgroundColor: theme.colors.dangerSoft,
            borderColor: theme.colors.dangerSoft,
            opacity: pressed ? 0.75 : 1,
          },
        ]}
      >
        <Ionicons name="log-out-outline" size={19} color={theme.colors.danger} />
        <AppText variant="bodyStrong" color="danger">
          Çıkış Yap
        </AppText>
      </Pressable>
    </Screen>
  );
}

function SettingRow({
  icon,
  label,
  value,
  danger = false,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value?: string;
  danger?: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
      ]}
    >
      <View style={[styles.rowIcon, { backgroundColor: theme.colors.surfaceMuted }]}>
        <Ionicons
          name={icon}
          size={18}
          color={danger ? theme.colors.danger : theme.colors.primaryDeep}
        />
      </View>
      <AppText variant="bodyStrong" style={styles.rowLabel} color={danger ? 'danger' : 'text'}>
        {label}
      </AppText>
      {value ? (
        <AppText variant="caption" color="textTertiary" numberOfLines={1} style={styles.rowValue}>
          {value}
        </AppText>
      ) : null}
      <Ionicons
        name="chevron-forward"
        size={16}
        color={danger ? theme.colors.danger : theme.colors.textTertiary}
      />
    </Pressable>
  );
}

function Divider() {
  const { theme } = useTheme();
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.divider,
        marginLeft: 54,
      }}
    />
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    paddingBottom: 16,
  },
  headerSpacer: { width: 44 },
  accountCard: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  accountText: { flex: 1, gap: 2 },
  section: { marginTop: 20, gap: 8 },
  sectionTitle: { paddingHorizontal: 4 },
  sectionNote: { paddingHorizontal: 4, lineHeight: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 50,
  },
  rowIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { flex: 1 },
  rowValue: { maxWidth: 150 },
  signOut: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 26,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
