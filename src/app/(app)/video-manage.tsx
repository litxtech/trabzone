import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Screen, ScreenHeader } from '@/components/ui';
import { VIDEO_CATEGORIES, VIDEO_CATEGORY_LABEL } from '@/features/videos/constants';
import { VideoCard } from '@/features/videos/components/VideoCard';
import { VideoStatsPanel } from '@/features/videos/components/VideoStatsPanel';
import { useDeleteVideo, useMyVideos, useUpdateVideo } from '@/features/videos/hooks/use-videos';
import type { VideoCard as VideoCardType, VideoVisibility } from '@/features/videos/types';
import { SafetySheet } from '@/features/safety/components/SafetySheet';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

/**
 * Video sahibi yönetim paneli: düzenle (başlık/açıklama/kategori/
 * görünürlük/yorum kilidi), istatistik, yayından kaldır ve silme.
 */
export default function VideoManageScreen() {
  return (
    <FeatureGate feature="module.videos" title="Video yönetimi">
      <VideoManageScreenInner />
    </FeatureGate>
  );
}

function VideoManageScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const videos = useMyVideos();
  const updateVideo = useUpdateVideo();
  const deleteVideo = useDeleteVideo();
  const [editing, setEditing] = useState<VideoCardType | null>(null);
  const [statsFor, setStatsFor] = useState<string | null>(null);

  const items = useMemo(
    () => videos.data?.pages.flatMap((page) => page.items) ?? [],
    [videos.data],
  );

  const visibilityLabel = (v: VideoVisibility) =>
    v === 'public' ? 'Herkese açık' : v === 'followers' ? 'Bağlantılar' : v === 'private' ? 'Özel' : 'Taslak';

  const cycleVisibility = (video: VideoCardType) => {
    const order: VideoVisibility[] = ['public', 'followers', 'private', 'draft'];
    const next = order[(order.indexOf(video.visibility) + 1) % order.length];
    haptics.selection();
    void updateVideo.mutateAsync({ videoId: video.id, visibility: next });
  };

  const confirmDelete = (video: VideoCardType) => {
    Alert.alert(
      'Videoyu sil',
      '“' + video.title + '” kalıcı olarak kaldırılacak. Emin misin?',
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: () => void deleteVideo.mutateAsync(video.id),
        },
      ],
    );
  };

  const editRow = (
    icon: React.ComponentProps<typeof Ionicons>['name'],
    label: string,
    hint: string | null,
    onPress: () => void,
  ) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.editRow,
        { borderColor: theme.colors.border, opacity: pressed ? 0.75 : 1 },
      ]}
    >
      <Ionicons name={icon} size={17} color={theme.colors.textSecondary} />
      <View style={styles.editText}>
        <AppText variant="body">{label}</AppText>
        {hint ? (
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {hint}
          </AppText>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={15} color={theme.colors.textTertiary} />
    </Pressable>
  );

  return (
    <Screen>
      <ScreenHeader
        title="Videolarım"
        subtitle="Yükleme, düzenleme ve istatistik"
        onBack={() => router.back()}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yeni video yükle"
            onPress={() => router.push('/compose/video' as never)}
          >
            <Ionicons name="add-circle-outline" size={22} color={theme.colors.primary} />
          </Pressable>
        }
      />

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        onEndReached={() => {
          if (videos.hasNextPage) {
            void videos.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.6}
        renderItem={({ item }) => (
          <View style={styles.item}>
            <VideoCard video={item} />
            <View style={styles.itemActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setStatsFor(item.id)}
                style={({ pressed }) => [styles.itemAction, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="stats-chart-outline" size={14} color={theme.colors.primary} />
                <AppText variant="caption" color="primary">
                  İstatistik
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setEditing(item)}
                style={({ pressed }) => [styles.itemAction, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="create-outline" size={14} color={theme.colors.textSecondary} />
                <AppText variant="caption" color="textSecondary">
                  Düzenle
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => confirmDelete(item)}
                style={({ pressed }) => [styles.itemAction, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="trash-outline" size={14} color={theme.colors.danger} />
                <AppText variant="caption" color="danger">
                  Sil
                </AppText>
              </Pressable>
            </View>
          </View>
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="film-outline" size={30} color={theme.colors.textTertiary} />
            <AppText variant="body" color="textSecondary" align="center">
              {videos.isLoading ? 'Yükleniyor…' : 'Henüz video yüklemedin.'}
            </AppText>
          </View>
        }
      />

      {/* Hızlı düzenleme: görünürlük ve yorum kilidi tek dokunuşla. */}
      <SafetySheet
        visible={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.title ?? 'Videoyu düzenle'}
      >
        {editing
          ? [
              editRow(
                'eye-outline',
                `Görünürlük: ${visibilityLabel(editing.visibility)}`,
                'Değiştirmek için dokun',
                () => cycleVisibility(editing),
              ),
              editRow(
                editing.comments_locked ? 'chatbubble-outline' : 'chatbubble-ellipses-outline',
                editing.comments_locked ? 'Yorumları aç' : 'Yorumları kapat',
                editing.comments_locked
                  ? 'İzleyenler tekrar yorum yazabilsin'
                  : 'Yeni yorumları engelle',
                () =>
                  void updateVideo.mutateAsync({
                    videoId: editing.id,
                    commentsLocked: !editing.comments_locked,
                  }),
              ),
              editRow(
                'grid-outline',
                `Kategori: ${VIDEO_CATEGORY_LABEL[editing.category] ?? editing.category}`,
                null,
                () => {
                  const index = VIDEO_CATEGORIES.findIndex(
                    (item) => item.code === editing.category,
                  );
                  const next =
                    VIDEO_CATEGORIES[(index + 1) % VIDEO_CATEGORIES.length]?.code ?? 'other';
                  void updateVideo.mutateAsync({ videoId: editing.id, category: next });
                },
              ),
              editRow('trash-outline', 'Videoyu sil', 'Kalıcı olarak kaldır', () => {
                setEditing(null);
                confirmDelete(editing);
              }),
            ]
          : null}
      </SafetySheet>

      <VideoStatsPanel videoId={statsFor} visible={!!statsFor} onClose={() => setStatsFor(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: 20, gap: 16, paddingBottom: 40 },
  item: { gap: 8 },
  itemActions: { flexDirection: 'row', gap: 18, paddingHorizontal: 4 },
  itemAction: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 40 },
  editRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  editText: { flex: 1, gap: 1 },
});
