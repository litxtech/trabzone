import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';
import { useContribOverview, useMyCheckinHistory } from '@/features/explore/hooks/use-explore';
import { publicMediaUrl } from '@/features/media/media-service';
import { venueGradient } from '@/features/places/venue-gradient';
import type {
  CheckinHistoryItem,
  ContribBadge,
  ContribPointEntry,
  ContribQuest,
} from '@/features/explore/types';
import { useTheme } from '@/theme/ThemeProvider';
import { fontFamilies } from '@/theme/typography';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

type Tab = 'history' | 'quests' | 'badges';

const TABS: { key: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'history', label: 'Geçmiş', icon: 'time-outline' },
  { key: 'quests', label: 'Görevler', icon: 'flag-outline' },
  { key: 'badges', label: 'Rozetler', icon: 'medal-outline' },
];

const REASON_LABELS: Record<string, string> = {
  suggestion_approved: 'Mekân önerisi onaylandı',
  photo_approved: 'Fotoğraf katkısı onaylandı',
  info_completed: 'Bilgi katkısı tamamlandı',
  fix_approved: 'Düzeltme katkısı onaylandı',
  first_place_checkin: 'Yeni mekân keşfi',
  discovery_bonus: 'Keşif bonusu',
  quest_completed: 'Görev tamamlandı',
  badge_bonus: 'Rozet bonusu',
  manual: 'Puan',
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.max(0, Math.floor(diff / 60000));
  if (minutes < 1) return 'şimdi';
  if (minutes < 60) return `${minutes} dk`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} sa`;
  return `${Math.floor(hours / 24)} g`;
}

const REASON_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  suggestion_approved: 'add-circle-outline',
  photo_approved: 'image-outline',
  info_completed: 'create-outline',
  fix_approved: 'build-outline',
  first_place_checkin: 'sparkles-outline',
  discovery_bonus: 'compass-outline',
  quest_completed: 'flag-outline',
  badge_bonus: 'medal-outline',
  manual: 'star-outline',
};

export default function CheckinWorldScreen() {
  return (
    <FeatureGate feature="module.checkin" title="Check-in Dünyam">
      <CheckinWorldInner />
    </FeatureGate>
  );
}

function CheckinWorldInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('history');
  const overview = useContribOverview();
  const history = useMyCheckinHistory(tab === 'history');

  const stats = overview.data?.stats;
  const badges = overview.data?.badges ?? [];
  const quests = useMemo(
    () =>
      [...(overview.data?.quests ?? [])].sort(
        (a, b) => Number(a.done) - Number(b.done) || a.target - b.target,
      ),
    [overview.data?.quests],
  );
  const recentPoints = overview.data?.recent_points ?? [];
  const historyRows = useMemo(() => {
    const source = history.data?.items ?? [];
    const rows: (CheckinHistoryItem | null)[][] = [];
    for (let i = 0; i < source.length; i += 2) {
      rows.push([source[i] ?? null, source[i + 1] ?? null]);
    }
    return rows;
  }, [history.data?.items]);

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} padded={false}>
      <ScreenHeader
        title="Check-in Dünyam"
        subtitle="Keşiflerin · puanın · rozetlerin"
        onBack={router.canGoBack() ? () => router.back() : undefined}
      />

      <FlatList
        data={tab === 'history' ? historyRows : []}
        keyExtractor={(row, index) => row[0]?.post_id ?? `row-${index}`}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshing={history.isRefetching || overview.isRefetching}
        onRefresh={() => {
          void history.refetch();
          void overview.refetch();
        }}
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            {overview.isLoading ? (
              <View style={styles.skeletonWrap}>
                <Skeleton height={180} radius={22} />
                <Skeleton height={46} radius={999} />
              </View>
            ) : (
              <>
                {/* Puan hero kartı */}
                <LinearGradient
                  colors={[...theme.gradients.splash]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.hero}
                >
                  <View style={styles.heroTop}>
                    <View style={styles.heroTextWrap}>
                      <AppText variant="caption" color="rgba(255,255,255,0.72)">
                        Katkı puanın
                      </AppText>
                      <AppText variant="h1" color="#FFFFFF">
                        {overview.data?.points ?? 0}
                      </AppText>
                      <AppText variant="caption" color="rgba(255,255,255,0.6)">
                        keşif · görev · rozet puanı
                      </AppText>
                    </View>
                    <View style={styles.heroIcon}>
                      <Ionicons name="trophy-outline" size={26} color="#FFFFFF" />
                    </View>
                  </View>
                  <View style={styles.heroStats}>
                    <HeroStat
                      icon="navigate-outline"
                      value={stats?.distinct_checkin_places ?? 0}
                      label="Mekân"
                    />
                    <View style={styles.heroDivider} />
                    <HeroStat
                      icon="map-outline"
                      value={stats?.distinct_checkin_districts ?? 0}
                      label="İlçe"
                    />
                    <View style={styles.heroDivider} />
                    <HeroStat
                      icon="location-outline"
                      value={stats?.approved_suggestions ?? 0}
                      label="Eklenen"
                    />
                  </View>
                </LinearGradient>

                {/* Segmented sekmeler */}
                <View
                  accessibilityRole="tablist"
                  style={[styles.tabs, { backgroundColor: theme.colors.surfaceMuted }]}
                >
                  {TABS.map((entry) => {
                    const active = tab === entry.key;
                    return (
                      <Pressable
                        key={entry.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          haptics.selection();
                          setTab(entry.key);
                        }}
                        style={[
                          styles.tab,
                          active && {
                            backgroundColor: theme.colors.surface,
                            ...theme.shadows.card,
                          },
                        ]}
                      >
                        <Ionicons
                          name={entry.icon}
                          size={14}
                          color={active ? theme.colors.primaryDeep : theme.colors.textTertiary}
                        />
                        <AppText
                          variant="caption"
                          color={active ? 'primaryDeep' : 'textSecondary'}
                          style={active ? styles.tabLabelActive : undefined}
                        >
                          {entry.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>

                {tab === 'quests' ? (
                  <View style={styles.section}>
                    {quests.length === 0 ? (
                      <EmptyState
                        icon="flag-outline"
                        title="Aktif görev yok"
                        text="Yeni görevler açıldığında burada listelenir."
                      />
                    ) : (
                      quests.map((quest, index) => (
                        <QuestCard key={quest.id ?? `quest-${index}`} quest={quest} />
                      ))
                    )}
                  </View>
                ) : null}

                {tab === 'badges' ? (
                  <View style={styles.section}>
                    {badges.length === 0 ? (
                      <EmptyState
                        icon="medal-outline"
                        title="Henüz rozet yok"
                        text="Mekân ekle ve keşfetmeye başla; rozetlerin burada parlar."
                      />
                    ) : (
                      <View style={styles.badgeGrid}>
                        {badges.map((badge) => (
                          <BadgeCard key={badge.code} badge={badge} />
                        ))}
                      </View>
                    )}

                    {recentPoints.length > 0 ? (
                      <View
                        style={[
                          styles.ledgerCard,
                          { backgroundColor: theme.colors.surface },
                        ]}
                      >
                        <AppText variant="label" color="textSecondary" style={styles.ledgerTitle}>
                          Son puan hareketleri
                        </AppText>
                        {recentPoints.map((entry, index) => (
                          <PointRow key={`${entry.created_at}-${index}`} entry={entry} />
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {tab === 'history' ? (
                  <AppText variant="label" color="textSecondary" style={styles.subHead}>
                    Check-in geçmişin
                  </AppText>
                ) : null}
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          tab !== 'history' ? undefined : overview.isLoading || history.isLoading ? (
            <ActivityIndicator color={theme.colors.primary} style={styles.loader} />
          ) : (
            <EmptyState
              icon="compass-outline"
              title="Henüz check-in kaydın yok"
              text="'Ben Buradayım' ile ilk mekânını işaretle."
            />
          )
        }
        renderItem={({ item: row }) => (
          <View style={styles.historyGridRow}>
            {row.map((cell, cellIndex) =>
              cell ? (
                <HistoryTile
                  key={cell.post_id}
                  item={cell}
                  onPress={() => {
                    if (cell.place_id) {
                      router.push(`/places/${cell.place_id}` as never);
                    } else {
                      router.push(`/post/${cell.post_id}` as never);
                    }
                  }}
                />
              ) : (
                <View key={`empty-${cellIndex}`} style={styles.historyTileSlot} />
              ),
            )}
          </View>
        )}
      />
    </Screen>
  );
}

function HeroStat({
  icon,
  value,
  label,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  value: number;
  label: string;
}) {
  return (
    <View style={styles.heroStat}>
      <View style={styles.heroStatIcon}>
        <Ionicons name={icon} size={13} color="rgba(255,255,255,0.85)" />
      </View>
      <View>
        <AppText variant="bodyStrong" color="#FFFFFF">
          {value}
        </AppText>
        <AppText variant="caption" color="rgba(255,255,255,0.6)">
          {label}
        </AppText>
      </View>
    </View>
  );
}

function QuestCard({ quest }: { quest: ContribQuest }) {
  const { theme } = useTheme();
  const ratio = quest.target > 0 ? Math.min(1, quest.progress / quest.target) : 0;
  const percent = Math.round(ratio * 100);
  return (
    <View
      style={[
        styles.questCard,
        {
          backgroundColor: theme.colors.surface,
          borderColor: quest.done ? theme.colors.success : theme.colors.border,
        },
      ]}
    >
      <View
        style={[
          styles.questIcon,
          {
            backgroundColor: quest.done ? theme.colors.successSoft : theme.colors.primarySoft,
          },
        ]}
      >
        <Ionicons
          name={quest.done ? 'checkmark' : ((quest.icon as keyof typeof Ionicons.glyphMap) ?? 'flag-outline')}
          size={20}
          color={quest.done ? theme.colors.success : theme.colors.primaryDeep}
        />
      </View>
      <View style={styles.questBody}>
        <View style={styles.questHead}>
          <AppText variant="bodyStrong" style={styles.flex} numberOfLines={1}>
            {quest.title ?? 'Görev'}
          </AppText>
          <View
            style={[
              styles.pointsChip,
              {
                backgroundColor: quest.done ? theme.colors.successSoft : theme.colors.primarySoft,
              },
            ]}
          >
            <AppText variant="caption" color={quest.done ? 'success' : 'primaryDeep'}>
              +{quest.points}
            </AppText>
          </View>
        </View>
        {quest.description ? (
          <AppText variant="caption" color="textTertiary" numberOfLines={2}>
            {quest.description}
          </AppText>
        ) : null}
        <View style={styles.questProgressRow}>
          <View style={[styles.track, { backgroundColor: theme.colors.surfaceMuted }]}>
            <View
              style={[
                styles.fill,
                {
                  width: `${percent}%`,
                  backgroundColor: quest.done ? theme.colors.success : theme.colors.primary,
                },
              ]}
            />
          </View>
          <AppText variant="caption" color="textTertiary" style={styles.percentText}>
            {quest.done ? 'Tamamlandı' : `${quest.progress}/${quest.target}`}
          </AppText>
        </View>
      </View>
    </View>
  );
}

function BadgeCard({ badge }: { badge: ContribBadge }) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.badgeCard,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      <View style={[styles.badgeIcon, { backgroundColor: theme.colors.accentSoft }]}>
        <Ionicons
          name={(badge.icon as keyof typeof Ionicons.glyphMap) ?? 'medal-outline'}
          size={22}
          color={theme.colors.accent}
        />
      </View>
      <AppText variant="title" numberOfLines={1} style={styles.badgeTitle}>
        {badge.title}
      </AppText>
      {badge.description ? (
        <AppText variant="caption" color="textTertiary" numberOfLines={2} style={styles.badgeDesc}>
          {badge.description}
        </AppText>
      ) : null}
      <AppText variant="caption" color="textTertiary">
        {formatRelativeTr(badge.earned_at)}
      </AppText>
    </View>
  );
}

function PointRow({ entry }: { entry: ContribPointEntry }) {
  const { theme } = useTheme();
  const icon = REASON_ICONS[entry.reason] ?? 'star-outline';
  return (
    <View style={styles.pointRow}>
      <View style={[styles.pointIcon, { backgroundColor: theme.colors.successSoft }]}>
        <Ionicons name={icon} size={13} color={theme.colors.success} />
      </View>
      <AppText variant="caption" color="textSecondary" style={styles.flex} numberOfLines={2}>
        {REASON_LABELS[entry.reason] ?? entry.reason}
        {entry.note ? ` · ${entry.note}` : ''}
      </AppText>
      <AppText variant="bodyStrong" color="success">
        +{entry.points}
      </AppText>
    </View>
  );
}

/** Geçmiş sekmesindeki 2'şerli pencere: CheckinTile ile aynı canlı dil —
 * tam-bleed kapak/gradient, üstte BURADA + İlk keşif rozetleri, altta scrim. */
function HistoryTile({ item, onPress }: { item: CheckinHistoryItem; onPress: () => void }) {
  const { theme } = useTheme();
  const venue = item.place_name ?? item.place_label ?? 'Konum paylaşımı';
  const region = [item.district, item.city].filter(Boolean).join(', ');
  const meta = [region, item.category_name, timeAgo(item.created_at)]
    .filter(Boolean)
    .join(' · ');
  const gradient = venueGradient(venue);
  const coverUri = item.cover_path ? publicMediaUrl('place-media', item.cover_path) : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${venue} check-in'i`}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.historyTile,
        theme.shadows.sm,
        { opacity: pressed ? 0.9 : 1 },
      ]}
    >
      {coverUri ? (
        <AppImage source={{ uri: coverUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <LinearGradient
          colors={[gradient[0], gradient[1]]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        >
          <Ionicons
            name="location"
            size={64}
            color="rgba(255,255,255,0.16)"
            style={styles.tileWatermark}
          />
        </LinearGradient>
      )}

      <View style={styles.tileTopRow} pointerEvents="none">
        {item.is_active ? (
          <View style={styles.tileLiveBadge}>
            <Ionicons name="location" size={9} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF" style={styles.tileBadgeText}>
              BURADA
            </AppText>
          </View>
        ) : (
          <View />
        )}
        {item.first_at_place ? (
          <View style={styles.tileFirstChip}>
            <Ionicons name="sparkles" size={9} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF" style={styles.tileBadgeText}>
              İlk keşif
            </AppText>
          </View>
        ) : (
          <View />
        )}
      </View>

      <LinearGradient
        colors={['rgba(4,8,18,0)', 'rgba(4,8,18,0.55)', 'rgba(4,8,18,0.92)']}
        locations={[0.3, 0.65, 1]}
        style={styles.tileScrim}
        pointerEvents="none"
      />

      <View style={styles.tileBottom} pointerEvents="none">
        <AppText variant="label" color="#FFFFFF" numberOfLines={2}>
          {venue}
        </AppText>
        {meta ? (
          <View style={styles.tileMetaRow}>
            <Ionicons name="location-outline" size={10} color="rgba(255,255,255,0.85)" />
            <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1} style={styles.flex}>
              {meta}
            </AppText>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function EmptyState({
  icon,
  title,
  text,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  text: string;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons name={icon} size={26} color={theme.colors.primaryDeep} />
      </View>
      <AppText variant="h3" align="center">
        {title}
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 20, paddingBottom: 40, gap: 10, flexGrow: 1 },
  headerBlock: { gap: 14 },
  skeletonWrap: { gap: 12 },
  hero: {
    borderRadius: 22,
    padding: 20,
    gap: 18,
  },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  heroTextWrap: { gap: 2 },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroStats: { flexDirection: 'row', alignItems: 'center' },
  heroStat: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroStatIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroDivider: { width: StyleSheet.hairlineWidth, height: 30, backgroundColor: 'rgba(255,255,255,0.22)' },
  tabs: {
    flexDirection: 'row',
    borderRadius: 999,
    padding: 4,
    gap: 4,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingVertical: 9,
  },
  tabLabelActive: { fontFamily: fontFamilies.bold },
  section: { gap: 10 },
  subHead: { marginTop: 2 },
  questCard: {
    flexDirection: 'row',
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 14,
  },
  questIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  questBody: { flex: 1, gap: 4 },
  questHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  questProgressRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  pointsChip: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  track: { flex: 1, height: 6, borderRadius: 999, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 999 },
  percentText: { minWidth: 44, textAlign: 'right' },
  badgeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  badgeCard: {
    flexBasis: '48%',
    flexGrow: 1,
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 14,
  },
  badgeIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeTitle: { fontFamily: fontFamilies.bold },
  badgeDesc: { minHeight: 32 },
  ledgerCard: {
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 6,
    gap: 2,
  },
  ledgerTitle: { paddingTop: 10, paddingBottom: 4 },
  pointRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
  },
  pointIcon: {
    width: 26,
    height: 26,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyGridRow: { flexDirection: 'row', gap: 10 },
  historyTileSlot: { flex: 1 },
  historyTile: {
    flex: 1,
    aspectRatio: 0.8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
    backgroundColor: 'rgba(11,16,32,0.4)',
  },
  tileWatermark: { position: 'absolute', right: -12, top: '32%' },
  tileTopRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  tileBadgeText: { fontWeight: '700', letterSpacing: 0.5, fontSize: 9 },
  tileLiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 6,
    backgroundColor: '#22A06B',
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  tileFirstChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(65,105,245,0.85)',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  tileScrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '62%' },
  tileBottom: { position: 'absolute', left: 9, right: 9, bottom: 9, gap: 2 },
  tileMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  flex: { flex: 1 },
  loader: { marginTop: 30 },
  empty: { alignItems: 'center', gap: 8, paddingTop: 44, paddingHorizontal: 30 },
  emptyIcon: {
    width: 58,
    height: 58,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
});
