import Ionicons from '@expo/vector-icons/Ionicons';
import { FlashList } from '@shopify/flash-list';
import { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppImage, AppText, Avatar, IconButton, Screen } from '@/components/ui';
import { CapsCard } from '@/features/caps/components/CapsCard';
import { CapsPreviewSheet } from '@/features/caps/components/CapsPreviewSheet';
import { CAPS_SORTS } from '@/features/caps/constants';
import {
  useCapsCategories,
  useCapsFeed,
  useCapsTopUsed,
} from '@/features/caps/hooks/use-caps';
import { useVisibleIds } from '@/features/caps/hooks/use-visible-ids';
import type { CapsPost, CapsSort, CapsTopUsedPost } from '@/features/caps/types';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const GRID_GAP = 8;

/** CAPS ana merkezi: arama + kategori + sıralama + iki sütunlu keşif. */
export default function CapsHubScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const enabled = useFeature('module.caps');

  const [sort, setSort] = useState<CapsSort>('explore');
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<CapsPost | null>(null);

  const categories = useCapsCategories(enabled);
  const feed = useCapsFeed(sort, category, query);
  const { visible, onViewableItemsChanged, viewabilityConfig } = useVisibleIds<CapsPost>();
  const topUsed = useCapsTopUsed(20, enabled);
  const items = useMemo(
    () => feed.data?.pages.flatMap((page) => page.items) ?? [],
    [feed.data],
  );

  // Dokunma hızlı önizleme panelini açar — sahip ve "Caps'ime ekle"
  // orada görünür; detay sayfasına gidilmez.
  const openPost = (post: CapsPost) => {
    haptics.tap();
    setPreview(post);
  };

  if (!enabled) {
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
          <AppText variant="h3">Caps</AppText>
          <View style={{ width: 36 }} />
        </View>
        <View style={styles.center}>
          <Ionicons name="lock-closed-outline" size={30} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Caps şu anda kapalı.
          </AppText>
        </View>
      </Screen>
    );
  }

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
        <AppText variant="h3">Caps</AppText>
        <View style={styles.headerActions}>
          <IconButton
            name="albums-outline"
            accessibilityLabel="Koleksiyonlarım"
            variant="surface"
            size={20}
            onPress={() => router.push('/caps/collections' as never)}
          />
          <IconButton
            name="person-outline"
            accessibilityLabel="Caps'lerim"
            variant="surface"
            size={20}
            onPress={() => router.push('/caps/mine' as never)}
          />
        </View>
      </View>

      {/* Arama */}
      <View
        style={[
          styles.search,
          { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
        ]}
      >
        <Ionicons name="search" size={16} color={theme.colors.textTertiary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => setQuery(search.trim())}
          returnKeyType="search"
          placeholder="Caps, üretici veya kategori ara"
          placeholderTextColor={theme.colors.textTertiary}
          style={[styles.searchInput, { color: theme.colors.text }]}
        />
        {search ? (
          <Pressable
            onPress={() => {
              setSearch('');
              setQuery('');
            }}
            accessibilityRole="button"
            accessibilityLabel="Aramayı temizle"
          >
            <Ionicons name="close-circle" size={16} color={theme.colors.textTertiary} />
          </Pressable>
        ) : null}
      </View>

      {/* Tek satır filtre çubuğu: sıralama + kategori — aramanın hemen altında.
          ScrollView base stili flexGrow:1 oldugundan dikeyde genislememesi icin
          flexGrow:0 sart. */}
      <ScrollView
        horizontal
        style={styles.chipsBar}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        {CAPS_SORTS.map((item) => {
          const active = sort === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => {
                haptics.selection();
                setSort(item.key);
              }}
              accessibilityRole="button"
              style={[
                styles.chip,
                {
                  backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted,
                  borderColor: active ? theme.colors.primary : theme.colors.border,
                },
              ]}
            >
              <AppText
                variant="caption"
                style={{
                  color: active ? '#fff' : theme.colors.text,
                  fontWeight: '600',
                }}
              >
                {item.label}
              </AppText>
            </Pressable>
          );
        })}

        <View style={[styles.chipDivider, { backgroundColor: theme.colors.border }]} />

        <Pressable
          onPress={() => {
            haptics.selection();
            setCategory(null);
          }}
          style={[
            styles.chip,
            {
              backgroundColor: !category ? theme.colors.primarySoft : theme.colors.surfaceMuted,
              borderColor: !category ? theme.colors.primary : theme.colors.border,
            },
          ]}
          accessibilityRole="button"
        >
          <AppText
            variant="caption"
            style={{ color: !category ? theme.colors.primaryDeep : theme.colors.text, fontWeight: '600' }}
          >
            Tümü
          </AppText>
        </Pressable>
        {(categories.data ?? []).map((item) => {
          const active = category === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => {
                haptics.selection();
                setCategory(active ? null : item.key);
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? theme.colors.primarySoft : theme.colors.surfaceMuted,
                  borderColor: active ? theme.colors.primary : theme.colors.border,
                },
              ]}
              accessibilityRole="button"
            >
              <Ionicons
                name={item.icon as never}
                size={12}
                color={active ? theme.colors.primaryDeep : theme.colors.textSecondary}
              />
              <AppText
                variant="caption"
                style={{
                  color: active ? theme.colors.primaryDeep : theme.colors.text,
                  fontWeight: '600',
                }}
              >
                {item.label_tr}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      <FlashList
        data={items}
        keyExtractor={(post) => post.id}
        masonry
        optimizeItemArrangement={false}
        numColumns={4}
        extraData={visible}
        contentContainerStyle={styles.grid}
        onEndReached={() => {
          if (feed.hasNextPage && !feed.isFetchingNextPage) {
            void feed.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.6}
        viewabilityConfig={viewabilityConfig}
        onViewableItemsChanged={onViewableItemsChanged}
        refreshing={feed.isRefetching}
        onRefresh={() => void feed.refetch()}
        renderItem={({ item }) => (
          <View style={styles.gridCell}>
            <CapsCard
              post={item}
              width="100%"
              onPress={openPost}
              compact
              active={visible.has(item.id)}
            />
          </View>
        )}
        ListHeaderComponent={
          (topUsed.data?.length ?? 0) > 0 ? (
            <TopUsedStrip items={topUsed.data ?? []} />
          ) : undefined
        }
        ListEmptyComponent={
          feed.isLoading ? (
            <AppText variant="body" color="textSecondary" align="center" style={styles.empty}>
              Caps’ler yükleniyor…
            </AppText>
          ) : feed.isError ? (
            <View style={styles.emptyState}>
              <View style={[styles.emptyIcon, { backgroundColor: theme.colors.dangerSoft }]}>
                <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.danger} />
              </View>
              <AppText variant="bodyStrong" align="center">
                Caps’ler yüklenemedi
              </AppText>
              <AppText variant="body" color="textSecondary" align="center">
                Bağlantını kontrol edip tekrar dene.
              </AppText>
              <Pressable
                accessibilityRole="button"
                onPress={() => void feed.refetch()}
                style={[styles.emptyCta, { backgroundColor: theme.colors.primary }]}
              >
                <AppText variant="label" style={{ color: '#fff' }}>
                  Tekrar dene
                </AppText>
              </Pressable>
            </View>
          ) : (
            // Kompakt boş durum — yönlendirici
            <View style={styles.emptyState}>
              <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="happy-outline" size={24} color={theme.colors.primaryDeep} />
              </View>
              <AppText variant="bodyStrong" align="center">
                {query
                  ? 'Sonuç bulunamadı'
                  : category
                    ? 'Bu kategoride henüz caps yok'
                    : 'Henüz caps yok'}
              </AppText>
              <AppText variant="body" color="textSecondary" align="center">
                {query || category
                  ? 'Farklı bir arama veya kategori dene.'
                  : 'İlk caps’ini hazır şablonlardan saniyeler içinde oluştur ve toplulukla paylaş.'}
              </AppText>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptics.tap();
                  router.push('/caps/create' as never);
                }}
                style={[styles.emptyCta, { backgroundColor: theme.colors.primary }]}
              >
                <Ionicons name="add" size={16} color="#fff" />
                <AppText variant="label" style={{ color: '#fff' }}>
                  Caps Oluştur
                </AppText>
              </Pressable>
            </View>
          )
        }
      />

      {/* Caps Oluştur — altta sabit, güvenli alanlı tam genişlik buton */}
      <View
        pointerEvents="box-none"
        style={[styles.fabBar, { paddingBottom: insets.bottom + 10 }]}
      >
        <Pressable
          onPress={() => {
            haptics.tap();
            router.push('/caps/create' as never);
          }}
          accessibilityRole="button"
          accessibilityLabel="Caps oluştur"
          style={({ pressed }) => [
            styles.fab,
            {
              backgroundColor: theme.colors.primary,
              borderRadius: theme.radius.lg,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Ionicons name="add" size={20} color="#fff" />
          <AppText variant="bodyStrong" style={{ color: '#fff' }}>
            Caps Oluştur
          </AppText>
        </Pressable>
      </View>

      <CapsPreviewSheet post={preview} onClose={() => setPreview(null)} />
    </Screen>
  );
}

/**
 * Sevilen Capslar — kaç farklı kişinin kullandığına göre sıralı yatay şerit.
 * Kartlar salt gösterimdir: dokunma hiçbir şey açmaz (kullanıcı kararı).
 */
function TopUsedStrip({ items }: { items: CapsTopUsedPost[] }) {
  const { theme } = useTheme();
  return (
    <View style={styles.topUsed}>
      <View style={styles.topUsedHead}>
        <Ionicons name="flame" size={15} color={theme.colors.primary} />
        <AppText variant="bodyStrong">Sevilen Capslar</AppText>
        <AppText variant="caption" color="textSecondary">
          En çok kullanılanlar
        </AppText>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.topUsedRow}
      >
        {items.map((post) => {
          const uri = publicMediaUrl('caps', post.thumb_path || post.image_path);
          const name =
            [post.author_first_name, post.author_last_name].filter(Boolean).join(' ') ||
            post.author_username;
          // Kartlar kendi oranını korur — panorama video caps'ler 3:4'e
          // zorlanıp yanlış orantıda görünmez.
          const aspect =
            post.width && post.height
              ? Math.min(2.4, Math.max(0.72, post.width / post.height))
              : 3 / 4;
          return (
            <View
              key={post.id}
              style={[
                styles.topUsedCard,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <View style={[styles.topUsedImgWrap, { aspectRatio: aspect }]}>
                {uri ? (
                  <AppImage
                    source={{ uri }}
                    style={styles.topUsedImg}
                    recycleKey={post.id}
                  />
                ) : null}
                <View style={[styles.lovedChip, { backgroundColor: theme.colors.danger }]}>
                  <Ionicons name="heart" size={9} color="#fff" />
                  <AppText variant="caption" style={styles.lovedChipText}>
                    Sevilen
                  </AppText>
                </View>
              </View>
              <View style={styles.topUsedMeta}>
                <View style={styles.topUsedAuthor}>
                  <Avatar
                    size={18}
                    uri={mediaPublicUrl('avatar', post.author_avatar_path)}
                    name={name}
                  />
                  <AppText
                    variant="caption"
                    numberOfLines={1}
                    style={styles.topUsedName}
                  >
                    {name}
                  </AppText>
                  {post.author_is_verified ? (
                    <Ionicons name="checkmark-circle" size={11} color={theme.colors.primary} />
                  ) : null}
                </View>
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {post.use_count} kişi kullandı
                </AppText>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  headerActions: { flexDirection: 'row', gap: 8 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 32,
    paddingVertical: 48,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: { paddingVertical: 40 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  chipsBar: { flexGrow: 0 },
  chips: {
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 8,
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipDivider: {
    width: StyleSheet.hairlineWidth,
    height: 16,
    marginHorizontal: 2,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 32,
    paddingTop: 36,
    paddingBottom: 24,
  },
  emptyCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 22,
  },
  grid: { paddingHorizontal: 16 - GRID_GAP / 2, paddingBottom: 110 },
  gridCell: { paddingHorizontal: GRID_GAP / 2, paddingBottom: GRID_GAP },
  fabBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
  },
  fab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  topUsed: { gap: 8, marginBottom: 12 },
  topUsedHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 2,
  },
  topUsedRow: { alignItems: 'flex-start', gap: 8, paddingVertical: 2 },
  topUsedCard: {
    width: 112,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  topUsedImgWrap: { width: '100%', backgroundColor: '#000' },
  topUsedImg: { width: '100%', height: '100%' },
  lovedChip: {
    position: 'absolute',
    top: 6,
    left: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 10,
  },
  lovedChipText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  topUsedMeta: { paddingHorizontal: 8, paddingVertical: 6, gap: 2 },
  topUsedAuthor: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  topUsedName: { flex: 1, fontWeight: '600' },
});
