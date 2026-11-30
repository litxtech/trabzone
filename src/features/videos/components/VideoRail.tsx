import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useVideos } from '../hooks/use-videos';
import { VideoCard } from './VideoCard';

/**
 * Ana sayfa "Uzun Videolar" rayı: yatay kaydırmalı kompakt kartlar.
 * "Tümü" tam keşfet sayfasına gider; kartlar oynatıcı sayfasını açar.
 */
export function VideoRail() {
  const { theme } = useTheme();
  const router = useRouter();
  const videos = useVideos({ sort: 'recommended', limit: 10 });
  const items = useMemo(
    () => videos.data?.pages.flatMap((page) => page.items) ?? [],
    [videos.data],
  );

  if (!videos.isLoading && items.length === 0) {
    return null;
  }

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={[styles.titleIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="film-outline" size={14} color={theme.colors.primary} />
          </View>
          <AppText variant="bodyStrong">Uzun Videolar</AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tüm uzun videolar"
          onPress={() => {
            haptics.tap();
            router.push('/videos' as never);
          }}
          style={({ pressed }) => [
            styles.allButton,
            { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.75 : 1 },
          ]}
        >
          <AppText variant="caption" color="primaryDeep">
            Tümü
          </AppText>
          <Ionicons name="chevron-forward" size={12} color={theme.colors.primaryDeep} />
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rail}
      >
        {items.map((video) => (
          <VideoCard key={video.id} video={video} compact width={250} />
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { paddingTop: 4, paddingBottom: 12, gap: 10 },
  header: {
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titleIcon: {
    width: 26,
    height: 26,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  allButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  rail: { paddingHorizontal: 20, gap: 12 },
});
