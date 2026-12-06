import Ionicons from '@expo/vector-icons/Ionicons';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from '@/utils/router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';

import { ActionSheet, AppText, Avatar, IconButton, Screen, ScreenHeader, QuickRefreshControl } from '@/components/ui';
import { callPermissionsGranted } from '@/features/calls/call-permissions';
import { CallPermissionSheet } from '@/features/calls/components/CallPermissionSheet';
import type { CallKind } from '@/features/calls/call-permissions';
import { useActiveCall } from '@/features/calls/active-call-context';
import {
  flattenCallHistory,
  useCallBlockToggle,
  useCallHistory,
  useClearCallHistory,
  useHideCallHistoryItem,
} from '@/features/calls/hooks/use-call-history';
import { formatCallDuration } from '@/features/calls/constants';
import type { CallHistoryItem } from '@/features/calls/services/call-history-service';
import { useStartCall } from '@/features/messaging/hooks/use-chat';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDayLabelTr, formatShortDateTr, formatTimeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

type Row =
  | { type: 'header'; key: string; label: string }
  | { type: 'call'; key: string; item: CallHistoryItem };

type CallFilter = 'all' | 'incoming' | 'outgoing' | 'missed';

const FILTERS: { key: CallFilter; label: string }[] = [
  { key: 'all', label: 'Tümü' },
  { key: 'incoming', label: 'Gelen' },
  { key: 'outgoing', label: 'Giden' },
  { key: 'missed', label: 'Cevapsız' },
];

export default function CallHistoryScreen() {
  return (
    <FeatureGate feature="module.calls" title="Aramalar">
      <CallHistoryScreenInner />
    </FeatureGate>
  );
}

function CallHistoryScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const activeCall = useActiveCall();

  const history = useCallHistory();
  const clear = useClearCallHistory();
  const hide = useHideCallHistoryItem();
  const blockToggle = useCallBlockToggle();
  const startCall = useStartCall();

  const [menuTarget, setMenuTarget] = useState<CallHistoryItem | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingCall, setPendingCall] = useState<{ conversationId: string; kind: CallKind } | null>(null);
  const [filter, setFilter] = useState<CallFilter>('all');

  const items = useMemo(() => flattenCallHistory(history.data), [history.data]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') {
      return items;
    }
    if (filter === 'missed') {
      return items.filter((item) => item.status === 'missed');
    }
    return items.filter((item) => item.direction === filter);
  }, [filter, items]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let lastDay = '';
    for (const item of filteredItems) {
      const day = formatDayLabelTr(item.created_at);
      if (day !== lastDay) {
        out.push({ type: 'header', key: `day-${day}-${item.id}`, label: day });
        lastDay = day;
      }
      out.push({ type: 'call', key: item.id, item });
    }
    return out;
  }, [filteredItems]);

  const openMenu = useCallback((item: CallHistoryItem) => {
    haptics.press();
    setMenuTarget(item);
    setMenuOpen(true);
  }, []);

  const confirmClear = () => {
    if (items.length === 0) {
      return;
    }
    Alert.alert(
      'Arama geçmişini temizle',
      'Tüm arama kayıtları yalnızca senin geçmişinden kaldırılacak. Karşı tarafın geçmişi etkilenmez.',
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Temizle',
          style: 'destructive',
          onPress: () => {
            clear.mutate(undefined, {
              onSuccess: () => haptics.success(),
              onError: (error) => Alert.alert('Geçmiş temizlenemedi', error.message),
            });
          },
        },
      ],
    );
  };

  const beginRedial = (conversationId: string, kind: CallKind) => {
    startCall.mutate(
      { conversationId, kind },
      {
        onSuccess: ({ id }) => activeCall.open(id),
        onError: (error) => Alert.alert('Arama başlatılamadı', error.message),
      },
    );
  };

  const redial = (item: CallHistoryItem, kind: CallKind) => {
    if (activeCall.hasActiveCall) {
      Alert.alert('Devam eden arama', 'Önce mevcut aramayı bitirmelisin.');
      return;
    }
    void callPermissionsGranted(kind)
      .then((granted) => {
        if (granted) {
          beginRedial(item.conversation_id, kind);
        } else {
          setPendingCall({ conversationId: item.conversation_id, kind });
        }
      })
      .catch(() => setPendingCall({ conversationId: item.conversation_id, kind }));
  };

  const toggleBlock = (item: CallHistoryItem) => {
    const blocked = !item.peer_call_blocked;
    const name = displayName(item);
    if (!blocked) {
      blockToggle.mutate(
        { userId: item.peer_id, blocked: false },
        {
          onSuccess: () => haptics.selection(),
          onError: (error) => Alert.alert('İşlem tamamlanamadı', error.message),
        },
      );
      return;
    }

    Alert.alert(
      'Aramayı engelle',
      `${name} artık seni arayamaz. Mesajlaşma ve profil görünürlüğü değişmez.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Engelle',
          style: 'destructive',
          onPress: () =>
            blockToggle.mutate(
              { userId: item.peer_id, blocked: true },
              {
                onSuccess: () => haptics.success(),
                onError: (error) => Alert.alert('İşlem tamamlanamadı', error.message),
              },
            ),
        },
      ],
    );
  };

  const renderRow = useCallback(
    ({ item }: { item: Row }) => {
      if (item.type === 'header') {
        return (
          <AppText variant="overline" color="textTertiary" style={styles.dayHeader}>
            {item.label}
          </AppText>
        );
      }

      return (
        <CallHistoryRow
          item={item.item}
          onPress={() => openMenu(item.item)}
        />
      );
    },
    [openMenu],
  );

  const empty = history.isLoading ? (
    <View style={styles.state}>
      <ActivityIndicator color={theme.colors.primary} />
    </View>
  ) : history.isError ? (
    <View style={styles.state}>
      <Ionicons name="cloud-offline-outline" size={30} color={theme.colors.textSecondary} />
      <AppText variant="h3" align="center">
        Arama geçmişi yüklenemedi
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        Bağlantını kontrol edip tekrar dene.
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Tekrar dene"
        onPress={() => void history.refetch()}
        style={[styles.stateButton, { backgroundColor: theme.colors.primarySoft }]}
      >
        <AppText variant="label" color="primaryDeep">
          Tekrar dene
        </AppText>
      </Pressable>
    </View>
  ) : filter !== 'all' ? (
    <View style={styles.state}>
      <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons
          name={
            filter === 'missed'
              ? 'call-outline'
              : filter === 'incoming'
                ? 'arrow-down-outline'
                : 'arrow-up-outline'
          }
          size={26}
          color={theme.colors.primaryDeep}
        />
      </View>
      <AppText variant="h3" align="center">
        {filter === 'missed'
          ? 'Cevapsız arama yok'
          : filter === 'incoming'
            ? 'Gelen arama yok'
            : 'Giden arama yok'}
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        Bu filtrede kayıt bulunmuyor.
      </AppText>
    </View>
  ) : (
    <View style={styles.state}>
      <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons name="call-outline" size={26} color={theme.colors.primaryDeep} />
      </View>
      <AppText variant="h3" align="center">
        Arama geçmişi boş
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        Sesli ve görüntülü aramaların; gelen, giden, cevapsız ve reddedilen tüm kayıtları burada
        listelenir.
      </AppText>
    </View>
  );

  return (
    <Screen edges={['top', 'left', 'right']} padded={false}>
      <View style={styles.headerWrap}>
        <ScreenHeader
          title="Aramalar"
          subtitle={
            filteredItems.length > 0 ? `${filteredItems.length} kayıt` : 'Sesli ve görüntülü görüşmeler'
          }
          onBack={() => router.back()}
          right={
            <View style={styles.headerActions}>
              <IconButton
                name="ban-outline"
                accessibilityLabel="Arama engelleri"
                size={21}
                onPress={() => router.push('/call-blocks' as never)}
              />
              {items.length > 0 ? (
                <IconButton
                  name="trash-outline"
                  accessibilityLabel="Arama geçmişini temizle"
                  size={21}
                  onPress={confirmClear}
                />
              ) : null}
            </View>
          }
        />
      </View>

      <View
        style={[
          styles.segmented,
          {
            backgroundColor: theme.colors.surfaceMuted,
            borderColor: theme.colors.border,
          },
        ]}
      >
        {FILTERS.map((entry) => {
          const active = filter === entry.key;
          return (
            <Pressable
              key={entry.key}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${entry.label} aramalar`}
              onPress={() => {
                haptics.selection();
                setFilter(entry.key);
              }}
              style={[
                styles.segment,
                active
                  ? [styles.segmentActive, { backgroundColor: theme.colors.surface }, theme.shadows.xs]
                  : null,
              ]}
            >
              <AppText
                variant="label"
                color={active ? 'text' : 'textSecondary'}
              >
                {entry.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      <FlashList
        data={rows}
        renderItem={renderRow}
        keyExtractor={(row) => row.key}
        ListEmptyComponent={empty}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        onEndReached={
          history.hasNextPage && !history.isFetchingNextPage
            ? () => void history.fetchNextPage()
            : undefined
        }
        onEndReachedThreshold={0.4}
        refreshControl={
          <QuickRefreshControl
            refreshing={history.isRefetching && !history.isFetchingNextPage}
            onRefresh={() => void history.refetch()}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        }
        ListFooterComponent={
          items.length > 0 ? (
            <View style={styles.footer}>
              <Ionicons name="lock-closed-outline" size={12} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textTertiary" align="center">
                Geçmiş yalnızca senin hesabında görünür.
              </AppText>
            </View>
          ) : null
        }
      />

      <ActionSheet
        visible={menuOpen}
        title={menuTarget ? displayName(menuTarget) : undefined}
        message={
          menuTarget
            ? `${menuTarget.kind === 'video' ? 'Görüntülü' : 'Sesli'} · ${statusLabel(menuTarget)}`
            : undefined
        }
        items={[
          { key: 'audio', label: 'Sesli ara', icon: 'call-outline' },
          { key: 'video', label: 'Görüntülü ara', icon: 'videocam-outline' },
          {
            key: 'block',
            label: menuTarget?.peer_call_blocked ? 'Arama engelini kaldır' : 'Aramayı engelle',
            icon: menuTarget?.peer_call_blocked ? 'shield-checkmark-outline' : 'ban-outline',
            destructive: !menuTarget?.peer_call_blocked,
            description: menuTarget?.peer_call_blocked
              ? 'Bu kişi yeniden arayabilir.'
              : 'Bu kişinin seni araması engellenir.',
          },
          {
            key: 'delete',
            label: 'Geçmişten sil',
            icon: 'trash-outline',
            destructive: true,
          },
        ]}
        onClose={() => setMenuOpen(false)}
        onSelect={(key) => {
          const target = menuTarget;
          setMenuOpen(false);
          if (!target) {
            return;
          }
          if (key === 'audio') {
            redial(target, 'audio');
          } else if (key === 'video') {
            redial(target, 'video');
          } else if (key === 'block') {
            toggleBlock(target);
          } else if (key === 'delete') {
            hide.mutate(target.id, {
              onSuccess: () => haptics.selection(),
              onError: (error) => Alert.alert('Kayıt silinemedi', error.message),
            });
          }
        }}
      />

      <CallPermissionSheet
        visible={pendingCall !== null}
        kind={pendingCall?.kind ?? 'audio'}
        onClose={() => setPendingCall(null)}
        onProceed={() => {
          const pending = pendingCall;
          setPendingCall(null);
          if (pending) {
            beginRedial(pending.conversationId, pending.kind);
          }
        }}
      />
    </Screen>
  );
}

function CallHistoryRow({ item, onPress }: { item: CallHistoryItem; onPress: () => void }) {
  const { theme } = useTheme();
  const name = displayName(item);
  // iOS Recents: yalnızca sana gelen cevapsız/reddedilen aramalar kırmızı
  // isimle işaretlenir; konuşulan ve giden aramalar normal renkte kalır.
  const isMissed =
    (item.status === 'missed' || item.status === 'declined') &&
    item.direction === 'incoming';
  const icon = item.direction === 'outgoing' ? 'arrow-up-outline' : 'arrow-down-outline';
  const tint = isMissed
    ? theme.colors.danger
    : item.direction === 'outgoing'
      ? theme.colors.primaryDeep
      : theme.colors.success;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${statusLabel(item)}. Seçenekleri aç`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
      ]}
    >
      <View style={styles.avatarWrap}>
        <Avatar uri={mediaPublicUrl('avatar', item.peer_avatar_path)} name={name} size={48} />
        <View
          style={[
            styles.directionBadge,
            {
              backgroundColor: isMissed ? theme.colors.dangerSoft : theme.colors.surface,
              borderColor: theme.colors.background,
            },
          ]}
        >
          <Ionicons name={icon} size={11} color={tint} />
        </View>
      </View>

      <View style={styles.rowBody}>
        <View style={styles.nameRow}>
          <AppText
            variant="bodyStrong"
            numberOfLines={1}
            color={isMissed ? 'danger' : undefined}
            style={styles.name}
          >
            {name}
          </AppText>
          {item.kind === 'video' ? (
            <Ionicons name="videocam-outline" size={13} color={theme.colors.textTertiary} />
          ) : null}
          {item.peer_call_blocked ? (
            <Ionicons name="ban-outline" size={12} color={theme.colors.danger} />
          ) : null}
        </View>
        <AppText variant="caption" color="textSecondary" numberOfLines={1}>
          {statusLabel(item)}
        </AppText>
      </View>

      <View style={styles.rowRight}>
        <AppText variant="caption" color="textTertiary">
          {formatRowTime(item.created_at)}
        </AppText>
        <Ionicons name="ellipsis-horizontal" size={15} color={theme.colors.textTertiary} />
      </View>
    </Pressable>
  );
}

function displayName(item: CallHistoryItem): string {
  const full = `${item.peer_first_name ?? ''} ${item.peer_last_name ?? ''}`.trim();
  return full || `@${item.peer_username}`;
}

function statusLabel(item: CallHistoryItem): string {
  if (item.status === 'missed') {
    return item.direction === 'incoming' ? 'Cevapsız arama' : 'Yanıtlanmadı';
  }
  if (item.status === 'declined') {
    return item.direction === 'incoming' ? 'Reddettin' : 'Reddedildi';
  }
  if (item.status === 'failed') {
    return 'Arama başarısız';
  }
  const seconds =
    item.duration_seconds > 0
      ? item.duration_seconds
      : callSecondsFromTimestamps(item);
  const duration = formatCallDuration(seconds);
  const base = item.direction === 'incoming' ? 'Gelen arama' : 'Giden arama';
  return duration ? `${base} · ${duration}` : base;
}

/** Kayıtta süre alanı boşsa başlangıç/bitiş zamanlarından hesaplanır. */
function callSecondsFromTimestamps(item: CallHistoryItem): number {
  if (!item.started_at || !item.ended_at) {
    return 0;
  }
  const start = new Date(item.started_at).getTime();
  const end = new Date(item.ended_at).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return 0;
  }
  return Math.max(0, Math.floor((end - start) / 1000));
}

function formatRowTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay ? formatTimeTr(date) : formatShortDateTr(date);
}

const styles = StyleSheet.create({
  headerWrap: { paddingHorizontal: 20 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  segmented: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 6,
    padding: 3,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 11,
  },
  segmentActive: { borderRadius: 11 },
  listContent: { paddingHorizontal: 12, paddingBottom: 28 },
  dayHeader: { paddingHorizontal: 12, paddingTop: 16, paddingBottom: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 18,
    minHeight: 68,
  },
  avatarWrap: { position: 'relative' },
  directionBadge: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 19,
    height: 19,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { flexShrink: 1 },
  rowRight: { alignItems: 'flex-end', gap: 5 },
  state: {
    paddingHorizontal: 40,
    paddingTop: 48,
    paddingBottom: 30,
    alignItems: 'center',
    gap: 9,
  },
  stateIcon: {
    width: 56,
    height: 56,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  stateButton: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    marginTop: 8,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 18,
  },
});
