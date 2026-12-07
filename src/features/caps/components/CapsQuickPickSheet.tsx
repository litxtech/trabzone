import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppImage, AppText, GlassSheet, Skeleton } from '@/components/ui';
import { sortCapsByUsage, useCapsRecency } from '@/features/caps/caps-recency';
import { useMyCaps, useSavedCaps } from '@/features/caps/hooks/use-caps';
import type { CapsPost } from '@/features/caps/types';
import { publicMediaUrl } from '@/features/media/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

const COLS = 4;
const GAP = 6;

type Tab = 'mine' | 'saved';

/**
 * Sohbet içinden hızlı caps gönderimi — panel açılır, kapağa dokunulur,
 * mesaj anında 'share' balonu olarak düşer. Ayrı seçim/onay adımı yok.
 */
export function CapsQuickPickSheet({
  visible,
  onClose,
  onPick,
  title = 'Caps gönder',
  subtitle = 'Bir kapağa dokun — anında gönderilir',
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (post: CapsPost) => void;
  title?: string;
  subtitle?: string;
}) {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>('mine');

  // Panel component'i sohbet ekranında hep mount — sorgular arka planda
  // dolu bekler, kullanıcı düğmeye bastığında liste milisaniyeler içinde açılır.
  const mine = useMyCaps();
  const saved = useSavedCaps();
  const usage = useCapsRecency((state) => state.usage);
  const query = tab === 'mine' ? mine : saved;
  const items = useMemo(
    () => sortCapsByUsage(query.data?.pages.flatMap((page) => page.items) ?? [], usage),
    [query.data, usage],
  );

  // Kapakları disk önbelleğine al: panel açıldığında görseller ağ istemeden
  // anında boyanır; tekrar açılışlarda trafik oluşmaz.
  useEffect(() => {
    if (Platform.OS === 'web' || items.length === 0) {
      return;
    }
    const urls = items
      .slice(0, 24)
      .map((post) => publicMediaUrl('caps', post.thumb_path || post.image_path))
      .filter((url): url is string => Boolean(url));
    if (urls.length > 0) {
      void Image.prefetch(urls, 'disk');
    }
  }, [items]);

  // GlassSheet yatay padding'i 18+18; karo ölçüsü ona göre hesaplanır.
  const tile = Math.floor((Math.min(width, 560) - 36 - GAP * (COLS - 1)) / COLS);
  const gridHeight = tile * 2 + GAP;

  return (
    <GlassSheet
      visible={visible}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      animationType="none"
    >
      <View
        style={[styles.segment, { backgroundColor: theme.colors.surfaceMuted }]}
      >
        {(
          [
            { key: 'mine', label: "Caps'lerim" },
            { key: 'saved', label: 'Kaydedilenler' },
          ] as const
        ).map((item) => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              onPress={() => {
                haptics.selection();
                setTab(item.key);
              }}
              style={[
                styles.segmentItem,
                active && { backgroundColor: theme.colors.surface, ...theme.shadows.xs },
              ]}
            >
              <AppText
                variant="caption"
                style={{
                  color: active ? theme.colors.text : theme.colors.textSecondary,
                  fontWeight: active ? '700' : '500',
                }}
              >
                {item.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      {query.isLoading ? (
        <View style={[styles.grid, { height: gridHeight }]}>
          {Array.from({ length: COLS * 2 }).map((_, index) => (
            <Skeleton key={index} height={tile} width={tile} radius={10} />
          ))}
        </View>
      ) : items.length === 0 ? (
        <View style={[styles.empty, { height: gridHeight }]}>
          <Ionicons name="happy-outline" size={26} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textSecondary" align="center">
            {tab === 'mine'
              ? 'Henüz caps oluşturmadın.'
              : 'Kaydedilmiş caps yok.'}
          </AppText>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(post) => post.id}
          numColumns={COLS}
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={styles.grid}
          style={{ height: gridHeight }}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) {
              void query.fetchNextPage();
            }
          }}
          onEndReachedThreshold={0.5}
          renderItem={({ item }) => {
            const uri = publicMediaUrl('caps', item.thumb_path || item.image_path);
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.caption || 'Caps gönder'}
                onPress={() => {
                  haptics.tap();
                  onPick(item);
                }}
                style={({ pressed }) => [
                  styles.tile,
                  {
                    width: tile,
                    height: tile,
                    backgroundColor: theme.colors.surfaceMuted,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                {uri ? (
                  <AppImage
                    source={{ uri }}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    recycleKey={item.id}
                  />
                ) : (
                  <Ionicons
                    name="happy-outline"
                    size={18}
                    color={theme.colors.textTertiary}
                    style={styles.tileFallback}
                  />
                )}
              </Pressable>
            );
          }}
        />
      )}
    </GlassSheet>
  );
}

const styles = StyleSheet.create({
  segment: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    borderRadius: 10,
    padding: 2,
    gap: 2,
  },
  segmentItem: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  grid: { gap: GAP },
  tile: { borderRadius: 10, overflow: 'hidden' },
  tileFallback: { alignSelf: 'center', marginTop: '45%' },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
