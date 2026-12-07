import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import * as Location from 'expo-location';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { useStartDirectConversation } from '@/features/messaging/hooks/use-chat';
import { SafetySheet } from '@/features/safety/components/SafetySheet';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useActivities, useJoinRequests, useRespondJoin } from '../hooks/use-activities';
import type { ActivityEntry, ActivitySort } from '../types';
import { ActivityCard } from './ActivityCard';

// 'venues' sahte sıralaması: mekâna bağlı check-in'leri istemci tarafında süzer.
type SectionSort = ActivitySort | 'venues';

const SORTS: { key: SectionSort; label: string }[] = [
  { key: 'new', label: 'Yeni' },
  { key: 'friends', label: 'Bağlantılarım' },
  { key: 'nearby', label: 'Yakınımda' },
  { key: 'venues', label: 'Aktif mekânlar' },
];

export function JoinRequestsSheet({
  entry,
  onClose,
}: {
  entry: ActivityEntry | null;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const requests = useJoinRequests(entry?.post.id ?? null, !!entry);
  const respond = useRespondJoin();
  const chat = useStartDirectConversation();

  return (
    <SafetySheet
      visible={!!entry}
      onClose={onClose}
      title="Katılım istekleri"
      subtitle="Kabul edilenlerle mesajlaşabilirsin"
    >
      {(requests.data ?? []).length === 0 ? (
        <AppText variant="body" color="textSecondary" align="center" style={styles.requestsEmpty}>
          {requests.isLoading ? 'Yükleniyor…' : 'Bekleyen istek yok.'}
        </AppText>
      ) : (
        (requests.data ?? []).map((request) => {
          const name =
            [request.profile?.first_name, request.profile?.last_name]
              .filter(Boolean)
              .join(' ')
              .trim() ||
            request.profile?.username ||
            'Kullanıcı';
          return (
            <View
              key={request.id}
              style={[styles.requestRow, { borderColor: theme.colors.border }]}
            >
              <Avatar
                uri={mediaPublicUrl('avatar', request.profile?.avatar_path)}
                name={name}
                size={36}
              />
              <View style={styles.requestText}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  {name}
                </AppText>
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {request.status === 'accepted' ? 'Katıldı' : 'Katılmak istiyor'}
                </AppText>
              </View>
              {request.status === 'pending' ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Kabul et"
                    onPress={() =>
                      void respond.mutateAsync({ requestId: request.id, action: 'accept' })
                    }
                    style={({ pressed }) => [
                      styles.requestAction,
                      { backgroundColor: theme.colors.successSoft, opacity: pressed ? 0.75 : 1 },
                    ]}
                  >
                    <Ionicons name="checkmark" size={16} color={theme.colors.success} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Reddet"
                    onPress={() =>
                      void respond.mutateAsync({ requestId: request.id, action: 'decline' })
                    }
                    style={({ pressed }) => [
                      styles.requestAction,
                      { backgroundColor: theme.colors.dangerSoft, opacity: pressed ? 0.75 : 1 },
                    ]}
                  >
                    <Ionicons name="close" size={16} color={theme.colors.danger} />
                  </Pressable>
                </>
              ) : request.status === 'accepted' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${name} ile mesajlaş`}
                  disabled={chat.isPending}
                  onPress={() => {
                    onClose();
                    chat.mutate(request.requester_id, {
                      onSuccess: ({ id }) => router.push(`/chat/${id}` as never),
                      onError: () => router.push('/messages' as never),
                    });
                  }}
                  style={({ pressed }) => [
                    styles.requestAction,
                    {
                      backgroundColor: theme.colors.primarySoft,
                      opacity: pressed || chat.isPending ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name="chatbubble-outline"
                    size={15}
                    color={theme.colors.primaryDeep}
                  />
                </Pressable>
              ) : null}
            </View>
          );
        })
      )}
    </SafetySheet>
  );
}

/**
 * Ana sayfa "Şu An Trabzon'da" bölümü.
 *
 * Hikâyeler rayının hemen altına, Anlık Gelişmeler'in üstüne yerleşir.
 * Kompakt yatay kartlar: ekranı kaplamaz, yatay kaydırılır.
 */
export function ActivitySection() {
  const { theme } = useTheme();

  const [sort, setSort] = useState<SectionSort>('new');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [requestsEntry, setRequestsEntry] = useState<ActivityEntry | null>(null);

  const activities = useActivities(
    sort === 'venues' ? 'new' : sort,
    sort === 'nearby' ? coords : null,
  );
  const items = useMemo(() => {
    const all = activities.data?.pages.flatMap((page) => page.items) ?? [];
    return sort === 'venues' ? all.filter((e) => e.activity?.place_id) : all;
  }, [activities.data, sort]);

  const selectSort = useCallback(
    async (key: SectionSort) => {
      haptics.selection();
      setSort(key);
      if (key === 'nearby' && !coords) {
        try {
          const permission = await Location.requestForegroundPermissionsAsync();
          if (permission.granted) {
            const current = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            });
            setCoords({
              lat: current.coords.latitude,
              lng: current.coords.longitude,
            });
          }
        } catch {
          // Konum izni reddedilirse yakınlık sıralaması etiket sırasına düşer.
        }
      }
    },
    [coords],
  );

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={[styles.liveDot, { backgroundColor: theme.colors.success }]} />
          <AppText variant="bodyStrong">{"Şu An Trabzon'da"}</AppText>
        </View>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          Ne yapıyorsun? Anını paylaş, sana katılmak isteyenlerle buluş.
        </AppText>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.sortContent}
      >
        {SORTS.map((option) => {
          const active = sort === option.key;
          return (
            <Pressable
              key={option.key}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              accessibilityState={{ selected: active }}
              onPress={() => void selectSort(option.key)}
              style={({ pressed }) => [
                styles.sortChip,
                {
                  backgroundColor: active ? theme.colors.primarySoft : theme.colors.surface,
                  borderColor: active ? theme.colors.primary : theme.colors.border,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <AppText variant="caption" color={active ? 'primaryDeep' : 'textSecondary'}>
                {option.label}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rail}
        keyboardShouldPersistTaps="handled"
      >
        {items.map((entry) => (
          <ActivityCard key={entry.post.id} entry={entry} onOpenRequests={setRequestsEntry} />
        ))}

        {!activities.isLoading && items.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { borderColor: theme.colors.border, borderRadius: theme.radius.lg },
            ]}
          >
            <Ionicons name="people-outline" size={20} color={theme.colors.textTertiary} />
            <AppText variant="caption" color="textSecondary" align="center">
              Şu an sessiz — ilk aktiviteyi sen paylaş.
            </AppText>
          </View>
        ) : null}
      </ScrollView>

      <JoinRequestsSheet entry={requestsEntry} onClose={() => setRequestsEntry(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { paddingTop: 4, paddingBottom: 12, gap: 10 },
  header: { paddingHorizontal: 20, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  sortContent: { paddingHorizontal: 20, gap: 8 },
  sortChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  rail: { paddingHorizontal: 20, gap: 10 },
  emptyCard: {
    width: 210,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
    borderWidth: 1,
  },
  requestsEmpty: { paddingVertical: 22 },
  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  requestText: { flex: 1, gap: 1 },
  requestAction: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
