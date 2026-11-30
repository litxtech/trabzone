import Ionicons from '@expo/vector-icons/Ionicons';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useIsFocused } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import {
  ActionSheet,
  AppText,
  Avatar,
  IconButton,
  Screen,
  Skeleton,
  TextField,
  QuickRefreshControl,
} from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { FounderBadge } from '@/features/founder/FounderBadge';

import { NewChatSheet } from '@/features/messaging/components/NewChatSheet';
import {
  useConversationListRealtime,
  useConversations,
  useLeaveConversation,
  useMuteConversation,
  usePinConversation,
} from '@/features/messaging/hooks/use-chat';
import type { Conversation } from '@/features/messaging/services/messaging-service';
import { useChatDrafts } from '@/features/messaging/drafts/draft-store';
import { useSession } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { formatShortDateTr, formatTimeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

/**
 * Listenin son kaydirma konumu. Sohbete girip geri donuldugunde ekran yeniden
 * baglanabiliyor (ozellikle web'de); FlashList bu durumda offset'i sifirliyor
 * ve kullanici listeyi bastan gormek zorunda kaliyordu. Konum modul
 * seviyesinde tutulur, boylece bilesen yeniden olusturulsa da korunur.
 */
let savedScrollOffset = 0;

export default function MessagesScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const session = useSession();
  const myId = session?.user?.id ?? null;

  const conversations = useConversations();
  // Gönderilmemiş taslaklar listede "Taslak: ..." olarak görünür.
  const drafts = useChatDrafts();
  useConversationListRealtime();

  const listRef = useRef<FlashListRef<Conversation>>(null);
  const isFocused = useIsFocused();
  // Yenileme gostergesi yalnizca kullanici listeyi cektiginde gorunur.
  // Arka plandaki tazelemeler (realtime olaylari, 30 sn'lik rozet sorgusu)
  // listeyi "yukleniyormus" gibi gostermemeli.
  const [refreshing, setRefreshing] = useState(false);

  const [query, setQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerMode, setComposerMode] = useState<'direct' | 'group'>('direct');
  const [actionOpen, setActionOpen] = useState(false);
  const [menuTarget, setMenuTarget] = useState<Conversation | null>(null);

  const mute = useMuteConversation();
  const pin = usePinConversation();
  const leave = useLeaveConversation();

  const items = useMemo(() => {
    // Sunucu son aktiviteye gore sirali gonderir; mesajsiz yeni sohbetler icin
    // olusturma zamanini kullanir. Burada `last_message_at` ile yeniden
    // siralaninca degeri bos olan sohbetler listenin en altina dusuyordu.
    // Siralamayi bozmadan yalnizca sabitlenenleri basa aliyoruz.
    const all = conversations.data ?? [];
    const pinned: Conversation[] = [];
    const rest: Conversation[] = [];
    for (const conversation of all) {
      (conversation.is_pinned ? pinned : rest).push(conversation);
    }
    const list = [...pinned, ...rest];
    const needle = query.trim().toLocaleLowerCase('tr-TR');
    if (!needle) {
      return list;
    }
    return list.filter((conversation) =>
      `${conversation.title} ${conversation.last_message_preview ?? ''} ${conversation.peer_username ?? ''}`
        .toLocaleLowerCase('tr-TR')
        .includes(needle),
    );
  }, [conversations.data, query]);

  const unreadTotal = useMemo(
    () => (conversations.data ?? []).reduce((total, item) => total + item.unread_count, 0),
    [conversations.data],
  );

  const refetchConversations = conversations.refetch;
  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void refetchConversations().finally(() => setRefreshing(false));
  }, [refetchConversations]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      // Ekran odakta degilken (sohbet acikken) gelen olculer, gecis
      // animasyonunun kaydirdigi degeri tasir; onlari kaydetmiyoruz.
      if (!isFocused) {
        return;
      }
      savedScrollOffset = event.nativeEvent.contentOffset.y;
    },
    [isFocused],
  );

  // Sohbetten donuste liste kaldigi yerden devam eder. Data ilk karede hazir
  // olmayabilecegi icin konum bir sonraki karede ve kisa bir gecikmeyle
  // uygulanir; ayni offset'e iki kez gitmek zararsizdir.
  useEffect(() => {
    if (!isFocused || items.length === 0 || savedScrollOffset <= 0) {
      return undefined;
    }
    const restore = () => {
      listRef.current?.scrollToOffset({ offset: savedScrollOffset, animated: false });
    };
    const frame = requestAnimationFrame(restore);
    const timer = setTimeout(restore, 80);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [isFocused, items.length]);

  const openConversation = useCallback(
    (id: string) => {
      setComposerOpen(false);
      router.push(`/chat/${id}` as never);
    },
    [router],
  );

  const openComposer = (mode: 'direct' | 'group') => {
    haptics.tap();
    setComposerMode(mode);
    setComposerOpen(true);
  };

  const openMenu = useCallback((conversation: Conversation) => {
    haptics.press();
    setMenuTarget(conversation);
    setActionOpen(true);
  }, []);

  const confirmLeave = () => {
    if (!menuTarget) {
      return;
    }
    const target = menuTarget;
    setActionOpen(false);
    Alert.alert(
      target.kind === 'group' ? 'Gruptan ayrıl' : 'Sohbeti kapat',
      target.kind === 'group'
        ? `"${target.title}" grubundan ayrılmak istiyor musun?`
        : 'Bu sohbet listeden kaldırılacak. Yeni mesaj gelirse yeniden görünür.',
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Ayrıl',
          style: 'destructive',
          onPress: () =>
            leave.mutate(target.id, {
              onSuccess: () => haptics.success(),
              onError: (error) => Alert.alert('İşlem tamamlanamadı', error.message),
            }),
        },
      ],
    );
  };

  const renderConversation = useCallback(
    ({ item }: { item: Conversation }) => {
      const unread = item.unread_count > 0;
      const preview =
        item.last_message_preview ??
        (item.kind === 'group' ? 'Grup oluşturuldu' : 'Sohbeti başlat');
      const isMine = item.last_message_sender_id === myId;
      const draft = drafts[item.id]?.text.trim() ?? '';

      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.title} sohbetini aç${unread ? `, ${item.unread_count} okunmamış` : ''}`}
          onPress={() => router.push(`/chat/${item.id}` as never)}
          onLongPress={() => openMenu(item)}
          style={({ pressed }) => [
            styles.row,
            { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
          ]}
        >
          <View>
            <Avatar
              uri={mediaPublicUrl('avatar', item.avatar_path)}
              name={item.title}
              size={54}
              recycleKey={item.id}
            />
            {item.kind === 'group' ? (
              <View
                style={[
                  styles.groupBadge,
                  {
                    backgroundColor: theme.colors.primaryDeep,
                    borderColor: theme.colors.background,
                  },
                ]}
              >
                <Ionicons name="people" size={10} color={theme.colors.onPrimary} />
              </View>
            ) : null}
          </View>

          <View style={styles.rowBody}>
            <View style={styles.rowTop}>
              {item.is_pinned ? (
                <Ionicons name="bookmark" size={12} color={theme.colors.primaryDeep} />
              ) : null}
              <AppText variant="bodyStrong" numberOfLines={1} style={styles.titleText}>
                {item.title}
              </AppText>
              {item.peer_is_founder ? (
                <FounderBadge size={13} username={item.peer_username} />
              ) : null}
            </View>

            <View style={styles.rowBottom}>
              {draft ? (
                <AppText
                  variant="caption"
                  color="danger"
                  numberOfLines={1}
                  style={styles.flex}
                >
                  Taslak: {draft}
                </AppText>
              ) : (
                <AppText
                  variant="caption"
                  color={unread ? 'text' : 'textSecondary'}
                  numberOfLines={1}
                  style={styles.flex}
                >
                  {isMine ? 'Sen: ' : ''}
                  {preview}
                </AppText>
              )}

              <View style={styles.rowMeta}>
                <AppText
                  variant="caption"
                  color={unread ? 'primaryDeep' : 'textTertiary'}
                  style={styles.rowTime}
                >
                  {formatConversationTime(item.last_message_at)}
                </AppText>
                {isMine && item.last_message_status ? (
                  <Ionicons
                    name={item.last_message_status === 'sent' ? 'checkmark' : 'checkmark-done'}
                    size={13}
                    color={
                      item.last_message_status === 'read'
                        ? theme.colors.primary
                        : theme.colors.textTertiary
                    }
                    accessibilityLabel={
                      item.last_message_status === 'read'
                        ? 'Okundu'
                        : item.last_message_status === 'delivered'
                          ? 'İletildi'
                          : 'Gönderildi'
                    }
                  />
                ) : null}

                {item.is_muted ? (
                  <Ionicons
                    name="notifications-off-outline"
                    size={14}
                    color={theme.colors.textTertiary}
                  />
                ) : null}

                {unread ? (
                  <View style={[styles.unread, { backgroundColor: theme.colors.primary }]}>
                    <AppText variant="caption" color="onPrimary" style={styles.unreadText}>
                      {item.unread_count > 99 ? '99+' : item.unread_count}
                    </AppText>
                  </View>
                ) : null}
              </View>
            </View>
          </View>
        </Pressable>
      );
    },
    [drafts, myId, openMenu, router, theme.colors],
  );

  const listEmpty = conversations.isLoading ? (
    <View style={styles.skeletons}>
      {[0, 1, 2, 3, 4, 5].map((key) => (
        <View key={key} style={styles.skeletonRow}>
          <Skeleton height={54} width={54} radius={27} />
          <View style={styles.skeletonText}>
            <Skeleton height={12} width="55%" radius={4} />
            <Skeleton height={10} width="80%" radius={4} />
          </View>
        </View>
      ))}
    </View>
  ) : conversations.isError ? (
    <View style={styles.state}>
      <Ionicons name="cloud-offline-outline" size={30} color={theme.colors.textSecondary} />
      <AppText variant="h3" align="center">
        Mesajlar yüklenemedi
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        Bağlantını kontrol edip tekrar dene.
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Tekrar dene"
        onPress={() => void conversations.refetch()}
        style={({ pressed }) => [
          styles.stateButton,
          { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.75 : 1 },
        ]}
      >
        <AppText variant="label" color="primaryDeep">
          Tekrar dene
        </AppText>
      </Pressable>
    </View>
  ) : query.trim() ? (
    <View style={styles.state}>
      <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons name="search-outline" size={24} color={theme.colors.primaryDeep} />
      </View>
      <AppText variant="bodyStrong" align="center">
        Eşleşen sohbet yok
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        &quot;{query.trim()}&quot; için sonuç bulunamadı.
      </AppText>
    </View>
  ) : (
    <View style={styles.state}>
      <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons name="chatbubbles-outline" size={26} color={theme.colors.primaryDeep} />
      </View>
      <AppText variant="h3" align="center">
        Henüz sohbet yok
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        Bir kişiyle birebir sohbet başlat ya da grup oluştur.
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Yeni sohbet başlat"
        onPress={() => openComposer('direct')}
        style={({ pressed }) => [
          styles.stateButton,
          { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
        ]}
      >
        <Ionicons name="create-outline" size={16} color={theme.colors.onPrimary} />
        <AppText variant="label" color="onPrimary">
          Yeni sohbet
        </AppText>
      </Pressable>
    </View>
  );

  return (
    <Screen edges={['top', 'left', 'right']} padded={false}>
      <View style={styles.header}>
        <IconButton
          name="chevron-back"
          accessibilityLabel="Geri"
          size={22}
          onPress={() => router.back()}
        />

        <View style={styles.headerTitles}>
          <AppText variant="h2">Mesajlar</AppText>
          <AppText variant="caption" color="textTertiary">
            {unreadTotal > 0
              ? `${unreadTotal} okunmamış mesaj`
              : items.length > 0
                ? `${items.length} sohbet`
                : 'Bağlantılarını buradan sürdür'}
          </AppText>
        </View>

        <View style={styles.headerActions}>
          <IconButton
            name="time-outline"
            accessibilityLabel="Arama geçmişi"
            size={22}
            onPress={() => router.push('/calls' as never)}
          />
          {/* Yeni sohbet ekranindaki mod secici grup olusturmayi da kapsar;
              bu yuzden tek aksiyon yeterli. */}
          <IconButton
            name="create-outline"
            accessibilityLabel="Yeni sohbet başlat"
            size={22}
            onPress={() => openComposer('direct')}
          />
        </View>
      </View>

      <View style={styles.searchWrap}>
        <TextField
          placeholder="Sohbetlerde ara"
          value={query}
          onChangeText={setQuery}
          leftIcon="search-outline"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          rightSlot={
            query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Aramayı temizle"
                onPress={() => setQuery('')}
              >
                <Ionicons name="close-circle" size={18} color={theme.colors.textTertiary} />
              </Pressable>
            ) : null
          }
        />
      </View>

      <FlashList
        ref={listRef}
        keyboardShouldPersistTaps="handled"
        data={items}
        renderItem={renderConversation}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={listEmpty}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        onScroll={handleScroll}
        scrollEventThrottle={60}
        refreshControl={
          <QuickRefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        }
        ListFooterComponent={
          items.length > 0 ? (
            <View style={styles.footer}>
              <Ionicons name="lock-closed-outline" size={12} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textTertiary" align="center">
                Sohbetler yalnızca üyeler tarafından okunabilir.
              </AppText>
            </View>
          ) : null
        }
      />

      <NewChatSheet
        visible={composerOpen}
        initialMode={composerMode}
        onClose={() => setComposerOpen(false)}
        onOpenConversation={openConversation}
      />

      <ActionSheet
        visible={actionOpen}
        title={menuTarget?.title}
        items={[
          {
            key: 'pin',
            label: menuTarget?.is_pinned ? 'Sabitlemeyi kaldır' : 'Sohbeti sabitle',
            icon: menuTarget?.is_pinned ? 'bookmark-outline' : 'bookmark',
          },
          {
            key: 'mute',
            label: menuTarget?.is_muted ? 'Bildirimleri aç' : 'Bildirimleri sessize al',
            icon: menuTarget?.is_muted ? 'notifications-outline' : 'notifications-off-outline',
          },
          {
            key: 'leave',
            label: menuTarget?.kind === 'group' ? 'Gruptan ayrıl' : 'Sohbeti kapat',
            icon: 'exit-outline',
            destructive: true,
          },
        ]}
        onClose={() => setActionOpen(false)}
        onSelect={(key) => {
          if (!menuTarget) {
            return;
          }
          if (key === 'pin') {
            const target = menuTarget;
            setActionOpen(false);
            pin.mutate(
              { conversationId: target.id, pinned: !target.is_pinned },
              {
                onSuccess: () => haptics.selection(),
                onError: (error) => Alert.alert('İşlem tamamlanamadı', error.message),
              },
            );
          } else if (key === 'mute') {
            const target = menuTarget;
            setActionOpen(false);
            mute.mutate(
              { conversationId: target.id, muted: !target.is_muted },
              {
                onSuccess: () => haptics.selection(),
                onError: (error) => Alert.alert('İşlem tamamlanamadı', error.message),
              },
            );
          } else if (key === 'leave') {
            confirmLeave();
          }
        }}
      />
    </Screen>
  );
}

function formatConversationTime(iso: string | null): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return formatTimeTr(date);
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) {
    return 'Dün';
  }

  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (diffDays < 7) {
    return date.toLocaleDateString('tr-TR', { weekday: 'short' });
  }
  return formatShortDateTr(date);
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
  },
  headerTitles: { flex: 1, gap: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  searchWrap: { paddingHorizontal: 20, paddingBottom: 10 },
  listContent: { paddingHorizontal: 12, paddingBottom: 28 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderRadius: 18,
    minHeight: 74,
  },
  rowBody: { flex: 1, gap: 3 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowBottom: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  rowTime: { flexShrink: 0 },
  titleText: { flexShrink: 1 },
  flex: { flex: 1 },
  groupBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unread: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: { fontSize: 10.5, lineHeight: 14 },
  skeletons: { paddingHorizontal: 8, paddingTop: 8, gap: 16 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  skeletonText: { flex: 1, gap: 7 },
  state: { paddingHorizontal: 40, paddingTop: 46, paddingBottom: 30, alignItems: 'center', gap: 9 },
  stateIcon: {
    width: 56,
    height: 56,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  stateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    marginTop: 8,
    minHeight: 42,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 18,
  },
});
