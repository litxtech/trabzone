import { useMemo } from 'react';
import {
  Alert,
  FlatList,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import { AppText, IconButton, Screen } from '@/components/ui';
import { CapsCard } from '@/features/caps/components/CapsCard';
import {
  useCapsCollectionItems,
  useCapsCollectionMutations,
} from '@/features/caps/hooks/use-caps';
import { useVisibleIds } from '@/features/caps/hooks/use-visible-ids';
import type { CapsPost } from '@/features/caps/types';
import { useMeasuredWidth } from '@/hooks/use-measured-width';
import { useTheme } from '@/theme/ThemeProvider';
import { toMessage } from '@/utils/error-message';
import { useRouter } from '@/utils/router';

const GRID_GAP = 8;

/** Tek koleksiyonun içeriği: iki sütunlu caps ızgarası; uzun bas → çıkar. */
export default function CapsCollectionDetailScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const collectionId = typeof id === 'string' ? id : '';

  const items = useCapsCollectionItems(collectionId);
  const { visible, onViewableItemsChanged, viewabilityConfig } = useVisibleIds<CapsPost>();
  const mutations = useCapsCollectionMutations();

  const posts = useMemo(
    () => items.data?.pages.flatMap((page) => page.items) ?? [],
    [items.data],
  );
  // Izgara genişliği `onLayout` ile ölçülür — pencere genişliği Screen +
  // liste padding'lerini içermez, son sütun sağ kenarın altında kesiliyordu.
  const grid = useMeasuredWidth(
    Math.max(1, width - theme.layout.screenPadding * 2),
  );
  const cardWidth = (grid.width - 32 - GRID_GAP) / 2;

  const removeItem = (post: CapsPost) => {
    Alert.alert('Koleksiyondan çıkar', 'Bu caps koleksiyondan çıkarılsın mı?', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Çıkar',
        style: 'destructive',
        onPress: () =>
          mutations.removeItem.mutate(
            { collectionId, postId: post.id },
            { onError: (error) => Alert.alert('Çıkarılamadı', toMessage(error)) },
          ),
      },
    ]);
  };

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <View style={styles.header}>
        <IconButton
          name="chevron-back"
          accessibilityLabel="Geri"
          variant="surface"
          size={20}
          onPress={() => router.back()}
        />
        <AppText variant="h3" numberOfLines={1} style={{ flexShrink: 1 }}>
          {typeof name === 'string' && name ? name : 'Koleksiyon'}
        </AppText>
        <View style={{ width: 36 }} />
      </View>

      <FlatList
        onLayout={grid.onLayout}
        data={posts}
        keyExtractor={(item) => item.id}
        numColumns={2}
        columnWrapperStyle={{ gap: GRID_GAP }}
        viewabilityConfig={viewabilityConfig}
        onViewableItemsChanged={onViewableItemsChanged}
        contentContainerStyle={styles.grid}
        renderItem={({ item }) => (
          <CapsCard
            post={item}
            width={cardWidth}
            onPress={(p) => router.push(`/caps/${p.id}` as never)}
            onLongPress={removeItem}
          active={visible.has(item.id)}
          />
        )}
        onEndReached={() => {
          if (items.hasNextPage && !items.isFetchingNextPage) {
            void items.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          <View style={styles.empty}>
            <AppText variant="body" color="textSecondary" align="center">
              Bu koleksiyonda henüz caps yok.
            </AppText>
            <AppText variant="caption" color="textTertiary" align="center">
              Caps detayındaki menüden “Koleksiyona ekle” ile ekleyebilirsin.
            </AppText>
          </View>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  grid: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: GRID_GAP },
  empty: { alignItems: 'center', gap: 10, paddingTop: 70, paddingHorizontal: 30 },
});
