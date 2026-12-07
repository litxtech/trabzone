import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText, IconButton, Screen } from '@/components/ui';
import { CapsCard } from '@/features/caps/components/CapsCard';
import {
  useCapsPostMutations,
  useCapsReorder,
  useMyCaps,
  useSavedCaps,
  useToggleCapsSave,
} from '@/features/caps/hooks/use-caps';
import { useVisibleIds } from '@/features/caps/hooks/use-visible-ids';
import type { CapsPost } from '@/features/caps/types';
import { useMeasuredWidth } from '@/hooks/use-measured-width';
import { useTheme } from '@/theme/ThemeProvider';
import { toMessage } from '@/utils/error-message';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const GRID_GAP = 8;
const TABS = [
  { key: 'mine', label: 'Oluşturduklarım' },
  { key: 'saved', label: 'Kaydedilenler' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

/** "Caps'lerim": kullanıcının ürettiği ve kaydettiği caps'ler. */
export default function MyCapsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<TabKey>('mine');
  const [manage, setManage] = useState(false);
  // Taşıma sırası sunucuya yazılana dek ekranı iyimser sıra besler.
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);

  const mine = useMyCaps();
  const saved = useSavedCaps();
  const active = tab === 'mine' ? mine : saved;
  const postMutations = useCapsPostMutations();
  const toggleSave = useToggleCapsSave();
  const reorder = useCapsReorder();

  const items = useMemo(
    () => active.data?.pages.flatMap((page) => page.items) ?? [],
    [active.data],
  );
  const orderedItems = useMemo(() => {
    if (tab !== 'mine' || !localOrder?.length) {
      return items;
    }
    const byId = new Map(items.map((item) => [item.id, item]));
    const placed = localOrder
      .map((id) => byId.get(id))
      .filter((item): item is CapsPost => Boolean(item));
    const rest = items.filter((item) => !localOrder.includes(item.id));
    return [...placed, ...rest];
  }, [items, localOrder, tab]);
  const { visible, onViewableItemsChanged, viewabilityConfig } = useVisibleIds<CapsPost>();
  // Izgara genişliği `onLayout` ile ölçülür — pencere genişliği Screen +
  // liste padding'lerini içermez, son sütun sağ kenarın altında kesiliyordu.
  const grid = useMeasuredWidth(
    Math.max(1, width - theme.layout.screenPadding * 2),
  );
  const cardWidth = (grid.width - 32 - GRID_GAP) / 2;

  const toggleManage = () => {
    haptics.selection();
    setLocalOrder(null);
    setManage((value) => !value);
  };

  const moveCaps = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    const ids = orderedItems.map((item) => item.id);
    if (target < 0 || target >= ids.length) {
      return;
    }
    const next = [...ids];
    const moving = next[index]!;
    next[index] = next[target]!;
    next[target] = moving;
    haptics.selection();
    setLocalOrder(next);
    reorder.mutate(next, {
      onError: (error) => {
        setLocalOrder(null);
        Alert.alert('Sıralanamadı', toMessage(error));
      },
    });
  };

  const removeCaps = (post: CapsPost) => {
    haptics.tap();
    if (tab === 'saved') {
      toggleSave.mutate(post.id, {
        onError: (error) => Alert.alert('Kaldırılamadı', toMessage(error)),
      });
      return;
    }
    Alert.alert('Caps silinsin mi?', 'Caps, Caps’lerim listenden ve akıştan kaldırılır.', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () =>
          postMutations.remove.mutate(post.id, {
            onSuccess: () => setLocalOrder((cur) => cur?.filter((id) => id !== post.id) ?? null),
            onError: (error) => Alert.alert('Silinemedi', toMessage(error)),
          }),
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
        <AppText variant="h3">Caps’lerim</AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={manage ? 'Düzenlemeyi bitir' : 'Caps’leri düzenle'}
          onPress={toggleManage}
          hitSlop={8}
          style={styles.manageToggle}
        >
          <AppText variant="label" color={manage ? 'primary' : 'textSecondary'}>
            {manage ? 'Bitti' : 'Düzenle'}
          </AppText>
        </Pressable>
      </View>

      <View style={[styles.segment, { backgroundColor: theme.colors.surfaceMuted }]}>
        {TABS.map((item) => {
          const isActive = tab === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              onPress={() => {
                haptics.selection();
                setLocalOrder(null);
                setTab(item.key);
              }}
              style={[
                styles.segmentItem,
                isActive && { backgroundColor: theme.colors.surface, ...theme.shadows.xs },
              ]}
            >
              <AppText
                variant="caption"
                style={{
                  color: isActive ? theme.colors.text : theme.colors.textSecondary,
                  fontWeight: isActive ? '700' : '500',
                }}
              >
                {item.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      <FlatList
        onLayout={grid.onLayout}
        data={orderedItems}
        keyExtractor={(item: CapsPost) => item.id}
        numColumns={2}
        columnWrapperStyle={{ gap: GRID_GAP }}
        viewabilityConfig={viewabilityConfig}
        onViewableItemsChanged={onViewableItemsChanged}
        contentContainerStyle={styles.grid}
        renderItem={({ item, index }) => (
          <View style={{ width: cardWidth }}>
            <CapsCard
              post={item}
              width={cardWidth}
              active={visible.has(item.id)}
              onPress={manage ? () => undefined : (p) => router.push(`/caps/${p.id}` as never)}
              onLongPress={manage ? undefined : () => setManage(true)}
            />
            {tab === 'mine' && item.save_count > 0 ? (
              <View pointerEvents="none" style={styles.savedChip}>
                <Ionicons name="bookmark" size={9} color="#FFFFFF" />
                <AppText variant="caption" color="#FFFFFF" style={styles.savedChipText}>
                  {item.save_count}
                </AppText>
              </View>
            ) : null}
            {manage ? (
              <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={tab === 'mine' ? 'Caps’i sil' : 'Kaydedilenlerden çıkar'}
                  onPress={() => removeCaps(item)}
                  hitSlop={8}
                  style={[styles.manageBadge, { backgroundColor: theme.colors.danger }]}
                >
                  <Ionicons name={tab === 'mine' ? 'trash' : 'close'} size={13} color="#FFFFFF" />
                </Pressable>
                {tab === 'mine' ? (
                  <View style={styles.moveRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Öne al"
                      disabled={index === 0}
                      onPress={() => moveCaps(index, -1)}
                      hitSlop={6}
                      style={[
                        styles.moveBtn,
                        {
                          backgroundColor: theme.colors.surface,
                          borderColor: theme.colors.border,
                          opacity: index === 0 ? 0.35 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="chevron-back" size={15} color={theme.colors.text} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Geriye al"
                      disabled={index === orderedItems.length - 1}
                      onPress={() => moveCaps(index, 1)}
                      hitSlop={6}
                      style={[
                        styles.moveBtn,
                        {
                          backgroundColor: theme.colors.surface,
                          borderColor: theme.colors.border,
                          opacity: index === orderedItems.length - 1 ? 0.35 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="chevron-forward" size={15} color={theme.colors.text} />
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        )}
        onEndReached={() => {
          if (active.hasNextPage && !active.isFetchingNextPage) {
            void active.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          <View style={styles.empty}>
            <AppText variant="body" color="textSecondary" align="center">
              {tab === 'mine' ? 'Henüz caps oluşturmadın.' : 'Kaydedilmiş caps yok.'}
            </AppText>
            {tab === 'mine' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/caps/create' as never)}
                style={({ pressed }) => [
                  styles.createBtn,
                  { backgroundColor: theme.colors.primary, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <AppText variant="label" color="onPrimary">
                  Caps oluştur
                </AppText>
              </Pressable>
            ) : null}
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
  manageToggle: { minWidth: 36, alignItems: 'flex-end' },
  segment: {
    flexDirection: 'row',
    marginHorizontal: 16,
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  segmentItem: {
    flex: 1,
    borderRadius: 9,
    alignItems: 'center',
    paddingVertical: 7,
  },
  grid: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: GRID_GAP },
  empty: { alignItems: 'center', gap: 14, paddingTop: 60, paddingHorizontal: 24 },
  createBtn: { borderRadius: 12, paddingHorizontal: 18, paddingVertical: 11 },
  savedChip: {
    position: 'absolute',
    top: 7,
    left: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(4,8,18,0.72)',
  },
  savedChipText: { fontSize: 10, fontWeight: '700' },
  manageBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveRow: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  moveBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
