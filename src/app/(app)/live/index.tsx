import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar, IconButton, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { LiveElapsedText } from '@/features/live/components/LiveElapsedText';
import { LiveRoomMedia } from '@/features/live/components/LiveRoomMedia';
import { INITIAL_LIVE_MEDIA_STATE, type LiveMediaState } from '@/features/live/components/live-media-types';
import { useActiveLiveStreams, useLiveStreamToken, useMyLiveParticipation } from '@/features/live/hooks/use-live';
import { useWatchedLiveIds } from '@/features/live/live-watch-store';
import type { LiveStreamCard } from '@/features/live/types';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

function formatViewerCount(count: number): string {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(1).replace('.', ',')}B`;
  }
  return String(count);
}

/** Kart yüzü: CANLI rozeti üstte, ad/başlık/izleyici altta. */
function CardFace({
  hostName,
  title,
  viewers,
  verified,
  startedAt,
  roleTag,
}: {
  hostName: string;
  title: string;
  viewers: number;
  verified?: boolean;
  startedAt: string;
  roleTag?: string;
}) {
  return (
    <>
      <View style={styles.topRow} pointerEvents="none">
        <View style={styles.liveBadgeRow}>
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <AppText variant="caption" color="#FFFFFF" style={styles.liveBadgeText}>
              CANLI
            </AppText>
          </View>
          <LiveElapsedText startedAt={startedAt} />
        </View>
        {roleTag ? (
          <View style={styles.roleBadge}>
            <AppText variant="caption" color="#FFFFFF">
              {roleTag}
            </AppText>
          </View>
        ) : null}
      </View>

      <LinearGradient
        colors={['rgba(4,8,18,0)', 'rgba(4,8,18,0.55)', 'rgba(4,8,18,0.92)']}
        locations={[0.35, 0.68, 1]}
        style={styles.scrim}
        pointerEvents="none"
      />

      <View style={styles.bottom} pointerEvents="none">
        <View style={styles.nameRow}>
          <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={styles.nameText}>
            {hostName}
          </AppText>
          {verified ? <VerifiedBadge name="checkmark-circle" size={13} color="#7FB2FF" /> : null}
        </View>
        <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={2}>
          {title || 'Canlı yayın'}
        </AppText>
        <View style={styles.metaRow}>
          <Ionicons name="eye" size={12} color="rgba(255,255,255,0.8)" />
          <AppText variant="caption" color="rgba(255,255,255,0.85)">
            {formatViewerCount(viewers)} izleyici
          </AppText>
        </View>
      </View>
    </>
  );
}

function StreamCard({
  stream,
  isMine,
  isGuest,
  onPress,
}: {
  stream: LiveStreamCard;
  isMine: boolean;
  isGuest?: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const fullName = `${stream.host_first_name} ${stream.host_last_name}`.trim();
  const hostName = fullName || stream.host_username;
  const avatarUrl = mediaPublicUrl('avatar', stream.host_avatar_path);
  const viewers = Math.max(stream.viewer_count, stream.peak_viewer_count);

  // Kendi yayınıma/konuk olduğum yayına önizleme bağlantısı açılmaz:
  // aynı LiveKit kimliğiyle ikinci bağlantı sunucuda yayıncı/konuk
  // oturumunu "duplicate identity" ile düşürür (signal stream hatası).
  const isSelfStream = isMine || Boolean(isGuest);
  const token = useLiveStreamToken(stream.id, !isSelfStream);
  const [, setMedia] = useState<LiveMediaState>(INITIAL_LIVE_MEDIA_STATE);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${hostName} yayını`}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.card,
        {
          borderColor: isMine ? theme.colors.primary : 'rgba(255,255,255,0.12)',
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.fallback} pointerEvents="none">
        <Avatar uri={avatarUrl} name={hostName} size={80} recycleKey={stream.host_id} />
      </View>
      {token.data && !isSelfStream ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <LiveRoomMedia
            serverUrl={token.data.url}
            token={token.data.token}
            role="viewer"
            muted
            onStateChange={setMedia}
          />
        </View>
      ) : null}

      <CardFace
        hostName={hostName}
        title={stream.title}
        viewers={viewers}
        verified={stream.host_is_verified}
        startedAt={stream.started_at}
        roleTag={isMine ? 'Senin' : isGuest ? 'Konuk' : undefined}
      />
    </Pressable>
  );
}

/** Aktif canlı yayınlar: 2 sütunlu büyük kart ızgarası + sağ üst "+" butonu. */
export default function LiveStreamsScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const streams = useActiveLiveStreams();
  const uid = useAuthStore((state) => state.session?.user?.id);
  const participation = useMyLiveParticipation(uid);
  const watchedIds = useWatchedLiveIds();

  const items = (streams.data ?? []).filter((stream) => !watchedIds.has(stream.id));
  const myStream = uid ? items.find((stream) => stream.host_id === uid) : undefined;
  // Ortak yayında konuk olunan yayın da grid'de işaretlenir.
  const guestStreamId =
    participation?.status === 'joined' && participation.stream_id !== myStream?.id
      ? participation.stream_id
      : null;

  const openBroadcast = useCallback(() => {
    if (myStream) {
      router.push(`/live/broadcast/${myStream.id}` as never);
      return;
    }
    if (guestStreamId) {
      router.push(`/live/broadcast/${guestStreamId}` as never);
      return;
    }
    router.push('/live/start' as never);
  }, [guestStreamId, myStream, router]);

  const renderItem = useCallback(
    ({ item }: { item: LiveStreamCard }) => (
      <StreamCard
        stream={item}
        isMine={item.host_id === uid}
        isGuest={item.id === guestStreamId}
        onPress={() =>
          // Kendi yayınıma/konuk olduğum yayına dokununca izleyici ekranı
          // değil yayıncı ekranı açılır (aynı LiveKit kimliği çakışmasın).
          item.host_id === uid || item.id === guestStreamId
            ? router.push(`/live/broadcast/${item.id}` as never)
            : router.push(`/live/${item.id}` as never)
        }
      />
    ),
    [guestStreamId, router, uid],
  );

  const liveOn = useFeature('module.live');
  if (!liveOn) {
    return <FeatureDisabled title="Canlı Yayın" />;
  }

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader
        title="Canlı Yayınlar"
        subtitle="Şu an yayında olanlar"
        onBack={() => {
          if (router.canGoBack()) {
            router.back();
          } else {
            router.replace('/feed' as never);
          }
        }}
        right={
          <IconButton
            name="add"
            accessibilityLabel={myStream || guestStreamId ? 'Yayına dön' : 'Yayın başlat'}
            variant="soft"
            onPress={openBroadcast}
          />
        }
      />

      {streams.isLoading ? (
        <View style={styles.grid}>
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} height={240} radius={20} style={styles.skeletonCard} />
          ))}
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="videocam-outline" size={30} color={theme.colors.textTertiary} />
              <AppText variant="body" color="textSecondary" align="center">
                Şu an canlı yayın yok — ilk yayını sen başlat.
              </AppText>
            </View>
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  gridRow: { gap: 12 },
  gridContent: { paddingBottom: 24, flexGrow: 1 },
  skeletonCard: { width: '48%' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 32 },
  card: {
    flex: 1,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    // Büyük 2'li pencereler: video tüm kartı kaplar.
    aspectRatio: 0.66,
    backgroundColor: 'rgba(11,16,32,0.4)',
  },
  fallback: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topRow: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  liveBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 6,
    backgroundColor: '#E5484D',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  liveDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: '#FFFFFF' },
  liveBadgeText: { fontWeight: '700', letterSpacing: 0.6, fontSize: 10 },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%' },
  bottom: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    gap: 2,
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  nameText: { flexShrink: 1 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  roleBadge: {
    borderRadius: 999,
    backgroundColor: '#4169F5',
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
});
