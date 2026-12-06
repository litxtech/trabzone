import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, SectionList, StyleSheet, View } from 'react-native';

import {
  AppText,
  IconButton,
  Screen,
  ScreenHeader,
  Skeleton,
  QuickRefreshControl,
} from '@/components/ui';
import { shareWalletStatement } from '@/features/documents';
import { formatMoney } from '@/features/explore/utils/format';
import { useWalletStatement } from '@/features/wallet/hooks/use-wallet';
import {
  summarizeWallet,
  summarizeWalletByKind,
  WALLET_KIND_ICON,
  WALLET_KIND_LABEL,
  type WalletEntry,
} from '@/features/wallet/services/wallet-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTimeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

type DirectionFilter = 'all' | 'in' | 'out';

const DIRECTION_FILTERS: { key: DirectionFilter; label: string }[] = [
  { key: 'all', label: 'Tümü' },
  { key: 'in', label: 'Kazançlar' },
  { key: 'out', label: 'Harcamalar' },
];

const VERTICALS: { key: string; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'market', label: 'Pazar', icon: 'pricetag-outline' },
  { key: 'realestate', label: 'Emlak', icon: 'home-outline' },
  { key: 'ride', label: 'Yolculuk', icon: 'car-outline' },
];

type Section = { title: string; data: WalletEntry[] };

function monthKey(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Diğer';
  return new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' }).format(date);
}

/**
 * Birleşik cüzdan: pazar satışları, emlak "satıldı" işaretlemeleri ve
 * yolculuk kazanç/harcamaları tek hesap dökümünde. Veriler sunucudaki
 * `account_statement` RPC'sinden gelir.
 */
export default function WalletScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const statement = useWalletStatement();
  const [filter, setFilter] = useState<DirectionFilter>('all');
  const [pdfBusy, setPdfBusy] = useState(false);

  const entries = useMemo(() => statement.data ?? [], [statement.data]);
  const totals = useMemo(() => summarizeWallet(entries), [entries]);
  const byKind = useMemo(() => summarizeWalletByKind(entries), [entries]);

  const visible = useMemo(
    () => (filter === 'all' ? entries : entries.filter((entry) => entry.direction === filter)),
    [entries, filter],
  );

  const sections = useMemo<Section[]>(() => {
    const grouped = new Map<string, WalletEntry[]>();
    for (const entry of visible) {
      const key = monthKey(entry.occurred_at);
      const list = grouped.get(key) ?? [];
      list.push(entry);
      grouped.set(key, list);
    }
    return [...grouped.entries()].map(([title, data]) => ({ title, data }));
  }, [visible]);

  const net = totals.incomeCents - totals.expenseCents;

  const exportPdf = async () => {
    if (pdfBusy || entries.length === 0) {
      return;
    }
    haptics.tap();
    setPdfBusy(true);
    try {
      const result = await shareWalletStatement({ entries, ownerLabel: 'Cüzdanım' });
      if (!result.ok) {
        Alert.alert('PDF', result.error.message);
      }
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <Screen edges={['top', 'left', 'right']} padded={false}>
      <ScreenHeader
        title="Cüzdanım"
        subtitle="Kazançların ve hesap hareketlerin"
        onBack={() => router.back()}
        right={
          <IconButton
            name="document-text-outline"
            variant="soft"
            accessibilityLabel="PDF olarak paylaş"
            disabled={pdfBusy || entries.length === 0}
            onPress={exportPdf}
          />
        }
      />

      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <QuickRefreshControl
            refreshing={statement.isRefetching}
            onRefresh={() => void statement.refetch()}
          />
        }
        ListHeaderComponent={
          <View>
            <LinearGradient
              colors={[...theme.gradients.splash]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.walletCard}
            >
              <View style={styles.walletTop}>
                <View>
                  <AppText variant="caption" color="rgba(255,255,255,0.75)">
                    Trabzone Cüzdan
                  </AppText>
                  <AppText variant="h1" color="#FFFFFF" style={styles.balance}>
                    {formatMoney(net)}
                  </AppText>
                  <AppText variant="caption" color="rgba(255,255,255,0.7)">
                    Net bakiye
                  </AppText>
                </View>
                <View style={styles.walletIconWrap}>
                  <Ionicons name="wallet-outline" size={30} color="#FFFFFF" />
                </View>
              </View>
              <View style={styles.walletBottom}>
                <View>
                  <AppText variant="caption" color="rgba(255,255,255,0.7)">
                    Bu ay gelen
                  </AppText>
                  <AppText variant="bodyStrong" color="#4ADE80">
                    +{formatMoney(totals.monthIncomeCents)}
                  </AppText>
                </View>
                <View>
                  <AppText variant="caption" color="rgba(255,255,255,0.7)">
                    Bu ay giden
                  </AppText>
                  <AppText variant="bodyStrong" color="#FCA5A5">
                    −{formatMoney(totals.monthExpenseCents)}
                  </AppText>
                </View>
                <View>
                  <AppText variant="caption" color="rgba(255,255,255,0.7)">
                    Toplam kazanç
                  </AppText>
                  <AppText variant="bodyStrong" color="#FFFFFF">
                    {formatMoney(totals.incomeCents)}
                  </AppText>
                </View>
              </View>
            </LinearGradient>

            <View style={styles.verticals}>
              {VERTICALS.map((item) => (
                <View
                  key={item.key}
                  style={[styles.vertical, { backgroundColor: theme.colors.surface }]}
                >
                  <Ionicons name={item.icon} size={16} color={theme.colors.primaryDeep} />
                  <AppText variant="caption" color="textTertiary">
                    {item.label}
                  </AppText>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {formatMoney(byKind.get(item.key) ?? 0)}
                  </AppText>
                </View>
              ))}
            </View>

            <View style={styles.filters}>
              {DIRECTION_FILTERS.map((item) => {
                const active = filter === item.key;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      haptics.selection();
                      setFilter(item.key);
                    }}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active
                          ? theme.colors.primaryDeep
                          : theme.colors.surface,
                        borderColor: active
                          ? theme.colors.primaryDeep
                          : theme.colors.border,
                      },
                    ]}
                  >
                    <AppText variant="caption" color={active ? 'onPrimary' : 'textSecondary'}>
                      {item.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>

            <AppText variant="bodyStrong" style={styles.movementsTitle}>
              Hesap hareketleri
            </AppText>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <AppText variant="caption" color="textTertiary" style={styles.sectionHeader}>
            {section.title}
          </AppText>
        )}
        renderItem={({ item }) => (
          <EntryRow entry={item} />
        )}
        ItemSeparatorComponent={() => (
          <View style={[styles.separator, { backgroundColor: theme.colors.border }]} />
        )}
        ListEmptyComponent={
          statement.isLoading ? (
            <View style={styles.skeletonWrap}>
              <Skeleton height={64} radius={14} />
              <Skeleton height={64} radius={14} />
              <Skeleton height={64} radius={14} />
            </View>
          ) : (
            <View style={styles.empty}>
              <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="wallet-outline" size={26} color={theme.colors.primaryDeep} />
              </View>
              <AppText variant="h3" align="center">
                Henüz hareket yok
              </AppText>
              <AppText variant="body" color="textSecondary" align="center">
                Pazar satışların, emlak ilanların ve yolculuk kazançların tamamlanınca
                burada listelenir.
              </AppText>
            </View>
          )
        }
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      />
    </Screen>
  );
}

function EntryRow({ entry }: { entry: WalletEntry }) {
  const { theme } = useTheme();
  const income = entry.direction === 'in';
  return (
    <View style={styles.entry}>
      <View style={[styles.entryIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons
          name={(WALLET_KIND_ICON[entry.kind] ?? 'cash-outline') as keyof typeof Ionicons.glyphMap}
          size={18}
          color={theme.colors.primaryDeep}
        />
      </View>
      <View style={styles.entryBody}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {entry.title}
        </AppText>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {WALLET_KIND_LABEL[entry.kind] ?? entry.subtitle} ·{' '}
          {formatDateTimeTr(entry.occurred_at)}
        </AppText>
      </View>
      <AppText
        variant="bodyStrong"
        color={income ? 'success' : 'danger'}
        numberOfLines={1}
      >
        {income ? '+' : '−'}
        {formatMoney(entry.amount_cents, entry.currency)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingBottom: 40 },
  walletCard: {
    borderRadius: 22,
    padding: 20,
    gap: 18,
    marginTop: 4,
  },
  walletTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  walletIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  balance: { marginTop: 6 },
  walletBottom: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  verticals: { flexDirection: 'row', gap: 10, marginTop: 14 },
  vertical: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 10,
    gap: 4,
    alignItems: 'flex-start',
  },
  filters: { flexDirection: 'row', gap: 8, marginTop: 16 },
  filterChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  movementsTitle: { marginTop: 18 },
  sectionHeader: { marginTop: 14, marginBottom: 4, textTransform: 'capitalize' },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  entryIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryBody: { flex: 1, gap: 2 },
  separator: { height: StyleSheet.hairlineWidth },
  skeletonWrap: { gap: 10, marginTop: 12 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 40 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
