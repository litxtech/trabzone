import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui';
import { haptics } from '@/utils/haptics';
import { unwrap } from '@/utils/result';

import {
  fetchRoomCastLog,
  fetchYoutubeFeed,
  fetchYoutubeSuggestions,
  loadRecentCasts,
  searchYoutubeVideos,
  type RoomCastEntry,
  type YoutubeFeedMode,
  type YoutubeSearchItem,
} from '../playback/playback-service';

type TabId = 'search' | 'trending' | 'music' | 'recent' | 'room';

const TABS: { id: TabId; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'search', label: 'Ara', icon: 'search' },
  { id: 'trending', label: 'Trend', icon: 'flame' },
  { id: 'music', label: 'Müzik', icon: 'musical-notes' },
  { id: 'recent', label: 'Son İzlenenler', icon: 'time' },
  { id: 'room', label: 'Odadan', icon: 'people' },
];

type Row =
  | { kind: 'video'; item: YoutubeSearchItem; meta?: string }
  | { kind: 'cast'; entry: RoomCastEntry };

function toItem(entry: RoomCastEntry): YoutubeSearchItem {
  return {
    videoId: entry.video_id,
    title: entry.title,
    channelTitle: entry.channel_title ?? '',
    thumbnailUrl: entry.thumbnail_url,
  };
}

function timeAgo(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  const min = Math.floor(diff / 60000);
  if (min < 1) {
    return 'az önce';
  }
  if (min < 60) {
    return `${min} dk önce`;
  }
  const hours = Math.floor(min / 60);
  if (hours < 24) {
    return `${hours} sa önce`;
  }
  return `${Math.floor(hours / 24)} gün önce`;
}

/**
 * "Oda yansıt" seçim sayfası — alttan yukarı açılan modern sheet.
 * Sekmeler: Arama (canlı), Trend, Müzik, Son İzlenenler (cihaz),
 * Odadan (lider/moderatör geçmişi). Seçim `onSelect` ile odaya yayılır.
 */
export function CastSheet({
  visible,
  onClose,
  onSelect,
  roomId,
  uid,
}: {
  visible: boolean;
  onClose: () => void;
  onSelect: (item: YoutubeSearchItem) => void;
  roomId: string;
  uid: string | null;
}) {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<TabId>('search');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [recents, setRecents] = useState<YoutubeSearchItem[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  // Arama debounce
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 450);
    return () => clearTimeout(timer);
  }, [query]);

  // Sheet açılınca kişisel geçmişi tazele
  useEffect(() => {
    if (visible && uid) {
      void loadRecentCasts(uid).then(setRecents);
    }
  }, [visible, uid]);

  // Arama ilk sayfası; sonraki sayfalar "Daha fazla" ile eklenir.
  const [extraItems, setExtraItems] = useState<YoutubeSearchItem[]>([]);
  const [nextToken, setNextToken] = useState<string | null>(null);
  const searchQuery = useQuery({
    queryKey: ['yt-search', debounced],
    queryFn: async () => unwrap(await searchYoutubeVideos(debounced)),
    enabled: visible && tab === 'search' && debounced.length >= 2,
    staleTime: 5 * 60 * 1000,
  });

  // Arama yazılırken YouTube önerileri (kotasız suggest ucu).
  const suggestQuery = useQuery({
    queryKey: ['yt-suggest', debounced],
    queryFn: async () => unwrap(await fetchYoutubeSuggestions(debounced)),
    enabled: visible && tab === 'search' && debounced.length >= 2,
    staleTime: 10 * 60 * 1000,
  });

  // Arama boşken "Önerilenler" olarak trend akışı gösterilir.
  const trendingQuery = useQuery({
    queryKey: ['yt-feed', 'trending'],
    queryFn: async () => unwrap(await fetchYoutubeFeed('trending')),
    enabled:
      visible && (tab === 'trending' || (tab === 'search' && debounced.length < 2)),
    staleTime: 10 * 60 * 1000,
  });

  const musicQuery = useQuery({
    queryKey: ['yt-feed', 'music'],
    queryFn: async () => unwrap(await fetchYoutubeFeed('music' as YoutubeFeedMode)),
    enabled: visible && tab === 'music',
    staleTime: 10 * 60 * 1000,
  });

  // Yeni arama → ek sayfaları ve token'ı sıfırla.
  useEffect(() => {
    setExtraItems([]);
    setNextToken(null);
    setLoadingMore(false);
  }, [debounced]);

  useEffect(() => {
    if (searchQuery.data) {
      setNextToken(searchQuery.data.nextPageToken);
    }
  }, [searchQuery.data]);

  const loadMore = async () => {
    if (!nextToken || loadingMore || !debounced) {
      return;
    }
    setLoadingMore(true);
    const result = await searchYoutubeVideos(debounced, nextToken);
    setLoadingMore(false);
    if (result.ok) {
      setExtraItems((prev) => [...prev, ...result.data.items]);
      setNextToken(result.data.nextPageToken);
    }
  };

  const roomQuery = useQuery({
    queryKey: ['room-cast-log', roomId],
    queryFn: async () => unwrap(await fetchRoomCastLog(roomId)),
    enabled: visible && tab === 'room',
    staleTime: 60 * 1000,
  });

  const rows = useMemo<Row[]>(() => {
    if (tab === 'search') {
      if (debounced.length < 2) {
        // Arama boşken öneriler: trend akışı "Önerilenler" olarak listelenir.
        return (trendingQuery.data?.items ?? []).map((item) => ({
          kind: 'video',
          item,
          meta: 'Önerilen',
        }));
      }
      const seen = new Set<string>();
      const merged = [...(searchQuery.data?.items ?? []), ...extraItems].filter((item) => {
        if (seen.has(item.videoId)) {
          return false;
        }
        seen.add(item.videoId);
        return true;
      });
      return merged.map((item) => ({ kind: 'video', item }));
    }
    if (tab === 'trending') {
      return (trendingQuery.data?.items ?? []).map((item) => ({ kind: 'video', item }));
    }
    if (tab === 'music') {
      return (musicQuery.data?.items ?? []).map((item) => ({ kind: 'video', item }));
    }
    if (tab === 'recent') {
      return recents.map((item) => ({ kind: 'video', item, meta: 'Senin seçimlerin' }));
    }
    return (roomQuery.data ?? []).map((entry) => ({ kind: 'cast', entry }));
  }, [
    tab,
    debounced,
    searchQuery.data,
    extraItems,
    trendingQuery.data,
    musicQuery.data,
    recents,
    roomQuery.data,
  ]);

  const activeQuery =
    tab === 'search' && debounced.length >= 2
      ? searchQuery
      : tab === 'trending' || (tab === 'search' && debounced.length < 2)
        ? trendingQuery
        : tab === 'music'
          ? musicQuery
          : tab === 'room'
            ? roomQuery
            : null;
  const loading = Boolean(activeQuery?.isPending && activeQuery.fetchStatus !== 'idle');
  const showEmpty =
    !loading &&
    rows.length === 0 &&
    (tab !== 'search' || debounced.length >= 2);

  const pick = (item: YoutubeSearchItem) => {
    haptics.tap();
    onSelect(item);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kapat"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
          {/* Tutamak + başlık */}
          <View style={styles.handleWrap}>
            <View style={styles.handle} />
          </View>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <AppText variant="title" color="#FFFFFF">
                Oda Yansıt
              </AppText>
              <AppText variant="caption" color="rgba(255,255,255,0.55)">
                YouTube&apos;dan video seç — odadaki herkes izleyecek
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kapat"
              onPress={onClose}
              hitSlop={10}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={18} color="#FFFFFF" />
            </Pressable>
          </View>

          {/* Sekmeler */}
          <FlatList
            horizontal
            data={TABS}
            keyExtractor={(t) => t.id}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabs}
            renderItem={({ item: t }) => {
              const active = tab === t.id;
              return (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    haptics.tap();
                    setTab(t.id);
                  }}
                  style={[styles.tabChip, active && styles.tabChipActive]}
                >
                  <Ionicons
                    name={t.icon}
                    size={12}
                    color={active ? '#FFFFFF' : 'rgba(255,255,255,0.55)'}
                  />
                  <AppText
                    variant="caption"
                    color={active ? '#FFFFFF' : 'rgba(255,255,255,0.55)'}
                  >
                    {t.label}
                  </AppText>
                </Pressable>
              );
            }}
          />

          {/* Arama çubuğu (yalnızca Ara sekmesinde) */}
          {tab === 'search' ? (
            <View style={styles.searchWrap}>
              <View style={styles.searchRow}>
                <Ionicons name="search" size={15} color="rgba(255,255,255,0.5)" />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Şarkı, film, video ara..."
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  style={styles.searchInput}
                  autoCorrect={false}
                  autoFocus={false}
                  returnKeyType="search"
                />
                {searchQuery.isFetching ? (
                  <ActivityIndicator size="small" color="#8FB8FF" />
                ) : null}
              </View>

              {/* Arama önerileri: yazarken YouTube'un kendi önerileri */}
              {(suggestQuery.data ?? []).length > 0 ? (
                <FlatList
                  horizontal
                  data={suggestQuery.data ?? []}
                  keyExtractor={(s, i) => `${s}-${i}`}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.suggestRow}
                  keyboardShouldPersistTaps="handled"
                  renderItem={({ item: suggestion }) => (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        haptics.tap();
                        setQuery(suggestion);
                      }}
                      style={({ pressed }) => [
                        styles.suggestChip,
                        { opacity: pressed ? 0.7 : 1 },
                      ]}
                    >
                      <Ionicons name="search" size={11} color="rgba(255,255,255,0.5)" />
                      <AppText variant="caption" color="rgba(255,255,255,0.75)" numberOfLines={1}>
                        {suggestion}
                      </AppText>
                    </Pressable>
                  )}
                />
              ) : null}
            </View>
          ) : null}

          {/* Sonuçlar */}
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color="#8FB8FF" />
            </View>
          ) : showEmpty ? (
            <View style={styles.center}>
              <Ionicons name="videocam-outline" size={34} color="rgba(255,255,255,0.3)" />
              <AppText variant="body" color="rgba(255,255,255,0.55)" style={styles.emptyText}>
                {tab === 'search'
                  ? 'Sonuç bulunamadı.'
                  : tab === 'recent'
                    ? 'Henüz video seçmedin.'
                    : tab === 'room'
                      ? 'Odada henüz seçim yapılmadı.'
                      : 'Şu an sonuç yok.'}
              </AppText>
            </View>
          ) : (
            <FlatList
              data={rows}
              keyExtractor={(row, index) =>
                row.kind === 'video' ? row.item.videoId : `cast-${row.entry.id}-${index}`
              }
              contentContainerStyle={styles.list}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              ListFooterComponent={
                tab === 'search' && debounced.length >= 2 && nextToken ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void loadMore()}
                    disabled={loadingMore}
                    style={({ pressed }) => [
                      styles.loadMore,
                      { opacity: pressed || loadingMore ? 0.6 : 1 },
                    ]}
                  >
                    {loadingMore ? (
                      <ActivityIndicator size="small" color="#8FB8FF" />
                    ) : (
                      <AppText variant="label" color="#8FB8FF">
                        Daha fazla göster
                      </AppText>
                    )}
                  </Pressable>
                ) : undefined
              }
              renderItem={({ item: row }) => {
                if (row.kind === 'cast') {
                  const entry = row.entry;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => pick(toItem(entry))}
                      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
                    >
                      {entry.thumbnail_url ? (
                        <Image
                          source={{ uri: entry.thumbnail_url }}
                          style={styles.thumb}
                          contentFit="cover"
                        />
                      ) : (
                        <View style={[styles.thumb, styles.thumbFallback]}>
                          <Ionicons name="videocam" size={18} color="rgba(255,255,255,0.5)" />
                        </View>
                      )}
                      <View style={styles.rowText}>
                        <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
                          {entry.title || 'YouTube videosu'}
                        </AppText>
                        <AppText variant="caption" color="rgba(255,255,255,0.55)" numberOfLines={1}>
                          {entry.channel_title || entry.cast_by_name || 'Bilinmiyor'}
                        </AppText>
                        <AppText variant="caption" color="rgba(143,184,255,0.8)" numberOfLines={1}>
                          {entry.cast_by_name ? `${entry.cast_by_name} açtı · ` : ''}
                          {timeAgo(entry.created_at)}
                        </AppText>
                      </View>
                      <Ionicons name="play-circle-outline" size={22} color="#8FB8FF" />
                    </Pressable>
                  );
                }
                const { item, meta } = row;
                return (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => pick(item)}
                    style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
                  >
                    {item.thumbnailUrl ? (
                      <Image source={{ uri: item.thumbnailUrl }} style={styles.thumb} contentFit="cover" />
                    ) : (
                      <View style={[styles.thumb, styles.thumbFallback]}>
                        <Ionicons name="videocam" size={18} color="rgba(255,255,255,0.5)" />
                      </View>
                    )}
                    <View style={styles.rowText}>
                      <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
                        {item.title}
                      </AppText>
                      <AppText variant="caption" color="rgba(255,255,255,0.55)" numberOfLines={1}>
                        {meta ?? item.channelTitle}
                      </AppText>
                    </View>
                    <Ionicons name="play-circle-outline" size={22} color="#8FB8FF" />
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    height: '88%',
    backgroundColor: '#0B1020',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  handleWrap: { alignItems: 'center', paddingVertical: 6 },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  headerText: { gap: 2 },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  tabs: { gap: 6, paddingVertical: 4, paddingRight: 16 },
  tabChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  tabChipActive: { backgroundColor: '#2E6BE6' },
  searchWrap: { marginBottom: 8 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: { flex: 1, color: '#FFFFFF', fontSize: 14, padding: 0 },
  suggestRow: { gap: 6, paddingTop: 8, paddingRight: 16 },
  suggestChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  loadMore: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(143,184,255,0.35)',
    backgroundColor: 'rgba(143,184,255,0.08)',
    paddingVertical: 10,
    marginTop: 8,
  },
  list: { paddingBottom: 16, gap: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 12,
  },
  thumb: {
    width: 104,
    height: 60,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  emptyText: { textAlign: 'center' },
});
