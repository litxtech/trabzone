import Ionicons from '@expo/vector-icons/Ionicons';
import { FlashList } from '@shopify/flash-list';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from '@/utils/router';

import { AppText, Screen, ScreenHeader, Skeleton, QuickRefreshControl } from '@/components/ui';
import { PostCard } from '@/features/feed/components/PostCard';
import { useClearPostBodyExpansionsOnBlur } from '@/features/feed/post-body-expansion';
import { CommunityComposer } from '@/features/community/components/CommunityComposer';
import { CommunityIntroCard } from '@/features/community/components/CommunityIntroCard';
import {
  useAckCommunityIntro,
  useCommunityFeed,
  useCommunityIntroSeen,
  useCommunityNotifyEnabled,
  useSetCommunityNotify,
} from '@/features/community/hooks/use-community';
import { useCommunityName } from '@/features/community/hooks/use-community-name';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import type { FeedPost } from '@/features/feed/services/feed-service';
import { perf } from '@/perf';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/**
 * Topluluk Masası: herkesin aynı ortak alanda buluştuğu tek akış.
 * Oda/kategori/özel sohbet yoktur; paylaşımlar ve yorumlar mevcut gönderi
 * altyapısının `surface='community'` yüzeyidir.
 */
export default function CommunityScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  useClearPostBodyExpansionsOnBlur();
  const communityOn = useFeature('module.community');
  const communityName = useCommunityName();

  const feed = useCommunityFeed(communityOn);
  const introSeen = useCommunityIntroSeen();
  const ackIntro = useAckCommunityIntro();
  const notifyEnabled = useCommunityNotifyEnabled();
  const setNotify = useSetCommunityNotify();

  // Masa bildirim anahtarı: yorum/yanıt ve genel paylaşım bildirimleri tek
  // tuşla açılır/kapanır (sunucuda muted_kinds).
  const toggleNotify = useCallback(() => {
    haptics.tap();
    setNotify.mutate(!(notifyEnabled.data ?? true));
  }, [notifyEnabled.data, setNotify]);

  // İlk girişte (hesap başına bir kez) bilgilendirme kartı. Sorgu cevabı
  // gelmeden kart açılmaz; aksi halde kısa bir "göster-sakla" çakması olurdu.
  const [introDismissed, setIntroDismissed] = useState(false);
  const introVisible =
    communityOn && !introDismissed && introSeen.data === false && !ackIntro.isPending;

  const posts = useMemo(() => feed.data?.pages.flatMap((page) => page.items) ?? [], [feed.data]);

  // Çek-yenile spinner'ı yalnızca kullanıcı hareketiyle görünür; ekrana her
  // girişteki otomatik tazeleme arka planda sessizce çalışır.
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const refresh = useCallback(() => {
    setManualRefreshing(true);
    void feed.refetch().finally(() => setManualRefreshing(false));
  }, [feed]);

  const join = useCallback(() => {
    setIntroDismissed(true);
    ackIntro.mutate();
  }, [ackIntro]);

  const renderPost = useCallback(
    ({ item }: { item: FeedPost }) => (
      <View style={styles.cardWrap}>
        <PostCard post={item} />
        <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
      </View>
    ),
    [theme.colors.divider],
  );

  if (!communityOn) {
    return <FeatureDisabled title={communityName} />;
  }

  const empty = (
    <View
      style={[
        styles.empty,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider },
      ]}
    >
      <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons
          name={feed.isError ? 'cloud-offline-outline' : 'chatbubbles-outline'}
          size={26}
          color={theme.colors.primaryDeep}
        />
      </View>
      <AppText variant="h3" align="center">
        {feed.isError ? 'Masa yüklenemedi' : 'Masa henüz sessiz'}
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        {feed.isError
          ? 'Bağlantını kontrol edip tekrar dene.'
          : 'İlk konuyu sen aç — fikrini, önerini veya sorununu paylaş.'}
      </AppText>

      {feed.isError ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tekrar dene"
          onPress={refresh}
          style={({ pressed }) => [
            styles.emptyButton,
            { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Ionicons name="refresh" size={17} color={theme.colors.onPrimary} />
          <AppText variant="label" color="onPrimary">
            Tekrar dene
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );

  const notifyOff = notifyEnabled.data === false;
  const hero = (
    <View
      style={[
        styles.hero,
        { borderRadius: theme.radius.xl },
        theme.scheme === 'dark' ? theme.shadows.card : theme.shadows.floating,
      ]}
    >
      <LinearGradient
        colors={theme.gradients.primary}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[StyleSheet.absoluteFill, { borderRadius: theme.radius.xl }]}
      />
      <View style={styles.heroGlow} pointerEvents="none" />
      <View style={styles.heroTop}>
        <View style={styles.heroIcon}>
          <Ionicons name="chatbubbles" size={20} color="#FFFFFF" />
        </View>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: !notifyOff }}
          accessibilityLabel={
            notifyOff ? `${communityName} bildirimlerini aç` : `${communityName} bildirimlerini kapat`
          }
          onPress={toggleNotify}
          disabled={setNotify.isPending}
          hitSlop={8}
          style={({ pressed }) => [styles.heroPill, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Ionicons
            name={notifyOff ? 'notifications-off' : 'notifications'}
            size={13}
            color="#FFFFFF"
          />
          <AppText variant="caption" color="#FFFFFF">
            {notifyOff ? 'Bildirimler kapalı' : 'Bildirimler açık'}
          </AppText>
        </Pressable>
      </View>
      <AppText variant="overline" color="rgba(255,255,255,0.7)">
        ORTAK ALAN
      </AppText>
      <AppText variant="h2" color="#FFFFFF">
        {communityName}
      </AppText>
      <AppText variant="body" color="rgba(255,255,255,0.82)">
        Fikrini, önerini, sorununu yaz; herkes aynı masada buluşsun.
      </AppText>
    </View>
  );

  const listHeader = (
    <View>
      {hero}
      <CommunityComposer />
      {posts.length > 0 ? (
        <View style={styles.sectionHead}>
          <View style={[styles.sectionDot, { backgroundColor: theme.colors.primary }]} />
          <AppText variant="overline" color="textSecondary">
            SON PAYLAŞIMLAR
          </AppText>
        </View>
      ) : null}
    </View>
  );

  return (
    <Screen edges={['top', 'left', 'right']} padded={false} keyboardAware>
      <View style={styles.headerPad}>
        <ScreenHeader
          title={communityName}
          onBack={() => router.back()}
          right={
            feed.isRefetching && !feed.isFetchingNextPage ? (
              <ActivityIndicator size="small" color={theme.colors.primary} />
            ) : undefined
          }
        />
      </View>

      {feed.isLoading ? (
        <View style={styles.loading}>
          {[0, 1, 2].map((key) => (
            <View
              key={key}
              style={[
                styles.skeletonCard,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider },
              ]}
            >
              <View style={styles.skeletonHead}>
                <Skeleton height={42} width={42} radius={21} />
                <View style={styles.skeletonHeadText}>
                  <Skeleton height={12} width="45%" radius={4} />
                  <Skeleton height={10} width="30%" radius={4} />
                </View>
              </View>
              <Skeleton height={14} width="88%" radius={4} />
              <Skeleton height={14} width="62%" radius={4} />
            </View>
          ))}
        </View>
      ) : (
        <FlashList
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          data={posts}
          renderItem={renderPost}
          keyExtractor={(post) => post.id}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={empty}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          drawDistance={perf.listDrawDistance}
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (feed.hasNextPage && !feed.isFetchingNextPage) {
              void feed.fetchNextPage();
            }
          }}
          refreshControl={
            <QuickRefreshControl
              refreshing={manualRefreshing}
              onRefresh={refresh}
              tintColor={theme.colors.primary}
              colors={[theme.colors.primary]}
            />
          }
          ListFooterComponent={
            feed.isFetchingNextPage ? (
              <ActivityIndicator color={theme.colors.primary} style={styles.footerLoader} />
            ) : posts.length > 0 && !feed.hasNextPage ? (
              <AppText variant="caption" color="textTertiary" align="center" style={styles.endText}>
                Masadaki tüm paylaşımları gördün
              </AppText>
            ) : null
          }
        />
      )}

      <CommunityIntroCard visible={introVisible} onJoin={join} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerPad: {
    paddingHorizontal: 20,
  },
  hero: {
    marginHorizontal: 20,
    marginTop: 6,
    padding: 18,
    gap: 4,
    overflow: 'hidden',
  },
  heroGlow: {
    position: 'absolute',
    top: -60,
    right: -40,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  heroIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 4,
  },
  sectionDot: { width: 6, height: 6, borderRadius: 3 },
  listContent: {
    paddingBottom: 32,
  },
  // Akış sekmesiyle aynı iç boşluk: avatar/metin kenara yapışmasın.
  cardWrap: { paddingHorizontal: 20 },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  loading: {
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 18,
  },
  skeletonCard: {
    gap: 10,
    padding: 14,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  skeletonHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  skeletonHeadText: {
    flex: 1,
    gap: 6,
  },
  empty: {
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 20,
    marginTop: 16,
    paddingHorizontal: 24,
    paddingVertical: 32,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    marginTop: 4,
  },
  footerLoader: {
    marginVertical: 18,
  },
  endText: {
    marginVertical: 18,
  },
});
