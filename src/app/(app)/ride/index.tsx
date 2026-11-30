import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import {
  ActionSheet,
  AppText,
  Button,
  IconButton,
  type ActionSheetItem,
} from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { useTheme } from '@/theme/ThemeProvider';

import {
  RideEmptyState,
  RideQuickAction,
  RideRouteBlock,
  RideSection,
  StatusPill,
} from '@/features/ride/components/RideBits';
import { RideOfferCard } from '@/features/ride/components/RideOfferCard';
import { RideRequestCard } from '@/features/ride/components/RideRequestCard';
import { RideHeader } from '@/features/ride/components/RideHeader';
import {
  useMyTrips,
  useRideDiscoverRequests,
  useRideOffersRealtime,
  useRideProfile,
  useRideSearch,
} from '@/features/ride/hooks/use-ride';
import type { RideDiscoverRequest, RideScope, RideSearchItem } from '@/features/ride/types';
import {
  SCOPE_LABEL,
  VERIFICATION_STATUS_LABEL,
  dayLabel,
  formatMoney,
  formatTime,
} from '@/features/ride/utils/format';
import { isIdentityVerified } from '@/features/ride/utils/identity';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { haptics } from '@/utils/haptics';

type When = 'any' | 'today' | 'tomorrow';

const WHEN_LABEL: Record<When, string> = {
  any: 'Esnek',
  today: 'Bugün',
  tomorrow: 'Yarın',
};

type FeedFilter = 'all' | 'offers' | 'requests';

const FEED_FILTERS: { key: FeedFilter; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { key: 'all', label: 'Tümü', icon: 'compass-outline' },
  { key: 'offers', label: 'Yolculuklar', icon: 'car-outline' },
  { key: 'requests', label: 'Yolcu talepleri', icon: 'hand-left-outline' },
];

type FeedEntry =
  | { kind: 'offer'; at: number; offer: RideSearchItem }
  | { kind: 'request'; at: number; request: RideDiscoverRequest };

const MENU_ITEMS: ActionSheetItem[] = [
  {
    key: 'requests',
    label: 'Yolcu taleplerim',
    icon: 'hand-left-outline',
    description: 'Açık taleplerini görüntüle',
  },
  { key: 'favorites', label: 'Favori güzergâhlar', icon: 'heart-outline' },
  { key: 'safety', label: 'Güvenlik merkezi', icon: 'shield-checkmark-outline' },
  { key: 'messages', label: 'Mesajlar', icon: 'chatbubbles-outline' },
  { key: 'verification', label: 'Doğrulamalar', icon: 'id-card-outline' },
  { key: 'archive', label: 'Arşiv ve raporlar', icon: 'archive-outline' },
  { key: 'policy', label: 'Yolculuk anlaşması', icon: 'document-text-outline' },
];

export default function RideLobbyScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const profile = useRideProfile();
  const trips = useMyTrips('upcoming');
  // Açık ekran görünürken ilan kartları canlı güncellenir.
  useRideOffersRealtime();

  const [scope, setScope] = useState<RideScope>('intracity');
  const [origin, setOrigin] = useState('');
  const [dest, setDest] = useState('');
  const [when, setWhen] = useState<When>('any');
  const [menuOpen, setMenuOpen] = useState(false);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [now, setNow] = useState(() => Date.now());

  // Keşfet akışı: sürücü ilanları + yolcu talepleri birlikte gelir.
  // Kalkışı geçen kayıtlar sunucuda `expired` olur; istemci de beklemeden
  // düşürsün diye her 30 sn'de yerel saat tazelenir.
  const offersFeed = useRideSearch({ scope: 'all', mode: 'all', limit: 24 }, 45_000);
  const requestsFeed = useRideDiscoverRequests({ scope: 'all', limit: 24 });
  const { data: myProfile } = useMyProfile();

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const upcoming = trips.data?.[0] ?? null;
  // Profildeki alan senkronsuz kalabildiği için onaylı belge kaydı da hesaba katılır.
  const identityApproved = isIdentityVerified(profile.data);

  const liveOffers = useMemo(() => {
    const items = offersFeed.data?.items ?? [];
    return items.filter(
      (item) =>
        (item.status === 'published' || item.status === 'full') &&
        new Date(item.depart_at).getTime() > now - 5 * 60_000,
    );
  }, [offersFeed.data, now]);

  const liveRequests = useMemo(() => {
    const items = requestsFeed.data?.items ?? [];
    return items.filter(
      (item) =>
        item.status === 'open' &&
        new Date(item.latest_depart).getTime() > now - 5 * 60_000,
    );
  }, [requestsFeed.data, now]);

  const feed = useMemo<FeedEntry[]>(() => {
    const entries: FeedEntry[] = [];
    if (feedFilter !== 'requests') {
      for (const offer of liveOffers) {
        entries.push({
          kind: 'offer',
          at: new Date(offer.depart_at).getTime(),
          offer,
        });
      }
    }
    if (feedFilter !== 'offers') {
      for (const request of liveRequests) {
        entries.push({
          kind: 'request',
          at: new Date(request.earliest_depart).getTime(),
          request,
        });
      }
    }
    return entries.sort((a, b) => a.at - b.at).slice(0, 16);
  }, [feedFilter, liveOffers, liveRequests]);

  const feedLoading = offersFeed.isLoading || requestsFeed.isLoading;
  const feedError = offersFeed.isError && requestsFeed.isError;
  const feedEmpty = !feedLoading && !feedError && feed.length === 0;
  const greeting = myProfile?.first_name?.trim()
    ? `Merhaba ${myProfile.first_name.trim()}`
    : 'Merhaba';

  const refreshFeed = () => {
    void offersFeed.refetch();
    void requestsFeed.refetch();
  };

  const goSearch = (nextScope: RideScope = scope) =>
    router.navigate({
      pathname: '/ride/search',
      params: {
        scope: nextScope,
        origin: origin.trim(),
        dest: dest.trim(),
        when,
      },
    } as never);

  const handleMenu = (key: string) => {
    setMenuOpen(false);
    switch (key) {
      case 'requests':
        router.navigate('/ride/requests' as never);
        break;
      case 'favorites':
        router.navigate('/ride/favorites' as never);
        break;
      case 'safety':
        router.navigate('/ride/safety' as never);
        break;
      case 'messages':
        router.navigate('/messages' as never);
        break;
      case 'verification':
        router.navigate('/ride/verification' as never);
        break;
      case 'archive':
        router.navigate('/ride/archive' as never);
        break;
      case 'policy':
        router.navigate('/ride/policy' as never);
        break;
      default:
        break;
    }
  };

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      scroll
      padded
      contentContainerStyle={styles.page}
    >
      <RideHeader
        title="Yolculuk"
        subtitle="Nereden nereye?"
        right={
          <View style={styles.headerActions}>
            <IconButton
              name="car-outline"
              accessibilityLabel="Garajım"
              variant="surface"
              size={19}
              onPress={() => router.navigate('/ride/garage' as never)}
            />
            <IconButton
              name="receipt-outline"
              accessibilityLabel="Yolculuklarım"
              variant="surface"
              size={19}
              onPress={() => router.navigate('/ride/trips' as never)}
            />
            <IconButton
              name="ellipsis-horizontal"
              accessibilityLabel="Diğer işlemler"
              variant="surface"
              size={19}
              onPress={() => setMenuOpen(true)}
            />
          </View>
        }
      />

      <LinearGradient
        colors={theme.gradients.aurora}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.hero}
      >
        <View style={styles.heroTop}>
          <View style={styles.heroBadge}>
            <Ionicons name="compass" size={13} color="#FFFFFF" />
            <AppText variant="caption" style={styles.heroBadgeText}>
              KEŞFET
            </AppText>
          </View>
          <AppText variant="caption" style={styles.heroHint}>
            {liveOffers.length + liveRequests.length} aktif paylaşım
          </AppText>
        </View>
        <AppText variant="h2" style={styles.heroTitle}>
          {greeting}
        </AppText>
        <AppText variant="caption" style={styles.heroSubtitle}>
          Aktif yolculuk paylaşımları ve yolcu talepleri seni bekliyor. Kalkış zamanı
          geçen paylaşımlar otomatik olarak kalkar.
        </AppText>
      </LinearGradient>

      <View style={styles.quickRow}>
        <RideQuickAction
          icon="add-circle-outline"
          title="Yolculuk paylaş"
          subtitle="Araçla ilan ver"
          tone="primary"
          onPress={() => router.navigate('/ride/create' as never)}
        />
        <RideQuickAction
          icon="hand-left-outline"
          title="Yolcu talebi"
          subtitle="Nereye gideceğini yaz"
          tone="accent"
          onPress={() => router.navigate('/ride/request' as never)}
        />
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <View style={styles.flex}>
            <AppText variant="title">Keşfet</AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={2}>
              Aktif yolculuk paylaşımları ve yolcu talepleri. Kalkışı geçenler otomatik
              kalkar.
            </AppText>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Keşfeti yenile"
            hitSlop={8}
            onPress={() => {
              haptics.selection();
              refreshFeed();
            }}
            style={({ pressed }) => [
              styles.refreshButton,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="refresh" size={16} color={theme.colors.primaryDeep} />
          </Pressable>
        </View>

        <View style={styles.filters}>
          {FEED_FILTERS.map((item) => {
            const active = feedFilter === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  haptics.selection();
                  setFeedFilter(item.key);
                }}
                style={[
                  styles.filterPill,
                  {
                    backgroundColor: active ? theme.colors.primary : theme.colors.surface,
                    borderColor: active ? theme.colors.primary : theme.colors.border,
                  },
                ]}
              >
                <Ionicons
                  name={item.icon}
                  size={13}
                  color={active ? theme.colors.onPrimary : theme.colors.textSecondary}
                />
                <AppText variant="caption" color={active ? 'onPrimary' : 'textSecondary'}>
                  {item.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        {feedLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : feedError ? (
          <RideEmptyState
            icon="cloud-offline-outline"
            title="Keşfet yüklenemedi"
            message="Bağlantını kontrol edip tekrar dene."
            action={
              <Button
                label="Tekrar dene"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={refreshFeed}
              />
            }
          />
        ) : feedEmpty ? (
          <RideEmptyState
            icon="compass-outline"
            title="Keşfet şimdilik sakin"
            message="Şu anda aktif yolculuk paylaşımı ya da yolcu talebi yok. İlk paylaşımı sen yapabilirsin."
            action={
              <Button
                label="Yolculuk paylaş"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={() => router.navigate('/ride/create' as never)}
              />
            }
          />
        ) : (
          <View style={styles.list}>
            {feed.map((entry) =>
              entry.kind === 'offer' ? (
                <RideOfferCard key={`offer-${entry.offer.id}`} offer={entry.offer} />
              ) : (
                <RideRequestCard key={`request-${entry.request.id}`} request={entry.request} />
              ),
            )}
          </View>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tüm yolculukları gör"
          onPress={() => goSearch(scope)}
          hitSlop={8}
          style={styles.seeAll}
        >
          <AppText variant="label" color="primaryDeep">
            Tüm yolculukları gör
          </AppText>
          <Ionicons name="arrow-forward" size={14} color={theme.colors.primaryDeep} />
        </Pressable>
      </View>

      <RideSection bare title="Yolculuk ara" subtitle="Tarih ve güzergâha göre filtrele">
        <View
          style={[
            styles.searchCard,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <View style={[styles.segment, { backgroundColor: theme.colors.surfaceMuted }]}>
            {(['intracity', 'intercity'] as RideScope[]).map((item) => {
              const active = scope === item;
              return (
                <Pressable
                  key={item}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setScope(item)}
                  style={[
                    styles.segmentItem,
                    {
                      backgroundColor: active ? theme.colors.surface : 'transparent',
                      borderColor: active ? theme.colors.border : 'transparent',
                    },
                  ]}
                >
                  <Ionicons
                    name={item === 'intracity' ? 'business-outline' : 'trail-sign-outline'}
                    size={14}
                    color={active ? theme.colors.primaryDeep : theme.colors.textTertiary}
                  />
                  <AppText
                    variant="label"
                    color={active ? 'primaryDeep' : 'textTertiary'}
                    numberOfLines={1}
                  >
                    {SCOPE_LABEL[item]}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.inputs}>
            <View style={styles.inputRow}>
              <View style={[styles.inputDot, { backgroundColor: theme.colors.success }]} />
              <TextInput
                value={origin}
                onChangeText={setOrigin}
                placeholder="Nereden?"
                placeholderTextColor={theme.colors.textTertiary}
                style={[styles.input, theme.typography.body, { color: theme.colors.text }]}
                returnKeyType="next"
                accessibilityLabel="Kalkış noktası"
              />
            </View>
            <View
              style={[styles.inputConnector, { backgroundColor: theme.colors.borderStrong }]}
            />
            <View style={styles.inputRow}>
              <View style={[styles.inputDot, { backgroundColor: theme.colors.primary }]} />
              <TextInput
                value={dest}
                onChangeText={setDest}
                placeholder="Nereye?"
                placeholderTextColor={theme.colors.textTertiary}
                style={[styles.input, theme.typography.body, { color: theme.colors.text }]}
                returnKeyType="search"
                onSubmitEditing={() => goSearch()}
                accessibilityLabel="Varış noktası"
              />
            </View>
          </View>

          <View style={styles.searchFoot}>
            <View style={styles.chips}>
              {(['today', 'tomorrow', 'any'] as When[]).map((item) => {
                const active = when === item;
                return (
                  <Pressable
                    key={item}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setWhen(item)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.colors.primarySoft : 'transparent',
                        borderColor: active ? theme.colors.primary : theme.colors.border,
                      },
                    ]}
                  >
                    <AppText variant="caption" color={active ? 'primaryDeep' : 'textSecondary'}>
                      {WHEN_LABEL[item]}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <Button
              label="Ara"
              size="sm"
              fullWidth={false}
              leftIcon={<Ionicons name="search" size={15} color="#FFFFFF" />}
              onPress={() => goSearch()}
              style={styles.searchButton}
            />
          </View>
        </View>
      </RideSection>

      {!identityApproved ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kimlik doğrulaması"
          onPress={() => router.navigate('/ride/verification' as never)}
          style={[
            styles.notice,
            {
              backgroundColor: theme.colors.warningSoft,
              borderColor: theme.colors.warning,
            },
          ]}
        >
          <Ionicons name="shield-half-outline" size={17} color={theme.colors.warning} />
          <View style={styles.flex}>
            <AppText variant="label">Kimlik doğrulaması</AppText>
            <AppText variant="caption" color="textSecondary" numberOfLines={1}>
              {profile.data
                ? `${VERIFICATION_STATUS_LABEL[profile.data.identity_status] ?? profile.data.identity_status} · Rezervasyon için gerekli`
                : 'Rezervasyon için gerekli'}
            </AppText>
          </View>
          <AppText variant="label" color="primaryDeep">
            Doğrula
          </AppText>
          <Ionicons name="chevron-forward" size={15} color={theme.colors.textTertiary} />
        </Pressable>
      ) : null}

      {upcoming ? (
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <AppText variant="title" style={styles.flex}>
              Yaklaşan yolculuğun
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tüm yolculuklarım"
              onPress={() => router.navigate('/ride/trips' as never)}
              hitSlop={8}
            >
              <AppText variant="caption" color="primaryDeep">
                Tümü
              </AppText>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${upcoming.origin_label} - ${upcoming.dest_label} yaklaşan yolculuğu`}
            onPress={() => router.navigate(`/ride/trips/${upcoming.id}` as never)}
            style={({ pressed }) => [
              styles.upcomingCard,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.86 : 1,
              },
            ]}
          >
            <View style={styles.upcomingTop}>
              <View style={styles.flex}>
                <RideRouteBlock
                  origin={upcoming.origin_label}
                  dest={upcoming.dest_label}
                  emphasis
                />
              </View>
              <StatusPill status={upcoming.status} />
            </View>
            <View style={[styles.upcomingMeta, { borderTopColor: theme.colors.divider }]}>
              <Ionicons name="calendar-outline" size={13} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textSecondary">
                {dayLabel(upcoming.depart_at)} · {formatTime(upcoming.depart_at)}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                ·
              </AppText>
              <AppText variant="caption" color="textSecondary">
                {upcoming.seats} koltuk
              </AppText>
              <View style={styles.flex} />
              <AppText variant="label" color="primaryDeep">
                {formatMoney(upcoming.total_cents, upcoming.currency)}
              </AppText>
            </View>
          </Pressable>
        </View>
      ) : null}

      <AppText variant="caption" color="textTertiary" align="center" style={styles.footnote}>
        Masraf paylaşımıdır; ticari taşımacılık değildir. Acil durumda 112’yi ara.
      </AppText>

      <ActionSheet
        visible={menuOpen}
        title="Yolculuk araçları"
        items={MENU_ITEMS}
        onSelect={handleMenu}
        onClose={() => setMenuOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 880, alignSelf: 'center', gap: 14 },
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hero: {
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 15,
    gap: 5,
    overflow: 'hidden',
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  heroBadgeText: { color: '#FFFFFF', letterSpacing: 1.1, fontSize: 10.5 },
  heroHint: { color: 'rgba(255,255,255,0.82)' },
  heroTitle: { color: '#FFFFFF' },
  heroSubtitle: { color: 'rgba(255,255,255,0.84)', lineHeight: 17 },
  filters: { flexDirection: 'row', gap: 7, flexWrap: 'wrap' },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 31,
  },
  refreshButton: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  seeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 6,
  },
  searchCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 11,
  },
  segment: { flexDirection: 'row', padding: 3, borderRadius: 12, gap: 3 },
  segmentItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  inputs: { gap: 0 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 3 },
  inputDot: { width: 8, height: 8, borderRadius: 4 },
  inputConnector: { width: 1, height: 10, marginLeft: 3.5, opacity: 0.7 },
  input: { flex: 1, paddingVertical: 4 },
  searchFoot: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchButton: { marginLeft: 'auto', minWidth: 96, paddingHorizontal: 18 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  section: { gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  upcomingCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 10,
  },
  upcomingTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  upcomingMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 9,
  },
  center: { paddingVertical: 22, alignItems: 'center' },
  list: { gap: 8 },
  footnote: { opacity: 0.85, marginTop: 2 },
});
