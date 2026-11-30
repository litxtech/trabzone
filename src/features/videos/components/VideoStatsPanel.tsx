import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { SafetySheet } from '@/features/safety/components/SafetySheet';
import { useTheme } from '@/theme/ThemeProvider';

import { useVideoStats } from '../hooks/use-videos';

function formatDuration(seconds: number): string {
  if (seconds >= 3600) {
    return `${(seconds / 3600).toFixed(1)} sa`;
  }
  if (seconds >= 60) {
    return `${Math.round(seconds / 60)} dk`;
  }
  return `${Math.round(seconds)} sn`;
}

const SOURCE_LABELS: Record<string, string> = {
  home: 'Ana sayfa',
  discover: 'Keşfet',
  search: 'Arama',
  profile: 'Profil',
  direct: 'Doğrudan bağlantı',
};

/**
 * Video sahibi istatistikleri: görüntülenme, tekil izleyici, ortalama
 * izlenme, tamamlanma, erken terk, 10 dilimlik elde tutma eğrisi,
 * günlük/haftalık/aylık görüntülenme ve trafik kaynakları.
 */
export function VideoStatsPanel({
  videoId,
  visible,
  onClose,
}: {
  videoId: string | null;
  visible: boolean;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const stats = useVideoStats(videoId, visible);
  const data = stats.data;

  const sourceEntries = useMemo(
    () =>
      Object.entries(data?.sources ?? {}).sort((a, b) => b[1] - a[1]),
    [data],
  );

  const statBox = (label: string, value: string) => (
    <View
      key={label}
      style={[styles.statBox, { backgroundColor: theme.colors.surfaceMuted, borderRadius: theme.radius.md }]}
    >
      <AppText variant="title">{value}</AppText>
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
    </View>
  );

  return (
    <SafetySheet visible={visible} onClose={onClose} title="Video istatistikleri">
      {!data ? (
        <AppText variant="body" color="textSecondary" align="center" style={styles.loading}>
          {stats.isLoading ? 'Yükleniyor…' : 'İstatistik alınamadı.'}
        </AppText>
      ) : (
        <View style={styles.body}>
          <View style={styles.grid}>
            {statBox('Görüntülenme', `${data.view_count}`)}
            {statBox('Tekil izleyici', `${data.unique_viewers}`)}
            {statBox('Ort. izlenme', formatDuration(data.avg_watch_seconds))}
            {statBox('Ort. izlenme %', `%${data.avg_watch_pct}`)}
            {statBox('Tamamlanma', `%${data.completion_pct}`)}
            {statBox('İlk 30sn terk', `%${data.drop_30s_pct}`)}
            {statBox('Beğeni', `${data.like_count}`)}
            {statBox('Yorum', `${data.comment_count}`)}
            {statBox('Kaydetme', `${data.save_count}`)}
            {statBox('Paylaşım', `${data.share_count}`)}
          </View>

          {data.retention?.length ? (
            <View style={styles.block}>
              <AppText variant="bodyStrong">İzleyici tutma eğrisi</AppText>
              <View style={styles.retentionRow}>
                {data.retention.map((pct, index) => (
                  <View key={index} style={styles.retentionCol}>
                    <View
                      style={[
                        styles.retentionBar,
                        {
                          height: Math.max(4, (pct / 100) * 90),
                          backgroundColor: theme.colors.primary,
                        },
                      ]}
                    />
                    <AppText variant="caption" color="textTertiary">
                      %{index * 10 + 10}
                    </AppText>
                  </View>
                ))}
              </View>
              <AppText variant="caption" color="textTertiary">
                Her dilime ulaşan izleyici oranı
              </AppText>
            </View>
          ) : null}

          <View style={styles.block}>
            <AppText variant="bodyStrong">Dönem görüntülenmeleri</AppText>
            <AppText variant="body" color="textSecondary">
              Bugün {data.views_today} · Bu hafta {data.views_week} · Bu ay {data.views_month}
            </AppText>
          </View>

          {sourceEntries.length ? (
            <View style={styles.block}>
              <AppText variant="bodyStrong">Trafik kaynakları</AppText>
              {sourceEntries.map(([source, count]) => (
                <View key={source} style={styles.sourceRow}>
                  <AppText variant="body" color="textSecondary" style={styles.sourceName}>
                    {SOURCE_LABELS[source] ?? source}
                  </AppText>
                  <AppText variant="body">{count}</AppText>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      )}
    </SafetySheet>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: 30 },
  body: { gap: 18, paddingBottom: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statBox: { width: '31%', padding: 10, gap: 2, alignItems: 'center' },
  block: { gap: 8 },
  retentionRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    height: 110,
    paddingTop: 8,
  },
  retentionCol: { flex: 1, alignItems: 'center', gap: 4 },
  retentionBar: { width: '100%', borderRadius: 4 },
  sourceRow: { flexDirection: 'row', justifyContent: 'space-between' },
  sourceName: { flex: 1 },
});
