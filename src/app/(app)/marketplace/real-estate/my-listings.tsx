import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';

import {
  ActionSheet,
  AppText,
  Badge,
  Button,
  IconButton,
  Screen,
  ScreenHeader,
  Skeleton,
} from '@/components/ui';
import { StorageImage } from '@/features/explore/components/StorageImage';
import {
  useDeleteRealEstateListing,
  useMyListings,
  useSetRealEstateStatus,
} from '@/features/explore/hooks/use-explore';
import type { MyListing } from '@/features/explore/types';
import { formatMoney, formatRelative } from '@/features/explore/utils/format';
import { listingStatusLabel } from '@/features/real-estate/labels';
import { useTheme } from '@/theme/ThemeProvider';
import { ViewCount } from '@/features/views/components/ViewCount';
import { useRouter } from '@/utils/router';

type FilterKey = 'all' | 'draft' | 'pending' | 'published' | 'rejected' | 'sold' | 'closed';

const FILTERS: { key: FilterKey; label: string; statuses: string[] | null }[] = [
  { key: 'all', label: 'Tümü', statuses: null },
  { key: 'draft', label: 'Taslak', statuses: ['draft', 'rejected'] },
  { key: 'pending', label: 'Doğrulama', statuses: ['pending_verification', 'pending_moderation'] },
  { key: 'published', label: 'Yayında', statuses: ['published'] },
  { key: 'sold', label: 'Satıldı', statuses: ['sold'] },
  { key: 'closed', label: 'Kaldırıldı', statuses: ['archived', 'expired', 'removed'] },
];

export default function MyRealEstateListingsScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const listings = useMyListings();
  const [filter, setFilter] = useState<FilterKey>('all');

  const items = useMemo(() => {
    const all = listings.data?.items ?? [];
    const entry = FILTERS.find((item) => item.key === filter);
    if (!entry?.statuses) return all;
    return all.filter((item) => entry.statuses?.includes(item.status));
  }, [filter, listings.data?.items]);

  const counts = useMemo(() => {
    const all = listings.data?.items ?? [];
    const countsByKey = new Map<FilterKey, number>();
    for (const entry of FILTERS) {
      countsByKey.set(
        entry.key,
        entry.statuses
          ? all.filter((item) => entry.statuses?.includes(item.status)).length
          : all.length,
      );
    }
    return countsByKey;
  }, [listings.data?.items]);

  const header = (
    <View style={styles.headerBlock}>
      <View style={styles.chipRow}>
        {FILTERS.map((item) => {
          const active = filter === item.key;
          const count = counts.get(item.key) ?? 0;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(item.key)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? theme.colors.primaryDeep : theme.colors.surface,
                  borderColor: active ? theme.colors.primaryDeep : theme.colors.border,
                },
              ]}
            >
              <AppText variant="caption" color={active ? 'onPrimary' : 'textSecondary'}>
                {item.label}
              </AppText>
              <AppText variant="caption" color={active ? 'onPrimary' : 'textTertiary'}>
                {count}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  return (
    <Screen edges={['top', 'left', 'right']}>
      <ScreenHeader
        title="İlanlarım"
        onBack={() => router.back()}
        right={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <IconButton
              name="wallet-outline"
              variant="soft"
              accessibilityLabel="Kazançlarım"
              onPress={() => router.push('/wallet' as never)}
            />
            <IconButton
              name="add"
              variant="soft"
              accessibilityLabel="Yeni ilan oluştur"
              onPress={() => router.push('/marketplace/real-estate/create' as never)}
            />
          </View>
        }
      />

      {listings.isLoading ? (
        <View style={styles.skeleton}>
          <Skeleton height={76} radius={12} />
          <Skeleton height={76} radius={12} />
          <Skeleton height={76} radius={12} />
          <Skeleton height={76} radius={12} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <ListingRow item={item} />}
          ListHeaderComponent={header}
          ItemSeparatorComponent={() => (
            <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="albums-outline" size={26} color={theme.colors.primaryDeep} />
              </View>
              <AppText variant="h3" align="center">
                Bu filtrede ilan yok
              </AppText>
              <AppText variant="body" color="textSecondary" align="center">
                Yeni bir emlak ilanı oluşturarak Trabzon’daki alıcılara ulaş.
              </AppText>
              <Button
                label="İlan oluştur"
                onPress={() => router.push('/marketplace/real-estate/create' as never)}
                style={styles.emptyButton}
              />
            </View>
          }
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        />
      )}
    </Screen>
  );
}

function ListingRow({ item }: { item: MyListing }) {
  const router = useRouter();
  const { theme } = useTheme();
  const remove = useDeleteRealEstateListing();
  const setStatus = useSetRealEstateStatus();
  const [menuOpen, setMenuOpen] = useState(false);
  const status = listingStatusLabel(item.status);
  const editable = ['draft', 'rejected', 'published', 'expired', 'archived'].includes(item.status);

  const changeStatus = (next: 'sold' | 'archived' | 'published') => {
    setStatus.mutate(
      { id: item.id, status: next },
      { onError: (error) => Alert.alert('İlan güncellenemedi', error.message) },
    );
  };

  const confirmDelete = () => {
    Alert.alert(
      'İlanı sil',
      `“${item.title}” kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: () =>
            remove.mutate(item.id, {
              onError: (error) => Alert.alert('İlan silinemedi', error.message),
            }),
        },
      ],
    );
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.title}
      onPress={() => router.push(`/marketplace/real-estate/${item.id}` as never)}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.thumb, { backgroundColor: theme.colors.surfaceMuted }]}>
        <StorageImage
          path={item.cover_path}
          bucket="real-estate-media"
          style={StyleSheet.absoluteFill}
        />
        {!item.cover_path ? (
          <Ionicons name="home-outline" size={20} color={theme.colors.textTertiary} />
        ) : null}
      </View>

      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
            {item.title}
          </AppText>
          <Badge label={status.label} tone={status.tone} />
        </View>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {[item.district, item.neighborhood].filter(Boolean).join(', ') || 'Trabzon'}
        </AppText>
        <View style={styles.rowMeta}>
          <AppText variant="bodyStrong" color="primaryDeep" numberOfLines={1}>
            {formatMoney(item.price_cents, item.currency)}
          </AppText>
          <ViewCount
            type="real_estate_listing"
            id={item.id}
            size={11}
            showLabel={false}
          />
          <Ionicons name="heart-outline" size={11} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textTertiary">
            {item.favorite_count}
          </AppText>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {formatRelative(item.updated_at)}
          </AppText>
        </View>
        {item.rejection_reason ? (
          <AppText variant="caption" color="danger" numberOfLines={1}>
            {item.rejection_reason}
          </AppText>
        ) : null}
      </View>

      <View style={styles.actions}>
        <IconButton
          name="ellipsis-horizontal"
          variant="soft"
          size={17}
          accessibilityLabel="İlan işlemleri"
          disabled={remove.isPending || setStatus.isPending}
          onPress={() => setMenuOpen(true)}
          style={styles.actionIcon}
        />
      </View>

      <ActionSheet
        visible={menuOpen}
        title={item.title}
        items={[
          ...(editable
            ? [{ key: 'edit', label: 'İlanı düzenle', icon: 'create-outline' as const }]
            : []),
          { key: 'copy', label: 'Kopya oluştur', icon: 'copy-outline' as const },
          ...(item.status === 'published'
            ? [
                {
                  key: 'sold',
                  label: 'Satıldı olarak işaretle',
                  icon: 'checkmark-done-outline' as const,
                },
                { key: 'archive', label: 'Yayından kaldır', icon: 'eye-off-outline' as const },
              ]
            : []),
          ...(['sold', 'archived', 'expired'].includes(item.status)
            ? [{ key: 'relist', label: 'Tekrar yayınla', icon: 'refresh-outline' as const }]
            : []),
          { key: 'delete', label: 'İlanı sil', icon: 'trash-outline' as const, destructive: true },
        ]}
        onClose={() => setMenuOpen(false)}
        onSelect={(key) => {
          setMenuOpen(false);
          if (key === 'edit') {
            router.push(`/marketplace/real-estate/create?id=${item.id}` as never);
          } else if (key === 'copy') {
            router.push(`/marketplace/real-estate/create?copy=${item.id}` as never);
          } else if (key === 'sold') {
            changeStatus('sold');
          } else if (key === 'archive') {
            changeStatus('archived');
          } else if (key === 'relist') {
            changeStatus('published');
          } else if (key === 'delete') {
            confirmDelete();
          }
        }}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  headerBlock: { paddingBottom: 8 },
  chipRow: { flexDirection: 'row', gap: 6, paddingTop: 4, paddingBottom: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
  },
  listContent: { paddingBottom: 24 },
  divider: { height: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', gap: 11, paddingVertical: 11, alignItems: 'center' },
  thumb: {
    width: 60,
    height: 60,
    borderRadius: 11,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 3, minWidth: 0 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  actions: { gap: 4, alignItems: 'center' },
  actionIcon: { width: 34, height: 34 },
  empty: { alignItems: 'center', gap: 9, paddingVertical: 44, paddingHorizontal: 24 },
  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyButton: { maxWidth: 240 },
  skeleton: { gap: 9, paddingTop: 12 },
  flex: { flex: 1 },
});
