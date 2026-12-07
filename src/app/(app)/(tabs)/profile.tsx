import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { AppText, Avatar, Card, IconButton, Screen, Skeleton, QuickRefreshControl, StaffBadge } from '@/components/ui';
import {
  MarketMediaViewer,
  type MarketMediaViewerItem,
} from '@/features/marketplace/components/MarketMediaViewer';
import { useDrawer } from '@/features/navigation/drawer-context';
import { ProfileContentTabs } from '@/features/profile/components/ProfileContentTabs';
import { onProfilePreviewScroll } from '@/features/media/components/VideoGridPreview';
import { openUrl } from '@/features/in-app-browser/open-url';
import { useUnseenFriendRequestCount } from '@/features/profile/hooks/use-friend-requests';
import { useFriendCount } from '@/features/profile/hooks/use-profile-view';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import {
  detectLinkPlatform,
  sanitizeProfileLinks,
} from '@/features/profile/utils/profile-links';
import { profileShareLink } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { useSubscriptionStore } from '@/features/subscription/subscription-store';
import { FounderBadge } from '@/features/founder/FounderBadge';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';
import { AccountSwitcherSheet } from '@/features/accounts/components/AccountSwitcherSheet';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';


export default function ProfileScreen() {
  return (
    <FeatureGate feature="tab.profile" title="Profil">
      <ProfileScreenInner />
    </FeatureGate>
  );
}

function ProfileScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const { open: openDrawer } = useDrawer();

  const { data: profile, isLoading, isError, refetch } = useMyProfile();

  const refreshSubscription = useSubscriptionStore((s) => s.refresh);
  // Hesap geçişinde abonelik durumu da yeni hesabınkiyle tazelenir.
  const sessionUserId = useAuthStore((s) => s.session?.user?.id);

  useEffect(() => {
    void refreshSubscription();
  }, [refreshSubscription, sessionUserId]);

  const friendCount = useFriendCount(profile?.id ?? null, Boolean(profile));
  const unseenRequests = useUnseenFriendRequestCount();
  // Kapak ve profil fotoğrafı dokununca tam ekran görüntüleyicide açılır.
  const [viewer, setViewer] = useState<{ items: MarketMediaViewerItem[]; index: number } | null>(
    null,
  );
  const [accountsOpen, setAccountsOpen] = useState(false);
  const fullName = profile ? `${profile.first_name} ${profile.last_name}`.trim() : '';
  const avatarUrl = mediaPublicUrl('avatar', profile?.avatar_path);
  const coverUrl = mediaPublicUrl('cover', profile?.cover_path);

  const openMedia = useCallback((id: string, uri: string) => {
    haptics.selection();
    setViewer({ items: [{ id, kind: 'image', uri }], index: 0 });
  }, []);
  const closeViewer = useCallback(() => setViewer(null), []);

  // Sayfa tek ScrollView'da akar; sekmelerin kendi kaydırması yok. Sona
  // yaklaşıldığında sayaç artar — Check-in sekmesi bir sonraki sayfayı
  // ister (6'şar grup, aşağı indikçe yüklenir).
  const [tabsBottomSignal, setTabsBottomSignal] = useState(0);
  const tabsBottomAt = useRef(0);
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      onProfilePreviewScroll();
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const now = Date.now();
      if (
        contentOffset.y + layoutMeasurement.height >= contentSize.height - 480 &&
        now - tabsBottomAt.current > 800
      ) {
        tabsBottomAt.current = now;
        setTabsBottomSignal((tick) => tick + 1);
      }
    },
    [],
  );

  const shareProfile = useCallback(async () => {
    if (!profile) {
      return;
    }
    const link = profileShareLink(profile.username);
    await shareContent({
      title: fullName,
      message: `${fullName} (@${profile.username}) Trabzone'da. Sen de katıl!\n${link}`,
      url: link,
    });
  }, [fullName, profile]);

  return (
    <Screen
      edges={['top', 'left', 'right']}
      scroll
      onScroll={handleScroll}
      scrollEventThrottle={160}
      // Yüzen tab kapsülü içerik üstünde durur; son satırlar altında kalmasın.
      contentContainerStyle={{ paddingBottom: theme.layout.tabBarOverlay + 20 }}
      refreshControl={
        <QuickRefreshControl
          refreshing={false}
          onRefresh={() => void refetch()}
          tintColor={theme.colors.primary}
          colors={[theme.colors.primary]}
        />
      }
    >
      <View style={styles.header}>
        <IconButton
          name="people-circle-outline"
          accessibilityLabel="Hesap değiştir"
          size={21}
          onPress={() => setAccountsOpen(true)}
        />
        <AppText variant="h3">Profilim</AppText>
        <IconButton
          name="menu-outline"
          accessibilityLabel="Menüyü aç"
          size={21}
          onPress={() => openDrawer('profile')}
        />
      </View>

      {isLoading ? (
        <View style={styles.skeleton}>
          <Skeleton height={168} radius={24} />
          <Skeleton height={92} radius={18} />
        </View>
      ) : isError || !profile ? (
        <Card style={styles.errorCard}>
          <Ionicons name="cloud-offline-outline" size={26} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Profil yüklenemedi.
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tekrar dene"
            onPress={() => void refetch()}
            style={({ pressed }) => [
              styles.retry,
              { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <AppText variant="label" color="primaryDeep">
              Tekrar dene
            </AppText>
          </Pressable>
        </Card>
      ) : (
        <>
          <View style={styles.cover}>
            {coverUrl ? (
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel="Kapak fotoğrafını büyüt"
                onPress={() => openMedia('cover', coverUrl)}
                style={StyleSheet.absoluteFill}
              >
                <Image
                  source={{ uri: coverUrl }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={200}
                  cachePolicy="memory-disk"
                />
              </Pressable>
            ) : (
              <LinearGradient
                colors={theme.gradients.aurora}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            )}
            {/* Karartma yalnızca görsel katmanıdır; dokunuşu yutup kapak
                fotoğrafının büyütülmesini engellememeli. */}
            <View style={styles.coverOverlay} pointerEvents="none" />

            {/* Paylas butonu kapagin uzerinde, kullanici adinin hemen ustunde. */}
            <View style={styles.coverActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Profili paylaş"
                onPress={() => void shareProfile()}
                style={({ pressed }) => [styles.sharePill, { opacity: pressed ? 0.75 : 1 }]}
              >
                <Ionicons name="share-social-outline" size={15} color="#FFFFFF" />
                <AppText variant="caption" color="#FFFFFF">
                  Paylaş
                </AppText>
              </Pressable>
            </View>
          </View>

          {/* `marginTop: -44` ile kapağın üstüne binen bu satır boş alanlarında
              dokunuşu yutuyordu — kapaktaki Paylaş pill'ine basılamıyordu.
              box-none satırı dokunmatikten çıkarır; çocuklar (avatar,
              düzenleme pill'i) basılabilir kalır. */}
          <View style={styles.avatarRow} pointerEvents="box-none">
            <View>
              {avatarUrl ? (
                <Pressable
                  accessibilityRole="imagebutton"
                  accessibilityLabel="Profil fotoğrafını büyüt"
                  onPress={() => openMedia('avatar', avatarUrl)}
                >
                  <Avatar uri={avatarUrl} name={fullName} size={92} ring />
                </Pressable>
              ) : (
                <Avatar name={fullName} size={92} ring />
              )}
            </View>
            <View style={styles.avatarActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Profili düzenle"
                onPress={() => {
                  haptics.tap();
                  router.push('/settings/edit-profile');
                }}
                style={({ pressed }) => [
                  styles.editPill,
                  {
                    backgroundColor: theme.colors.primarySoft,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <Ionicons name="create-outline" size={15} color={theme.colors.primaryDeep} />
                <AppText variant="label" color="primaryDeep">
                  Profili düzenle
                </AppText>
              </Pressable>
            </View>
          </View>

          <View style={styles.identity}>
            <View style={styles.nameRow}>
              <AppText variant="h2" numberOfLines={1} style={styles.name}>
                {fullName}
              </AppText>
              {profile.is_verified ? (
                <VerifiedBadge name="checkmark-circle" size={18} color={theme.colors.primary} />
              ) : null}
              {profile.is_staff ? <StaffBadge size={16} /> : null}
              {profile.is_founder_badge_active ? (
                <FounderBadge
                  size={17}
                  username={profile.username}
                  displayName={fullName}
                  member={{ number: profile.founder_number, joinedAt: profile.founder_joined_at }}
                />
              ) : null}
              {profile.is_supporter ? <SupporterBadge size={17} /> : null}
            </View>
            <AppText variant="body" color="textSecondary">
              @{profile.username}
            </AppText>

            {profile.bio ? (
              <AppText variant="body" style={styles.bio}>
                {profile.bio}
              </AppText>
            ) : (
              <AppText variant="body" color="textTertiary" style={styles.bio}>
                Henüz bir biyografi eklemedin.
              </AppText>
            )}

            <View style={styles.metaRow}>
              {profile.city ? (
                <Meta icon="location-outline" label={profile.city} />
              ) : null}
              <Meta icon="calendar-outline" label={formatJoined(profile.created_at)} />
              {profile.is_staff ? <Meta icon="shield-checkmark-outline" label="Yetkili" /> : null}
              {profile.public_id ? (
                <Meta
                  icon="pricetag-outline"
                  label={profile.public_id}
                  onPress={() => {
                    void Clipboard.setStringAsync(profile.public_id);
                    haptics.tap();
                  }}
                />
              ) : null}
            </View>

            {profile.website ? (
              <View style={styles.websiteRow}>
                <Ionicons name="link-outline" size={14} color={theme.colors.primaryDeep} />
                <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
                  {profile.website}
                </AppText>
              </View>
            ) : null}

            {profile.links && sanitizeProfileLinks(profile.links).length > 0 ? (
              <View style={styles.linksWrap}>
                {sanitizeProfileLinks(profile.links).map((link, index) => {
                  const meta = detectLinkPlatform(link);
                  return (
                    <Pressable
                      key={`${link.url}-${index}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${link.title} bağlantısını aç`}
                      onPress={() => {
                        haptics.tap();
                        void openUrl(link.url, { title: link.title });
                      }}
                      style={({ pressed }) => [
                        styles.linkChip,
                        {
                          backgroundColor: `${meta.color}14`,
                          borderColor: `${meta.color}33`,
                          borderRadius: theme.radius.md,
                          opacity: pressed ? 0.75 : 1,
                        },
                      ]}
                    >
                      <Ionicons name={meta.icon} size={15} color={meta.color} />
                      <AppText
                        variant="caption"
                        color="text"
                        numberOfLines={1}
                        style={styles.linkChipText}
                      >
                        {link.title}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>

          <View style={[styles.statsRow, { borderColor: theme.colors.divider }]}>
            <Stat value={profile.posts_count} label="Gönderi" />
            <View style={[styles.statDivider, { backgroundColor: theme.colors.divider }]} />
            <Stat
              value={friendCount.data ?? 0}
              label="Bağlantı"
              alert={unseenRequests}
              onPress={() => {
                haptics.tap();
                router.push(
                  `/connections?userId=${profile.id}&username=${encodeURIComponent(profile.username)}&owner=1${unseenRequests > 0 ? '&tab=requests' : ''}` as never,
                );
              }}
            />
          </View>

          <ProfileContentTabs
            username={profile.username}
            userId={profile.id}
            isOwner
            bottomSignal={tabsBottomSignal}
          />
        </>
      )}
      {viewer ? (
        <MarketMediaViewer
          visible
          items={viewer.items}
          initialIndex={viewer.index}
          onClose={closeViewer}
          // Görselin dışındaki boş alana dokunmak görüntüleyiciyi kapatır.
          closeOnBackdropPress
        />
      ) : null}
      <AccountSwitcherSheet visible={accountsOpen} onClose={() => setAccountsOpen(false)} />
    </Screen>
  );
}

function Stat({
  value,
  label,
  alert = 0,
  onPress,
}: {
  value: number;
  label: string;
  alert?: number;
  onPress?: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={
        alert > 0 ? `${label}: ${value}, ${alert} yeni istek` : `${label}: ${value}`
      }
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.stat, { opacity: pressed && onPress ? 0.6 : 1 }]}
    >
      <AppText variant="h3">{value.toLocaleString('tr-TR')}</AppText>
      <View style={styles.statLabelRow}>
        <AppText variant="caption" color="textTertiary">
          {label}
        </AppText>
        {alert > 0 ? (
          <View
            style={[
              styles.statAlertDot,
              { backgroundColor: theme.colors.danger },
            ]}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

function Meta({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress?: () => void;
}) {
  const { theme } = useTheme();
  const body = (
    <>
      <Ionicons name={icon} size={14} color={theme.colors.textTertiary} />
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
    </>
  );
  if (onPress) {
    return (
      <Pressable style={styles.meta} onPress={onPress} accessibilityRole="button">
        {body}
      </Pressable>
    );
  }
  return <View style={styles.meta}>{body}</View>;
}

function formatJoined(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Trabzone üyesi';
  }
  return `${date.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })} tarihinde katıldı`;
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    paddingBottom: 14,
  },
  skeleton: { gap: 12 },
  errorCard: { alignItems: 'center', gap: 10 },
  retry: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999 },
  cover: {
    height: 168,
    borderRadius: 26,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  coverOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(11,18,32,0.12)',
  },
  coverActions: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sharePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(9,14,28,0.5)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    marginTop: -44,
    zIndex: 2,
  },
  avatarActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  editPill: {
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    borderRadius: 999,
  },
  identity: { paddingTop: 12, gap: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1 },
  bio: { marginTop: 8 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  websiteRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8 },
  linksWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  linkChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: '100%',
  },
  linkChipText: { flexShrink: 1 },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 15,
    marginTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statAlertDot: { width: 7, height: 7, borderRadius: 4 },
  statDivider: { width: StyleSheet.hairlineWidth, height: 30 },
  sectionHead: { marginTop: 22, marginBottom: 10 },
  emptyCard: { alignItems: 'center', gap: 8, paddingVertical: 26, borderWidth: 0 },
  emptyIcon: {
    width: 50,
    height: 50,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
});
