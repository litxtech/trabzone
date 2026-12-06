import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Screen, ScreenHeader, TextField } from '@/components/ui';
import { VIDEO_CATEGORIES, VIDEO_SORTS } from '@/features/videos/constants';
import { VideoCard } from '@/features/videos/components/VideoCard';
import { useVideos } from '@/features/videos/hooks/use-videos';
import type { VideoSort } from '@/features/videos/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

/**
 * Uzun video keşfet sayfası: arama, sıralama (önerilen/yeni/popüler/
 * takip edilenler) ve kategori filtreleri. Sıralama yalnızca
 * görüntülenmeye değil etkileşim ve izlenme kalitesine dayanır.
 */
export default function VideosDiscoverScreen() {
  return (
    <FeatureGate feature="module.videos" title="Videolar">
      <VideosDiscoverScreenInner />
    </FeatureGate>
  );
}

function VideosDiscoverScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const [sort, setSort] = useState<VideoSort>('recommended');
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const videos = useVideos({
    sort,
    category,
    query: query.trim() || null,
    limit: 20,
  });
  const items = useMemo(
    () => videos.data?.pages.flatMap((page) => page.items) ?? [],
    [videos.data],
  );

  const chip = (active: boolean, label: string, onPress: () => void) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: active ? theme.colors.primary : theme.colors.surface,
          borderColor: active ? theme.colors.primary : theme.colors.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <AppText variant="caption" style={active ? { color: '#fff' } : undefined}>
        {label}
      </AppText>
    </Pressable>
  );

  return (
    <Screen>
      <ScreenHeader
        title="Uzun Videolar"
        onBack={() => router.back()}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Video yükle"
            onPress={() => router.push('/compose/video' as never)}
          >
            <Ionicons name="cloud-upload-outline" size={21} color={theme.colors.primary} />
          </Pressable>
        }
      />

      <View style={styles.search}>
        <TextField
          value={query}
          onChangeText={setQuery}
          placeholder="Video ara…"
          autoCapitalize="none"
          returnKeyType="search"
        />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        {VIDEO_SORTS.map((option) =>
          chip(sort === option.key, option.label, () => setSort(option.key)),
        )}
      </ScrollView>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        {chip(category === null, 'Tümü', () => setCategory(null))}
        {VIDEO_CATEGORIES.map((item) =>
          chip(category === item.code, item.label, () =>
            setCategory(category === item.code ? null : item.code),
          ),
        )}
      </ScrollView>

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => <VideoCard video={item} />}
        onEndReached={() => {
          if (videos.hasNextPage) {
            void videos.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.6}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="film-outline" size={30} color={theme.colors.textTertiary} />
            <AppText variant="body" color="textSecondary" align="center">
              {videos.isLoading ? 'Yükleniyor…' : 'Bu filtrede video yok — ilk videoyu sen yükle.'}
            </AppText>
          </View>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: 20, paddingBottom: 10 },
  chips: { paddingHorizontal: 20, gap: 8, paddingBottom: 8 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  list: { paddingHorizontal: 20, gap: 14, paddingBottom: 40, paddingTop: 6 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 40 },
});
