import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@/utils/router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Card, IconButton, Screen } from '@/components/ui';
import {
  exportActivityPdf,
  fetchMyActivity,
  fetchUsageSummary,
} from '@/features/account-activity/services/account-activity-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';

const PAGE_SIZE = 40;

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) {
    return `${hours} sa ${minutes} dk`;
  }
  if (minutes > 0) {
    return `${minutes} dk`;
  }
  return `${total} sn`;
}

/**
 * İşlem geçmişi — kullanıcının kendi hesap verisi: uygulama kullanım
 * süresi (tüm cihazlarda kümülatif), işlem geçmişi listesi ve PDF
 * dışa aktarım. Kayıtlar sunucuda Türkçe metin olarak üretilir.
 */
export default function ActivityHistoryScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const [offset, setOffset] = useState(0);
  const [pdfBusy, setPdfBusy] = useState(false);

  const usage = useQuery({ queryKey: ['account-activity', 'usage'], queryFn: fetchUsageSummary });
  const activity = useQuery({
    queryKey: ['account-activity', 'items', offset],
    queryFn: () => fetchMyActivity({ limit: PAGE_SIZE, offset }),
  });

  const page = activity.data?.ok ? activity.data.data : null;
  const items = page?.items ?? [];
  const total = page?.total ?? 0;
  const hasMore = offset + items.length < total;

  const exportPdf = async () => {
    if (pdfBusy) {
      return;
    }
    setPdfBusy(true);
    try {
      const result = await exportActivityPdf();
      if (!result.ok) {
        Alert.alert('PDF oluşturulamadı', result.error.message);
      }
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <View style={styles.header}>
        <IconButton
          name="chevron-back"
          accessibilityLabel="Geri"
          variant="surface"
          size={20}
          onPress={() => router.back()}
        />
        <AppText variant="h3">İşlem geçmişim</AppText>
        <View style={styles.headerSpacer} />
      </View>

      <Card style={styles.usageCard}>
        <AppText variant="overline" color="textTertiary">
          UYGULAMA KULLANIMI
        </AppText>
        <View style={styles.usageRow}>
          <UsageStat label="Bugün" seconds={usage.data?.ok ? usage.data.data.today : 0} />
          <UsageStat label="Son 7 gün" seconds={usage.data?.ok ? usage.data.data.week : 0} />
          <UsageStat label="Toplam" seconds={usage.data?.ok ? usage.data.data.total : 0} />
        </View>
        <AppText variant="caption" color="textTertiary" style={styles.usageNote}>
          Tüm cihazlardaki aktif kullanımın; uygulama öndeyken sayılır, 3 dakika
          hareketsiz kalınca durur.
        </AppText>
      </Card>

      <View style={styles.exportWrap}>
        <Button
          label={pdfBusy ? 'PDF hazırlanıyor…' : 'Hesap verilerimi PDF olarak indir'}
          onPress={() => void exportPdf()}
          loading={pdfBusy}
        />
        <AppText variant="caption" color="textTertiary" style={styles.exportNote}>
          Beğendiğin kişiler, ziyaret ettiğin profiller ve tüm işlemlerin temiz
          Türkçe metinle PDF olarak dökülür.
        </AppText>
      </View>

      <View style={styles.section}>
        <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
          SON İŞLEMLER
        </AppText>
        <Card padding={0}>
          {items.length === 0 && !activity.isLoading ? (
            <AppText variant="body" color="textTertiary" style={styles.empty}>
              Henüz kayıtlı işlem yok.
            </AppText>
          ) : null}
          {items.map((item, index) => (
            <View key={item.event_id}>
              {index > 0 ? (
                <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
              ) : null}
              <View style={styles.row}>
                <View style={styles.rowText}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {item.title}
                  </AppText>
                  {item.body ? (
                    <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                      {item.body}
                    </AppText>
                  ) : null}
                </View>
                <AppText variant="caption" color="textTertiary" style={styles.rowDate}>
                  {formatRelativeTr(item.occurred_at)}
                </AppText>
              </View>
            </View>
          ))}
        </Card>
        {hasMore ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Daha fazla işlem göster"
            onPress={() => setOffset(offset + PAGE_SIZE)}
            style={({ pressed }) => [styles.more, { opacity: pressed ? 0.7 : 1 }]}
          >
            <AppText variant="bodyStrong" color="primary">
              Daha fazla göster
            </AppText>
            <Ionicons name="chevron-down" size={16} color={theme.colors.primary} />
          </Pressable>
        ) : null}
        {page?.retention_started_at ? (
          <AppText variant="caption" color="textTertiary" style={styles.retention}>
            Kayıtlar {new Date(page.retention_started_at).toLocaleDateString('tr-TR')} tarihinden
            itibaren tutuluyor.
          </AppText>
        ) : null}
      </View>
    </Screen>
  );
}

function UsageStat({ label, seconds }: { label: string; seconds: number }) {
  const { theme } = useTheme();
  return (
    <View style={[styles.usageStat, { backgroundColor: theme.colors.surfaceMuted }]}>
      <AppText variant="title" numberOfLines={1}>
        {formatDuration(seconds)}
      </AppText>
      <AppText variant="caption" color="textTertiary" numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    paddingBottom: 16,
  },
  headerSpacer: { width: 44 },
  usageCard: { gap: 10 },
  usageRow: { flexDirection: 'row', gap: 10 },
  usageStat: {
    flex: 1,
    alignItems: 'center',
    borderRadius: 12,
    gap: 2,
    paddingVertical: 12,
  },
  usageNote: { lineHeight: 16 },
  exportWrap: { gap: 6, marginTop: 16 },
  exportNote: { lineHeight: 16, paddingHorizontal: 4 },
  section: { marginTop: 20, gap: 8 },
  sectionTitle: { paddingHorizontal: 4 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 12 },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  rowText: { flex: 1, gap: 2, minWidth: 0 },
  rowDate: { maxWidth: 90, textAlign: 'right' },
  empty: { padding: 16, textAlign: 'center' },
  more: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    paddingVertical: 10,
  },
  retention: { lineHeight: 16, paddingHorizontal: 4 },
});
