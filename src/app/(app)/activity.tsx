import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, Card, Screen, ScreenHeader, Skeleton, TextField } from '@/components/ui';
import { publicMediaUrl } from '@/features/media/media-service';
import {
  useBulkClearViews,
  useBulkDeleteComments,
  useBulkDeleteReposts,
  useBulkUnsave,
  useBulkUnlike,
  useEditMyComment,
  useMyActivity,
} from '@/features/my-activity/hooks/use-my-activity';
import {
  activityItemKey,
  activityItemRoute,
  type ActivityItem,
  type ActivityKind,
  type ActivityTab,
} from '@/features/my-activity/types';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: { key: ActivityTab; label: string; icon: IconName }[] = [
  { key: 'comments', label: 'Yorumlarım', icon: 'chatbubble-outline' },
  { key: 'likes', label: 'Beğenilerim', icon: 'heart-outline' },
  { key: 'saved', label: 'Kaydedilenler', icon: 'bookmark-outline' },
  { key: 'views', label: 'İzlediklerim', icon: 'play-outline' },
  { key: 'reposts', label: 'Diğer', icon: 'repeat-outline' },
];

const KIND_LABEL: Record<ActivityKind, string> = {
  post: 'Gönderi',
  reel: 'Reels',
  video: 'Video',
};

const KIND_ICON: Record<ActivityKind, IconName> = {
  post: 'image-outline',
  reel: 'film-outline',
  video: 'videocam-outline',
};

const EMPTY: Record<ActivityTab, { title: string; body: string; icon: IconName }> = {
  comments: {
    title: 'Henüz yorum yok',
    body: 'Yaptığın yorumlar burada listelenir; düzenleyebilir veya silebilirsin.',
    icon: 'chatbubble-outline',
  },
  likes: {
    title: 'Beğeni yok',
    body: 'Beğendiğin gönderi, Reels ve videolar burada görünür.',
    icon: 'heart-outline',
  },
  saved: {
    title: 'Kaydedilen içerik yok',
    body: 'Kaydettiğin içerikler burada durur; dilediğinde kaldırabilirsin.',
    icon: 'bookmark-outline',
  },
  views: {
    title: 'İzleme geçmişi boş',
    body: 'Görüntülediğin içerikler burada listelenir.',
    icon: 'play-outline',
  },
  reposts: {
    title: 'Yeniden paylaşım yok',
    body: 'Akışında yeniden paylaştığın gönderiler burada görünür.',
    icon: 'repeat-outline',
  },
};

const BULK_LABEL: Record<ActivityTab, string> = {
  comments: 'Sil',
  likes: 'Beğeniyi geri al',
  saved: 'Kayıttan kaldır',
  views: 'Geçmişten kaldır',
  reposts: 'Kaldır',
};

const BULK_CONFIRM: Record<ActivityTab, (n: number) => string> = {
  comments: (n) => `Seçtiğin ${n} yorumu silmek istediğine emin misin? Bu işlem geri alınamaz.`,
  likes: (n) => `Seçtiğin ${n} içerikteki beğenin geri alınsın mı?`,
  saved: (n) => `Seçtiğin ${n} içerik kayıttan kaldırılsın mı?`,
  views: (n) => `Seçtiğin ${n} kayıt izleme geçmişinden silinsin mi?`,
  reposts: (n) => `Seçtiğin ${n} yeniden paylaşım kaldırılsın mı? Gönderiler silinir.`,
};

function Thumb({ item }: { item: ActivityItem }) {
  const { theme } = useTheme();
  const uri = item.thumb_path
    ? publicMediaUrl((item.thumb_bucket ?? 'posts') as 'posts', item.thumb_path)
    : null;
  return (
    <View style={[styles.thumb, { backgroundColor: theme.colors.surfaceMuted }]}>
      {uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <Ionicons name={KIND_ICON[item.kind]} size={20} color={theme.colors.textTertiary} />
      )}
      {item.media_kind === 'video' && uri ? (
        <View style={[styles.thumbBadge, { backgroundColor: theme.colors.overlay }]}>
          <Ionicons name="play" size={10} color="#FFFFFF" />
        </View>
      ) : null}
    </View>
  );
}

function KindChip({ kind }: { kind: ActivityKind }) {
  const { theme } = useTheme();
  return (
    <View style={[styles.kindChip, { backgroundColor: theme.colors.surfaceMuted }]}>
      <AppText variant="caption" color="textTertiary">
        {KIND_LABEL[kind]}
      </AppText>
    </View>
  );
}

/**
 * HAREKETLER — kullanıcının tüm etkileşim geçmişi: yorumlar, beğeniler,
 * kaydedilenler, izleme geçmişi ve diğer hareketler. Çoklu seçim modu alt
 * işlem çubuğuyla toplu işlem uygular.
 */
export default function ActivityCenterScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tab?: string }>();
  const initialTab = (TABS.some((t) => t.key === params.tab) ? params.tab : 'comments') as ActivityTab;
  const [tab, setTab] = useState<ActivityTab>(initialTab);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editTarget, setEditTarget] = useState<ActivityItem | null>(null);
  const [editBody, setEditBody] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const query = useMyActivity(tab);
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data],
  );

  const bulkUnlike = useBulkUnlike();
  const bulkUnsave = useBulkUnsave();
  const bulkDeleteComments = useBulkDeleteComments();
  const bulkClearViews = useBulkClearViews();
  const bulkDeleteReposts = useBulkDeleteReposts();
  const editComment = useEditMyComment();

  const bulkBusy =
    bulkUnlike.isPending ||
    bulkUnsave.isPending ||
    bulkDeleteComments.isPending ||
    bulkClearViews.isPending ||
    bulkDeleteReposts.isPending;

  const itemRefs = (list: ActivityItem[]) =>
    list.map((item) => ({
      kind: item.kind,
      id: (tab === 'comments' ? item.ref_id : item.content_id) ?? item.content_id,
    }));

  const selectedItems = useMemo(
    () => items.filter((item) => selected.has(activityItemKey(item))),
    [items, selected],
  );

  const switchTab = (next: ActivityTab) => {
    haptics.selection();
    setTab(next);
    setSelecting(false);
    setSelected(new Set());
    setNotice(null);
  };

  const toggleSelect = (item: ActivityItem) => {
    const key = activityItemKey(item);
    haptics.selection();
    setSelected((prev) => {
      const nextSet = new Set(prev);
      if (nextSet.has(key)) {
        nextSet.delete(key);
      } else {
        nextSet.add(key);
      }
      return nextSet;
    });
  };

  const openItem = (item: ActivityItem) => {
    if (selecting) {
      toggleSelect(item);
      return;
    }
    router.push(activityItemRoute(item) as never);
  };

  const showResult = (removed: number, failed = 0) => {
    setNotice(
      failed > 0
        ? `${removed} kayıt işlendi; ${failed} kayıt işlenemedi.`
        : `${removed} kayıt işlendi.`,
    );
  };

  const runBulk = (list: ActivityItem[]) => {
    if (list.length === 0 || bulkBusy) {
      return;
    }
    const refs = itemRefs(list);
    const apply = () => {
      const done = (removed: number, failed = 0) => {
        haptics.success();
        setSelected(new Set());
        setSelecting(false);
        showResult(removed, failed);
      };
      const onError = (error: Error) => setNotice(error.message);
      if (tab === 'comments') {
        bulkDeleteComments.mutate(refs, {
          onSuccess: (r) => done(r.removed, r.failed ?? 0),
          onError,
        });
      } else if (tab === 'likes') {
        bulkUnlike.mutate(refs, {
          onSuccess: (r) => done(r.removed, r.failed ?? 0),
          onError,
        });
      } else if (tab === 'saved') {
        bulkUnsave.mutate(refs, {
          onSuccess: (r) => done(r.removed, r.failed ?? 0),
          onError,
        });
      } else if (tab === 'views') {
        bulkClearViews.mutate(refs, {
          onSuccess: (r) => done(r.removed, r.failed ?? 0),
          onError,
        });
      } else {
        bulkDeleteReposts.mutate(
          refs.map((r) => r.id),
          {
            onSuccess: (r) => done(r.removed, r.failed ?? 0),
            onError,
          },
        );
      }
    };
    Alert.alert('Emin misin?', BULK_CONFIRM[tab](list.length), [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Evet, uygula', style: 'destructive', onPress: apply },
    ]);
  };

  const clearWholeViewHistory = () => {
    Alert.alert(
      'İzleme geçmişini temizle',
      'Tüm izleme ve görüntüleme geçmişin kalıcı olarak silinsin mi?',
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Tümünü temizle',
          style: 'destructive',
          onPress: () =>
            bulkClearViews.mutate(null, {
              onSuccess: (r) => {
                haptics.success();
                showResult(r.removed);
              },
              onError: (error) => setNotice(error.message),
            }),
        },
      ],
    );
  };

  const deleteComment = (item: ActivityItem) => {
    Alert.alert('Yorumu sil', 'Bu yorum kalıcı olarak silinsin mi?', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () =>
          bulkDeleteComments.mutate(
            [{ kind: item.kind, id: item.ref_id ?? item.content_id }],
            {
              onSuccess: () => {
                haptics.success();
                setNotice('Yorum silindi.');
              },
              onError: (error) => setNotice(error.message),
            },
          ),
      },
    ]);
  };

  const undoOne = (item: ActivityItem) => {
    const ref = [{ kind: item.kind, id: item.content_id }];
    const onSuccess = () => {
      haptics.success();
      setNotice('İşlem tamamlandı.');
    };
    const onError = (error: Error) => setNotice(error.message);
    if (tab === 'likes') {
      bulkUnlike.mutate(ref, { onSuccess, onError });
    } else if (tab === 'saved') {
      bulkUnsave.mutate(ref, { onSuccess, onError });
    } else if (tab === 'views') {
      bulkClearViews.mutate(ref, { onSuccess, onError });
    } else if (tab === 'reposts') {
      bulkDeleteReposts.mutate([item.content_id], {
        onSuccess: () => {
          haptics.success();
          setNotice('Yeniden paylaşım kaldırıldı.');
        },
        onError,
      });
    }
  };

  const startEdit = (item: ActivityItem) => {
    setEditTarget(item);
    setEditBody(item.body ?? '');
  };

  const saveEdit = () => {
    if (!editTarget?.ref_id || editComment.isPending) {
      return;
    }
    editComment.mutate(
      { kind: editTarget.kind, commentId: editTarget.ref_id, body: editBody },
      {
        onSuccess: () => {
          haptics.success();
          setEditTarget(null);
          setNotice('Yorum güncellendi.');
        },
        onError: (error) => setNotice(error.message),
      },
    );
  };

  const allSelected = items.length > 0 && selected.size === items.length;

  const renderItem = ({ item }: { item: ActivityItem }) => {
    const key = activityItemKey(item);
    const isSelected = selected.has(key);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={selecting ? `${KIND_LABEL[item.kind]} kaydını seç` : 'İçeriğe git'}
        onPress={() => openItem(item)}
        style={({ pressed }) => [
          styles.row,
          {
            backgroundColor: isSelected ? theme.colors.primarySoft : theme.colors.surface,
            borderColor: isSelected ? theme.colors.primary : theme.colors.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        {selecting ? (
          <Ionicons
            name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
            size={22}
            color={isSelected ? theme.colors.primary : theme.colors.textTertiary}
            style={styles.check}
          />
        ) : null}
        <Thumb item={item} />
        <View style={styles.rowBody}>
          <View style={styles.rowTop}>
            <KindChip kind={item.kind} />
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              {formatRelativeTr(item.at)}
            </AppText>
          </View>
          {item.body ? (
            <AppText variant="body" numberOfLines={2}>
              {item.body}
            </AppText>
          ) : null}
          {item.reply_to ? (
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              Yanıt: {item.reply_to}
            </AppText>
          ) : null}
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {item.owner_username ? `@${item.owner_username}` : 'Kullanıcı'}
            {item.edited ? ' · düzenlendi' : ''}
          </AppText>
        </View>
        {!selecting ? (
          <View style={styles.rowActions}>
            {tab === 'comments' ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Yorumu düzenle"
                  hitSlop={8}
                  onPress={() => startEdit(item)}
                >
                  <Ionicons name="create-outline" size={19} color={theme.colors.textSecondary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Yorumu sil"
                  hitSlop={8}
                  onPress={() => deleteComment(item)}
                >
                  <Ionicons name="trash-outline" size={19} color={theme.colors.danger} />
                </Pressable>
              </>
            ) : tab === 'views' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Geçmişten kaldır"
                hitSlop={8}
                onPress={() => undoOne(item)}
              >
                <Ionicons name="close" size={19} color={theme.colors.textSecondary} />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={BULK_LABEL[tab]}
                hitSlop={8}
                onPress={() => undoOne(item)}
              >
                <Ionicons
                  name={tab === 'likes' ? 'heart-dislike-outline' : 'bookmark-outline'}
                  size={19}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
            )}
          </View>
        ) : null}
      </Pressable>
    );
  };

  return (
    <Screen edges={['top', 'left', 'right']} padded={false}>
      <View style={{ paddingHorizontal: theme.layout.screenPadding }}>
        <ScreenHeader
          title="Hareketler"
          onBack={() => router.back()}
          right={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={selecting ? 'Seçimi kapat' : 'Seçim modunu aç'}
              hitSlop={8}
              onPress={() => {
                haptics.selection();
                setSelecting((v) => !v);
                setSelected(new Set());
              }}
              style={[styles.selectToggle, { backgroundColor: theme.colors.surface }]}
            >
              <AppText variant="caption" color={selecting ? 'danger' : 'text'}>
                {selecting ? 'Vazgeç' : 'Seç'}
              </AppText>
            </Pressable>
          }
        />
      </View>

      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[
            styles.tabs,
            { paddingHorizontal: theme.layout.screenPadding },
          ]}
        >
          {TABS.map((t) => {
            const active = t.key === tab;
            return (
              <Pressable
                key={t.key}
                accessibilityRole="button"
                accessibilityLabel={`${t.label} sekmesi`}
                onPress={() => switchTab(t.key)}
                style={[
                  styles.tabChip,
                  {
                    backgroundColor: active ? theme.colors.primary : theme.colors.surface,
                    borderColor: active ? theme.colors.primary : theme.colors.border,
                  },
                ]}
              >
                <Ionicons
                  name={t.icon}
                  size={15}
                  color={active ? '#FFFFFF' : theme.colors.textSecondary}
                />
                <AppText variant="caption" color={active ? 'textInverse' : 'textSecondary'}>
                  {t.label}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {notice ? (
        <View
          style={[
            styles.notice,
            {
              marginHorizontal: theme.layout.screenPadding,
              backgroundColor: theme.colors.surfaceMuted,
            },
          ]}
        >
          <AppText variant="caption" color="textSecondary" style={styles.flex}>
            {notice}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Bildirimi kapat"
            hitSlop={8}
            onPress={() => setNotice(null)}
          >
            <Ionicons name="close" size={15} color={theme.colors.textTertiary} />
          </Pressable>
        </View>
      ) : null}

      {tab === 'views' && items.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tüm izleme geçmişini temizle"
          onPress={clearWholeViewHistory}
          style={[styles.clearAll, { marginHorizontal: theme.layout.screenPadding }]}
        >
          <Ionicons name="trash-bin-outline" size={14} color={theme.colors.danger} />
          <AppText variant="caption" color="danger">
            Tüm izleme geçmişini temizle
          </AppText>
        </Pressable>
      ) : null}

      {tab === 'reposts' ? (
        <View style={{ paddingHorizontal: theme.layout.screenPadding, gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Paylaşımlarım ekranını aç"
            onPress={() => router.push('/shares' as never)}
            style={({ pressed }) => [
              styles.linkRow,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Ionicons name="share-social-outline" size={18} color={theme.colors.primary} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">Paylaşımlarım</AppText>
              <AppText variant="caption" color="textTertiary">
                Paylaşım kuyruğu ve gönderim durumu
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="İşlem geçmişi ekranını aç"
            onPress={() => router.push('/settings/activity-history' as never)}
            style={({ pressed }) => [
              styles.linkRow,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Ionicons name="time-outline" size={18} color={theme.colors.primary} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">İşlem geçmişim</AppText>
              <AppText variant="caption" color="textTertiary">
                Hesap işlemleri ve kullanım süresi
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
          </Pressable>
          {items.length > 0 ? (
            <AppText variant="overline" color="textTertiary" style={styles.repostHeader}>
              YENİDEN PAYLAŞIMLARIM
            </AppText>
          ) : null}
        </View>
      ) : null}

      <FlatList
        data={items}
        keyExtractor={activityItemKey}
        renderItem={renderItem}
        contentContainerStyle={[
          styles.list,
          { paddingHorizontal: theme.layout.screenPadding },
        ]}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) {
            void query.fetchNextPage();
          }
        }}
        ListEmptyComponent={
          query.isLoading ? (
            <View style={styles.stateWrap}>
              <Skeleton height={72} radius={16} />
              <Skeleton height={72} radius={16} />
              <Skeleton height={72} radius={16} />
            </View>
          ) : query.isError ? (
            <Card style={styles.stateCard}>
              <Ionicons
                name="cloud-offline-outline"
                size={28}
                color={theme.colors.textSecondary}
              />
              <AppText variant="bodyStrong">Liste yüklenemedi</AppText>
              <AppText variant="body" color="textSecondary" align="center">
                Bağlantını kontrol edip tekrar dene.
              </AppText>
              <Button label="Tekrar dene" variant="secondary" onPress={() => void query.refetch()} />
            </Card>
          ) : (
            <Card style={styles.stateCard}>
              <Ionicons name={EMPTY[tab].icon} size={28} color={theme.colors.textTertiary} />
              <AppText variant="bodyStrong">{EMPTY[tab].title}</AppText>
              <AppText variant="body" color="textSecondary" align="center">
                {EMPTY[tab].body}
              </AppText>
            </Card>
          )
        }
        ListFooterComponent={
          query.isFetchingNextPage ? (
            <ActivityIndicator color={theme.colors.textTertiary} style={styles.footerSpin} />
          ) : undefined
        }
      />

      {selecting ? (
        <View
          style={[
            styles.bulkBar,
            {
              backgroundColor: theme.colors.surfaceElevated,
              borderColor: theme.colors.border,
              bottom: 20 + insets.bottom,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={allSelected ? 'Seçimi kaldır' : 'Tümünü seç'}
            hitSlop={8}
            onPress={() => {
              haptics.selection();
              setSelected(allSelected ? new Set() : new Set(items.map(activityItemKey)));
            }}
          >
            <AppText variant="caption" color="primaryDeep">
              {allSelected ? 'Seçimi kaldır' : 'Tümünü seç'}
            </AppText>
          </Pressable>
          <AppText variant="caption" color="textSecondary" style={styles.flex} align="center">
            {selected.size} seçildi
          </AppText>
          <Button
            label={bulkBusy ? 'İşleniyor…' : BULK_LABEL[tab]}
            variant="primary"
            disabled={selected.size === 0 || bulkBusy}
            onPress={() => runBulk(selectedItems)}
            style={styles.bulkButton}
          />
        </View>
      ) : null}

      <Modal
        visible={editTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditTarget(null)}
      >
        <View style={[styles.editBackdrop, { backgroundColor: theme.colors.overlay }]}>
          <View
            style={[
              styles.editCard,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <AppText variant="h3">Yorumu düzenle</AppText>
            <TextField
              multiline
              value={editBody}
              onChangeText={setEditBody}
              placeholder="Yorumun"
              maxLength={1000}
            />
            <View style={styles.editActions}>
              <Button
                label="Vazgeç"
                variant="secondary"
                onPress={() => setEditTarget(null)}
                style={styles.flex}
              />
              <Button
                label="Kaydet"
                variant="primary"
                loading={editComment.isPending}
                disabled={!editBody.trim()}
                onPress={saveEdit}
                style={styles.flex}
              />
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  selectToggle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabs: { gap: 8, paddingVertical: 4 },
  tabChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    marginTop: 6,
  },
  clearAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 6,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  repostHeader: { marginTop: 8, marginBottom: 2 },
  list: { paddingTop: 10, paddingBottom: 120, gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
  },
  check: { marginRight: 2 },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 3 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  kindChip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 },
  rowActions: { alignItems: 'center', gap: 14 },
  stateWrap: { gap: 8 },
  stateCard: { alignItems: 'center', gap: 8, paddingVertical: 28 },
  footerSpin: { marginVertical: 12 },
  bulkBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 1,
  },
  bulkButton: { minWidth: 120 },
  editBackdrop: { flex: 1, justifyContent: 'center', padding: 24 },
  editCard: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 14 },
  editActions: { flexDirection: 'row', gap: 10 },
});
