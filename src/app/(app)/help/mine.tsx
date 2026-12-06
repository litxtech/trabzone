import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, QuickRefreshControl, Skeleton } from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { HelpEmptyState } from '@/features/help/components/HelpBits';
import { HelpRequestCard } from '@/features/help/components/HelpRequestCard';
import { HelpOfferCard } from '@/features/help/components/HelpOfferCard';
import { useMyHelpOffers, useMyHelpRequests } from '@/features/help/hooks/use-help';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

type Tab = 'requests' | 'offers' | 'done' | 'cancelled';

const TABS: { key: Tab; label: string }[] = [
  { key: 'requests', label: 'Taleplerim' },
  { key: 'offers', label: 'Tekliflerim' },
  { key: 'done', label: 'Tamamlanan' },
  { key: 'cancelled', label: 'İptal / Süresi' },
];

export default function HelpMineScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('requests');

  const requests = useMyHelpRequests(
    tab === 'requests'
      ? 'active'
      : tab === 'done'
        ? 'done'
        : tab === 'cancelled'
          ? 'cancelled'
          : 'all',
  );
  const offers = useMyHelpOffers(tab === 'offers' ? 'all' : 'active');
  const notices = useMyHelpRequests('all');

  const activeQuery = tab === 'offers' ? offers : requests;
  const isLoading = activeQuery.isLoading;
  const requestItems = useMemo(
    () => (tab === 'offers' ? [] : (requests.data ?? [])),
    [tab, requests.data],
  );
  const offerItems = useMemo(
    () => (tab === 'offers' ? (offers.data ?? []) : []),
    [tab, offers.data],
  );
  void notices;

  return (
    <Screen edges={['top', 'left', 'right']} keyboardAware={false}>
      <ScreenHeader title="Dost Zorda Kayıtlarım" onBack={() => router.back()} />

      <View style={styles.tabsWrap}>
        <View style={[styles.tabs, { backgroundColor: theme.colors.surfaceMuted }]}>
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <Pressable
                key={t.key}
                accessibilityRole="button"
                onPress={() => {
                  haptics.selection();
                  setTab(t.key);
                }}
                style={[
                  styles.tab,
                  active && [
                    styles.tabActive,
                    { backgroundColor: theme.colors.surface },
                    theme.shadows.xs,
                  ],
                ]}
              >
                <AppText variant="caption" color={active ? 'text' : 'textTertiary'}>
                  {t.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.list}
        refreshControl={
          <QuickRefreshControl
            refreshing={activeQuery.isRefetching}
            onRefresh={() => void activeQuery.refetch()}
          />
        }
      >
        {isLoading ? (
          <View style={styles.gap}>
            <Skeleton height={120} radius={18} />
            <Skeleton height={120} radius={18} />
          </View>
        ) : tab === 'offers' ? (
          offerItems.length === 0 ? (
            <HelpEmptyState
              icon="hand-left-outline"
              title="Henüz teklif yok"
              message="Bir çağrıya yardım teklifi gönderdiğinde burada listelenir."
            />
          ) : (
            offerItems.map((offer) => (
              <Pressable
                key={offer.id}
                accessibilityRole="button"
                onPress={() => router.push(`/help/request/${offer.request_id}` as never)}
              >
                <HelpOfferCard offer={offer} isOwner={false} />
                {offer.request ? (
                  <AppText variant="caption" color="textTertiary" style={styles.offerLink}>
                    {offer.request.title}
                  </AppText>
                ) : null}
              </Pressable>
            ))
          )
        ) : requestItems.length === 0 ? (
          <HelpEmptyState
            icon="albums-outline"
            title="Kayıt yok"
            message={
              tab === 'requests'
                ? 'Aktif yardım talebin yok. Zor durumda kaldığında Yardım İste ile çağrı açabilirsin.'
                : tab === 'done'
                  ? 'Tamamlanan yardım sürecin henüz yok.'
                  : 'İptal edilen veya süresi dolan çağrın yok.'
            }
          />
        ) : (
          requestItems.map((request) => (
            <View key={request.id} style={styles.gap}>
              <HelpRequestCard
                request={request}
                onPress={() => router.push(`/help/request/${request.id}` as never)}
              />
              {request.pending_offers ? (
                <View style={styles.pendingRow}>
                  <Ionicons name="notifications-outline" size={12} color={theme.colors.accent} />
                  <AppText variant="caption" color="accent">
                    {request.pending_offers} bekleyen teklif
                  </AppText>
                </View>
              ) : null}
            </View>
          ))
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabsWrap: { padding: 14, paddingBottom: 4 },
  tabs: { flexDirection: 'row', gap: 4, borderRadius: 999, padding: 4 },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 999,
  },
  tabActive: { borderRadius: 999 },
  list: { padding: 14, gap: 12, paddingBottom: 40 },
  gap: { gap: 6 },
  pendingRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 4 },
  offerLink: { paddingLeft: 4, paddingTop: 4 },
});
