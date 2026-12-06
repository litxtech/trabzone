import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import {
  ActionSheet,
  AppText,
  Avatar,
  Badge,
  Button,
  Card,
  Logo,
  Screen,
  ScreenHeader,
  Skeleton,
} from '@/components/ui';
import { NewsBrandCover } from '@/features/news/components/NewsBrandCover';
import { useNewsNotifications } from '@/features/news/hooks/use-news-reader';
import { useCanMessage, useStartDirectConversation } from '@/features/messaging/hooks/use-chat';
import {
  MarketMediaViewer,
  type MarketMediaViewerItem,
} from '@/features/marketplace/components/MarketMediaViewer';
import { profileShareLink } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { ProfileContentTabs } from '@/features/profile/components/ProfileContentTabs';
import { MutualConnections } from '@/features/profile/components/MutualConnections';
import { StoryViewer } from '@/features/feed/components/StoryViewer';
import { useStoriesForUser } from '@/features/feed/hooks/use-stories';
import type { StoryGroup } from '@/features/feed/services/stories-service';
import { openUrl } from '@/features/in-app-browser/open-url';
import { useToggleFollow } from '@/features/profile/hooks/use-follow';
import {
  useCancelFriendRequest,
  useRemoveFriend,
  useRespondFriendRequest,
  useSendFriendRequest,
} from '@/features/profile/hooks/use-friend-requests';
import { useFriendCount, useProfileView } from '@/features/profile/hooks/use-profile-view';
import { useBlockUser, useUnblockUser } from '@/features/profile/hooks/use-profile-mutations';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useCanModerate } from '@/features/moderation/hooks/use-moderation';
import { ModerationSheet } from '@/features/moderation/components/ModerationSheet';
import type { ModerationTarget } from '@/features/moderation/types';
import { detectLinkPlatform, sanitizeProfileLinks } from '@/features/profile/utils/profile-links';
import { ChildProtectedBadge } from '@/features/safety/components/ChildProtectedBadge';
import { FounderBadge } from '@/features/founder/FounderBadge';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';

import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import { useProfileSafetyFlags } from '@/features/safety/hooks/use-safety';
import {
  useContentViewCount,
  useContentViewRegistration,
} from '@/features/views/use-content-views';
import { useTheme } from '@/theme/ThemeProvider';
import { isNewMember } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

// Instagram tarzı hikâye halkası: görülmemiş hikâyesi olan profillerde
// avatarın çevresinde turuncu-pembe-mor-mavi gradyan döner.
const STORY_RING_COLORS = ['#FEDA75', '#FA7E1E', '#D62976', '#962FBF', '#4F5BD5'] as const;

export default function PublicProfileScreen() {
  const { username } = useLocalSearchParams<{ username?: string }>();
  const handle = typeof username === 'string' ? username : '';
  const { theme } = useTheme();
  const router = useRouter();
  const { openReport } = useReportSheet();

  const { data: profile, isLoading, isError, refetch } = useProfileView(handle);
  // "Çocuk Hesabı" etiketi sunucuda yalnızca sahibine, arkadaşlarına ve
  // yetkililere döner; yabancı hesaplarda boş nesne gelir.
  const { data: safetyFlags } = useProfileSafetyFlags(profile?.id);
  // Profil görüntülemesi de hesap bazlı tekilleştirilir; sahibi +0 üretir.
  const profileViewCount = useContentViewCount({ type: 'profile', id: profile?.id ?? null });
  useContentViewRegistration({
    type: 'profile',
    id: profile?.id ?? null,
    surface: 'profile',
    enabled: Boolean(profile) && !profile?.is_me,
  });
  const friendCount = useFriendCount(profile?.id ?? null, Boolean(profile && !profile.is_me));
  const toggleFollow = useToggleFollow();
  const sendRequest = useSendFriendRequest();
  const respondRequest = useRespondFriendRequest();
  const cancelRequest = useCancelFriendRequest();
  const removeFriend = useRemoveFriend();
  const blockUser = useBlockUser();
  const unblockUser = useUnblockUser();
  const startChat = useStartDirectConversation();
  const canMessage = useCanMessage(
    profile && !profile.is_me && !profile.blocked ? profile.id : null,
  );
  const newsNotifications = useNewsNotifications();
  const [notificationOverride, setNotificationOverride] = useState<boolean | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [modTarget, setModTarget] = useState<ModerationTarget | null>(null);
  const canModerate = useCanModerate();
  const [actionError, setActionError] = useState<string | null>(null);
  // Profil avatarındaki hikâye çemberi: aktif hikâyesi olan hesaplarda
  // avatarın çevresinde Instagram tarzı halka görünür; tamamı izlendiğinde
  // halka solar. Avatar'a dokunmak hikâyeyi oynatır.
  const [storyState, setStoryState] = useState<{ index: number; viewers?: boolean } | null>(null);
  // İzleyen listesinden bir profile gidilince geri dönüşte liste aynı
  // karede açık kalsın; focus etkisi bu referanstan geri açar.
  const resumeStoryRef = useRef<{ index: number; viewers?: boolean } | null>(null);
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) return;
    const pending = resumeStoryRef.current;
    if (pending) {
      resumeStoryRef.current = null;
      setStoryState(pending);
    }
  }, [isFocused]);
  // Görüntüleyenler listesinden bir profile gidince geri dönüşte liste
  // aynı karede açık kalsın; `resumeStoryRef` focus etkisinde geri açar.
  const openViewersProfile = useCallback(
    (_group: StoryGroup, index: number, action: () => void) => {
      resumeStoryRef.current = { index, viewers: true };
      setStoryState(null);
      action();
    },
    [],
  );
  // Kapak ve profil fotoğrafı dokununca tam ekran görüntüleyicide açılır.
  const [viewer, setViewer] = useState<{ items: MarketMediaViewerItem[]; index: number } | null>(
    null,
  );

  const openMedia = (id: string, uri: string) => {
    haptics.selection();
    setViewer({ items: [{ id, kind: 'image', uri }], index: 0 });
  };

  const fullName = profile
    ? `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || `@${profile.username}`
    : '';

  const shareProfile = async () => {
    setMenuOpen(false);
    if (!profile) {
      return;
    }
    const link = profileShareLink(profile.username);
    await shareContent({
      title: fullName,
      message: `${fullName} (@${profile.username}) Trabzone'da. Profilini incele!\n${link}`,
      url: link,
    });
  };

  const reportProfile = () => {
    setMenuOpen(false);
    if (!profile) {
      return;
    }
    // Alt sayfa kapanmadan ikinci bir modal acmak iOS'ta cakismaya yol acar.
    setTimeout(() => {
      openReport({
        targetType: 'user',
        targetId: profile.id,
        targetUserId: profile.id,
        targetLabel: fullName,
        snapshot: { username: profile.username },
      });
    }, 320);
  };

  const confirmRemoveFriend = () => {
    if (!profile) {
      return;
    }
    const name =
      `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || `@${profile.username}`;
    Alert.alert(
      'Bağlantıyı kaldır',
      `${name} ile olan bağlantı kaldırılsın mı? Birbirinizin bağlantı listelerinden silinirsiniz.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Kaldır',
          style: 'destructive',
          onPress: () =>
            removeFriend.mutate(profile.id, {
              onSuccess: () => haptics.success(),
              onError: (error) => setActionError(error.message),
            }),
        },
      ],
    );
  };

  const confirmBlock = () => {
    setMenuOpen(false);
    if (!profile) {
      return;
    }
    blockUser.mutate(profile.id, {
      onSuccess: () => haptics.success(),
      onError: (error) => setActionError(error.message),
    });
  };

  const toggleFollowAction = () => {
    if (!profile) {
      return;
    }
    setActionError(null);
    toggleFollow.mutate(
      { userId: profile.id, follow: !profile.i_follow },
      {
        onSuccess: () => haptics.selection(),
        onError: (error) => setActionError(error.message),
      },
    );
  };

  const messageProfile = () => {
    if (!profile) {
      return;
    }
    setActionError(null);
    startChat.mutate(profile.id, {
      onSuccess: ({ id }) => {
        haptics.success();
        router.push(`/chat/${id}` as never);
      },
      onError: (error) => setActionError(error.message),
    });
  };

  const busy =
    toggleFollow.isPending ||
    startChat.isPending ||
    sendRequest.isPending ||
    respondRequest.isPending ||
    cancelRequest.isPending ||
    removeFriend.isPending ||
    blockUser.isPending ||
    unblockUser.isPending;

  const isNewsPublisher =
    Boolean(profile?.is_news_publisher) ||
    profile?.username.toLocaleLowerCase('tr-TR') === 'trabzonehaber';
  const notificationsOn = notificationOverride ?? profile?.news_notifications ?? false;
  const corporateBio =
    'Trabzone’un resmî haber hesabı. Trabzon ve 18 ilçesinden güncel gelişmeler, doğrulanmış yerel haberler, resmî duyurular ve şehir yaşamından haberler.';
  const displayBio = profile?.bio?.trim() ? profile.bio : isNewsPublisher ? corporateBio : null;
  const coverUrl = mediaPublicUrl('cover', profile?.cover_path);
  const avatarUrl = mediaPublicUrl('avatar', profile?.avatar_path);

  const { data: storyGroup } = useStoriesForUser(profile && !profile.blocked ? profile.id : null);
  const storyItems = storyGroup?.items ?? [];
  const hasStories = storyItems.length > 0;
  // `viewed` bayrağı görüntüleyen bazlıdır; hiç görülmemiş kare varsa çember
  // parlak (accent gradyanı), hepsi görüldüyse soluk gri kalır.
  const storyUnseen = storyItems.some((item) => !item.viewed);

  const toggleNotifications = () => {
    if (!profile) return;
    setActionError(null);
    newsNotifications.mutate(!notificationsOn, {
      onSuccess: (enabled) => {
        setNotificationOverride(enabled);
        haptics.success();
      },
      onError: (error) => setActionError(error.message),
    });
  };

  // Sayfa tek ScrollView'da akar; sekmelerin kendi kaydırması yok. Sona
  // yaklaşıldığında sayaç artar — Check-in sekmesi bir sonraki sayfayı
  // ister (6'şar grup, aşağı indikçe yüklenir).
  const [tabsBottomSignal, setTabsBottomSignal] = useState(0);
  const tabsBottomAt = useRef(0);
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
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

  return (
    <Screen
      edges={['top', 'left', 'right']}
      scroll
      onScroll={handleScroll}
      scrollEventThrottle={160}
      contentContainerStyle={styles.page}
    >
      <ScreenHeader
        title={profile ? `@${profile.username}` : 'Profil'}
        onBack={() => router.back()}
        right={
          profile && !profile.blocked ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Profil seçenekleri"
              hitSlop={8}
              onPress={() => setMenuOpen(true)}
              style={[
                styles.menuButton,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
              ]}
            >
              <Ionicons name="menu-outline" size={20} color={theme.colors.text} />
            </Pressable>
          ) : (
            <View style={styles.menuSpacer} />
          )
        }
      />

      {isLoading ? (
        <View style={styles.skeleton}>
          <Skeleton height={140} radius={22} />
          <Skeleton height={80} radius={18} />
          <Skeleton height={140} radius={18} />
        </View>
      ) : isError ? (
        <Card style={styles.stateCard}>
          <Ionicons name="cloud-offline-outline" size={28} color={theme.colors.textSecondary} />
          <AppText variant="bodyStrong">Profil yüklenemedi</AppText>
          <AppText variant="body" color="textSecondary" align="center">
            Bağlantını kontrol edip tekrar dene.
          </AppText>
          <Button label="Tekrar dene" variant="secondary" onPress={() => void refetch()} />
        </Card>
      ) : !profile ? (
        <Card style={styles.stateCard}>
          <Ionicons name="person-outline" size={28} color={theme.colors.textSecondary} />
          <AppText variant="bodyStrong">Kullanıcı bulunamadı</AppText>
          <AppText variant="body" color="textSecondary" align="center">
            @{handle} adresine ait bir Trabzone profili yok.
          </AppText>
        </Card>
      ) : profile.blocked ? (
        <Card style={styles.stateCard}>
          <View style={[styles.stateIcon, { backgroundColor: theme.colors.dangerSoft }]}>
            <Ionicons name="ban" size={26} color={theme.colors.danger} />
          </View>
          <AppText variant="bodyStrong">Bu profile erişilemiyor</AppText>
          <AppText variant="body" color="textSecondary" align="center">
            {profile.blocked_by_me
              ? 'Bu kişiyi engelledin. Engeli kaldırarak profilini tekrar görebilirsin.'
              : 'Bu kişiyle aranızda bir engel var.'}
          </AppText>
          {profile.blocked_by_me ? (
            <Button
              label="Engeli kaldır"
              variant="secondary"
              loading={unblockUser.isPending}
              onPress={() =>
                unblockUser.mutate(profile.id, {
                  onSuccess: () => haptics.success(),
                  onError: (error) => setActionError(error.message),
                })
              }
            />
          ) : (
            <Button label="Geri dön" variant="secondary" onPress={() => router.back()} />
          )}
        </Card>
      ) : (
        <>
          {isNewsPublisher ? (
            <NewsBrandCover />
          ) : (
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
            </View>
          )}

          <View style={styles.avatarRow}>
            <View>
              {isNewsPublisher ? (
                <View
                  style={[
                    styles.corporateAvatar,
                    { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                  ]}
                >
                  <Logo size={84} />
                </View>
              ) : hasStories ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Hikâyeyi aç; basılı tutunca profil fotoğrafını büyüt"
                  onPress={() => {
                    haptics.tap();
                    setStoryState({ index: 0 });
                  }}
                  onLongPress={
                    avatarUrl
                      ? () => {
                          haptics.selection();
                          openMedia('avatar', avatarUrl);
                        }
                      : undefined
                  }
                  delayLongPress={350}
                  style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
                >
                  <LinearGradient
                    colors={
                      storyUnseen
                        ? STORY_RING_COLORS
                        : ([theme.colors.border, theme.colors.border] as [string, string])
                    }
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.storyRing}
                  >
                    <Avatar uri={avatarUrl} name={fullName} size={92} />
                  </LinearGradient>
                </Pressable>
              ) : avatarUrl ? (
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
            {profile.follows_me ? (
              <View
                style={[
                  styles.followsMeBadge,
                  { backgroundColor: theme.colors.surfaceMuted, borderRadius: theme.radius.pill },
                ]}
              >
                <Ionicons name="person-add-outline" size={13} color={theme.colors.textSecondary} />
                <AppText variant="caption" color="textSecondary">
                  Seni bağlantılarına ekledi
                </AppText>
              </View>
            ) : null}
          </View>

          <View style={styles.identity}>
            <View style={styles.nameRow}>
              <AppText variant="h2" numberOfLines={1} style={styles.name}>
                {fullName}
              </AppText>
              {profile.is_verified ? (
                <VerifiedBadge name="checkmark-circle" size={19} color={theme.colors.primary} />
              ) : null}
              {profile.is_founder ? (
                <FounderBadge
                  size={17}
                  username={profile.username}
                  displayName={fullName}
                  member={{ number: profile.founder_number, joinedAt: profile.founder_joined_at }}
                />
              ) : null}
              {profile.is_supporter ? <SupporterBadge size={17} /> : null}
              {safetyFlags?.is_child_protected ? <ChildProtectedBadge /> : null}
              {isNewMember(profile.created_at) ? (
                <Badge label="Yeni" tone="success" />
              ) : null}
            </View>
            <AppText variant="body" color="textSecondary">
              @{profile.username}
            </AppText>

            {isNewsPublisher ? (
              <View style={[styles.officialBadge, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="newspaper" size={12} color={theme.colors.primaryDeep} />
                <AppText variant="caption" color="primaryDeep">
                  Resmî haber hesabı · doğrulanmış kaynaklar
                </AppText>
              </View>
            ) : null}

            {profile.restricted ? (
              <View
                style={[
                  styles.restricted,
                  { backgroundColor: theme.colors.surfaceMuted, borderRadius: theme.radius.sm },
                ]}
              >
                <Ionicons name="lock-closed-outline" size={15} color={theme.colors.textSecondary} />
                <AppText variant="caption" color="textSecondary" style={styles.flex}>
                  {profile.visibility === 'private'
                    ? 'Bu hesap gizli. Detayları görmek için arkadaş olman gerekiyor.'
                    : 'Bu hesap yalnızca bağlantılarına açık. Bağlantı kurarak içerikleri görebilirsin.'}
                </AppText>
              </View>
            ) : displayBio ? (
              <AppText variant="body" style={styles.bio}>
                {displayBio}
              </AppText>
            ) : null}

            <View style={styles.metaRow}>
              {profile.city ? <Meta icon="location-outline" label={profile.city} /> : null}
              <Meta icon="calendar-outline" label={formatJoined(profile.created_at)} />
            </View>

            {profile.website ? (
              <View style={styles.websiteRow}>
                <Ionicons name="link-outline" size={14} color={theme.colors.primaryDeep} />
                <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
                  {profile.website}
                </AppText>
              </View>
            ) : null}

            {profile.links && profile.links.length > 0 ? (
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

            {profile.is_me ? (
              <Button
                label="Profili düzenle"
                variant="secondary"
                leftIcon={
                  <Ionicons name="create-outline" size={17} color={theme.colors.primaryDeep} />
                }
                onPress={() => router.push('/settings/edit-profile')}
                style={styles.selfButton}
              />
            ) : isNewsPublisher ? (
              <>
                <View style={styles.actions}>
                  <Button
                    label={profile.i_follow ? 'Bağlantıyı kes' : 'Bağlantı kur'}
                    variant={profile.i_follow ? 'outline' : 'primary'}
                    onPress={toggleFollowAction}
                    loading={toggleFollow.isPending}
                    disabled={busy && !toggleFollow.isPending}
                    leftIcon={
                      profile.i_follow ? undefined : (
                        <Ionicons name="add" size={17} color="#FFFFFF" />
                      )
                    }
                    style={styles.actionButton}
                  />
                  <Button
                    label={notificationsOn ? 'Bildirimler açık' : 'Bildirimleri aç'}
                    variant="secondary"
                    onPress={toggleNotifications}
                    loading={newsNotifications.isPending}
                    disabled={busy || newsNotifications.isPending}
                    leftIcon={
                      <Ionicons
                        name={notificationsOn ? 'notifications' : 'notifications-outline'}
                        size={16}
                        color={theme.colors.primaryDeep}
                      />
                    }
                    style={styles.actionButton}
                  />
                </View>

                <View style={styles.actions}>
                  <Button
                    label="Profili paylaş"
                    variant="outline"
                    onPress={() => void shareProfile()}
                    leftIcon={
                      <Ionicons name="share-social-outline" size={16} color={theme.colors.text} />
                    }
                    style={styles.actionButton}
                  />
                  {canMessage.data === false ? null : (
                    <Button
                      label="Mesaj gönder"
                      variant="outline"
                      onPress={messageProfile}
                      loading={startChat.isPending}
                      disabled={busy && !startChat.isPending}
                      leftIcon={
                        <Ionicons name="chatbubble-outline" size={16} color={theme.colors.text} />
                      }
                      style={styles.actionButton}
                    />
                  )}
                </View>

                <AppText variant="caption" color="textTertiary" style={styles.requestNote}>
                  Kurumsal haber hesabı: haber bildirimleri yalnızca yayınlanan doğrulanmış
                  içerikler için gönderilir.
                </AppText>
              </>
            ) : (
              <>
                <View style={styles.actions}>
                  {profile.is_friend ? (
                    <View style={styles.friendRow}>
                      <View
                        style={[styles.friendDot, { backgroundColor: theme.colors.successSoft }]}
                      >
                        <Ionicons name="checkmark" size={12} color={theme.colors.success} />
                      </View>
                      <AppText variant="label" color="success">
                        Bağlantısınız
                      </AppText>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Bağlantıyı kaldır"
                        disabled={busy}
                        onPress={confirmRemoveFriend}
                        hitSlop={8}
                        style={({ pressed }) => [
                          styles.removeFriend,
                          { opacity: pressed || busy ? 0.6 : 1 },
                        ]}
                      >
                        <AppText variant="caption" color="danger">
                          Kaldır
                        </AppText>
                      </Pressable>
                    </View>
                  ) : profile.friend_request_out ? (
                    <Button
                      label="İstek gönderildi"
                      variant="outline"
                      loading={cancelRequest.isPending}
                      onPress={() =>
                        cancelRequest.mutate(profile.friend_request_out as string, {
                          onSuccess: () => haptics.selection(),
                          onError: (error) => setActionError(error.message),
                        })
                      }
                      style={styles.actionButton}
                    />
                  ) : profile.friend_request_in ? (
                    <Button
                      label="İsteği kabul et"
                      variant="primary"
                      loading={respondRequest.isPending}
                      leftIcon={<Ionicons name="person-add" size={16} color="#FFFFFF" />}
                      onPress={() =>
                        respondRequest.mutate(
                          { requestId: profile.friend_request_in as string, action: 'accepted' },
                          {
                            onSuccess: () => haptics.success(),
                            onError: (error) => setActionError(error.message),
                          },
                        )
                      }
                      style={styles.actionButton}
                    />
                  ) : (
                    <Button
                      label="Bağlantı kur"
                      variant="primary"
                      loading={sendRequest.isPending}
                      disabled={!profile.accepts_friend_requests}
                      leftIcon={<Ionicons name="person-add" size={16} color="#FFFFFF" />}
                      onPress={() =>
                        sendRequest.mutate(
                          { userId: profile.id },
                          {
                            onSuccess: () => haptics.success(),
                            onError: (error) => setActionError(error.message),
                          },
                        )
                      }
                      style={styles.actionButton}
                    />
                  )}
                </View>

                <Button
                  label="Mesaj gönder"
                  variant="outline"
                  onPress={messageProfile}
                  loading={startChat.isPending}
                  disabled={canMessage.data === false || (busy && !startChat.isPending)}
                  leftIcon={
                    <Ionicons
                      name="chatbubble-outline"
                      size={17}
                      color={
                        canMessage.data === false ? theme.colors.textTertiary : theme.colors.text
                      }
                    />
                  }
                  style={styles.messageButton}
                />

                {canMessage.data === false ? (
                  <AppText variant="caption" color="textTertiary" style={styles.requestNote}>
                    Bu kullanıcı gizlilik ayarları nedeniyle doğrudan mesaj kabul etmiyor.
                  </AppText>
                ) : null}

                {!profile.accepts_friend_requests && !profile.is_friend ? (
                  <AppText variant="caption" color="textTertiary" style={styles.requestNote}>
                    Bu kullanıcı bağlantı isteklerini kapatmış.
                  </AppText>
                ) : null}

                {profile.friend_request_in ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Bağlantı isteğini reddet"
                    onPress={() =>
                      respondRequest.mutate(
                        { requestId: profile.friend_request_in as string, action: 'rejected' },
                        {
                          onSuccess: () => haptics.selection(),
                          onError: (error) => setActionError(error.message),
                        },
                      )
                    }
                    style={styles.rejectLink}
                  >
                    <AppText variant="caption" color="textTertiary">
                      İsteği reddet
                    </AppText>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>

          <View style={[styles.statsRow, { borderColor: theme.colors.divider }]}>
            <Stat
              value={isNewsPublisher ? (profile.news_count ?? 0) : profile.posts_count}
              label={isNewsPublisher ? 'Haber' : 'Gönderi'}
            />
            <View style={[styles.statDivider, { backgroundColor: theme.colors.divider }]} />
            <Stat
              value={friendCount.data ?? 0}
              label="Bağlantı"
              onPress={() => {
                haptics.tap();
                router.push(
                  `/connections?userId=${profile.id}&username=${encodeURIComponent(profile.username)}&owner=${profile.is_me ? '1' : '0'}` as never,
                );
              }}
            />
            <View style={[styles.statDivider, { backgroundColor: theme.colors.divider }]} />
            <Stat
              value={profileViewCount ?? 0}
              label="Görüntüleme"
              onPress={
                profile.is_me
                  ? () => router.push(`/content-stats?type=profile&id=${profile.id}` as never)
                  : undefined
              }
            />
          </View>

          {/* Ortak arkadaşlar: iki hesapla da arkadaş olan kişilerin avatar
              yığını + sayısı; dokununca tam liste alt sayfada açılır. */}
          {!profile.is_me ? <MutualConnections userId={profile.id} /> : null}

          {actionError ? (
            <View
              style={[
                styles.errorBox,
                { backgroundColor: theme.colors.dangerSoft, borderColor: theme.colors.danger },
              ]}
            >
              <Ionicons name="alert-circle-outline" size={16} color={theme.colors.danger} />
              <AppText variant="caption" color="danger" style={styles.flex}>
                {actionError}
              </AppText>
            </View>
          ) : null}

          {profile.restricted ? (
            <Card tone="muted" elevated={false} style={styles.emptyCard}>
              <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="lock-closed-outline" size={24} color={theme.colors.primaryDeep} />
              </View>
              <AppText variant="bodyStrong">Gönderiler gizli</AppText>
              <AppText variant="body" color="textSecondary" align="center">
                Bu hesabın paylaşımlarını görmek için erişim gerekiyor.
              </AppText>
            </Card>
          ) : (
            <ProfileContentTabs
              username={profile.username}
              userId={profile.id}
              isOwner={Boolean(profile.is_me)}
              bottomSignal={tabsBottomSignal}
            />
          )}

          {busy ? (
            <View style={styles.busy}>
              <ActivityIndicator size="small" color={theme.colors.textTertiary} />
            </View>
          ) : null}
        </>
      )}

      <ActionSheet
        visible={menuOpen}
        title={profile ? `@${profile.username}` : undefined}
        items={[
          ...(profile?.is_me
            ? [
                { key: 'activity', label: 'Hareketler', icon: 'pulse-outline' as const },
                { key: 'settings', label: 'Ayarlar', icon: 'settings-outline' as const },
              ]
            : []),
          { key: 'share', label: 'Profili paylaş', icon: 'share-social-outline' },
          ...(canModerate && profile && !profile.is_me
            ? [{ key: 'moderate', label: 'Moderasyon', icon: 'shield-half-outline' as const }]
            : []),
          ...(profile && !profile.is_me
            ? [
                { key: 'report', label: 'Profili bildir', icon: 'flag-outline' as const, destructive: true },
                { key: 'block', label: 'Engelle', icon: 'ban-outline' as const, destructive: true },
              ]
            : []),
        ]}
        onClose={() => setMenuOpen(false)}
        onSelect={(key) => {
          if (key === 'share') {
            void shareProfile();
          } else if (key === 'activity') {
            setMenuOpen(false);
            router.push('/activity' as never);
          } else if (key === 'settings') {
            setMenuOpen(false);
            router.push('/settings' as never);
          } else if (key === 'moderate' && profile) {
            setModTarget({
              kind: 'user',
              id: profile.id,
              ownerId: profile.id,
              ownerName: `@${profile.username}`,
            });
          } else if (key === 'report') {
            reportProfile();
          } else if (key === 'block') {
            confirmBlock();
          }
        }}
      />

      <ModerationSheet target={modTarget} onClose={() => setModTarget(null)} />

      {viewer ? (
        <MarketMediaViewer
          visible
          items={viewer.items}
          initialIndex={viewer.index}
          onClose={() => setViewer(null)}
          // Görselin dışındaki boş alana dokunmak görüntüleyiciyi kapatır.
          closeOnBackdropPress
        />
      ) : null}

      <StoryViewer
        key={
          storyState
            ? `${storyGroup?.author_id ?? 'story'}-${storyState.index}-${storyState.viewers ? 'v' : 'n'}`
            : 'profile-story'
        }
        group={storyState && storyGroup ? storyGroup : null}
        startIndex={storyState?.index ?? 0}
        initialShowViewers={storyState?.viewers}
        onViewersProfile={openViewersProfile}
        onClose={() => setStoryState(null)}
      />
    </Screen>
  );
}

function Stat({ value, label, onPress }: { value: number; label: string; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={`${label}: ${value}`}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.stat, { opacity: pressed && onPress ? 0.6 : 1 }]}
    >
      <AppText variant="h3">{value.toLocaleString('tr-TR')}</AppText>
      <AppText variant="caption" color="textTertiary">
        {label}
      </AppText>
    </Pressable>
  );
}

function Meta({
  icon,
  label,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.meta}>
      <Ionicons name={icon} size={14} color={theme.colors.textTertiary} />
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
    </View>
  );
}

function formatJoined(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Trabzone üyesi';
  }
  return `${date.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })} tarihinde katıldı`;
}

const styles = StyleSheet.create({
  // Web'de kapak, kimlik ve haber vitrini tek editoryal sütunda toplanır.
  page: { width: '100%', maxWidth: 980, alignSelf: 'center' },
  flex: { flex: 1 },
  menuButton: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  menuSpacer: { width: 40, height: 40 },
  skeleton: { gap: 12 },
  stateCard: { alignItems: 'center', gap: 10, paddingVertical: 28 },
  stateIcon: {
    width: 56,
    height: 56,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cover: { height: 152, borderRadius: 26, overflow: 'hidden' },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    paddingHorizontal: 18,
    marginTop: -50,
    zIndex: 2,
  },
  followsMeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 6,
  },
  identity: { paddingTop: 10, gap: 3 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1 },
  officialBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    marginTop: 6,
  },
  corporateAvatar: {
    width: 96,
    height: 96,
    borderRadius: 28,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  // Avatar (92) + 4px halka payı; köşe yarıçapı daireyi koruyacak kadar büyük.
  storyRing: { padding: 4, borderRadius: 56 },
  bio: { marginTop: 8 },
  restricted: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    padding: 10,
    marginTop: 10,
  },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  websiteRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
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
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  actionButton: { flex: 1 },
  messageButton: { marginTop: 10 },
  friendRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
  },
  friendDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeFriend: {
    marginLeft: 'auto',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  selfButton: { marginTop: 16 },
  requestNote: { marginTop: 6 },
  rejectLink: { alignSelf: 'center', paddingVertical: 8 },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 15,
    marginTop: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statDivider: { width: StyleSheet.hairlineWidth, height: 30 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderWidth: 1,
    borderRadius: 12,
    marginTop: 14,
  },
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
  busy: { alignItems: 'center', paddingVertical: 12 },
});
