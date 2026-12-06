import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Card, QuickRefreshControl, Skeleton } from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { HelpEmptyState } from '@/features/help/components/HelpBits';
import { HELP_CATEGORY_MAP } from '@/features/help/constants';
import { useHelpNotices } from '@/features/help/hooks/use-help';
import { useTheme } from '@/theme/ThemeProvider';

function formatDate(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** Topluluğa açık anonim çözüm duyuruları ("teşekkür" listesi). */
export default function HelpThanksScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const notices = useHelpNotices();

  return (
    <Screen edges={['top', 'left', 'right']} keyboardAware={false}>
      <ScreenHeader title="Topluluk Başarıları" onBack={() => router.back()} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        refreshControl={
          <QuickRefreshControl refreshing={notices.isRefetching} onRefresh={() => void notices.refetch()} />
        }
      >
        <Card padding={16} style={[styles.hero, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="heart" size={26} color={theme.colors.primary} />
          <AppText variant="h3" align="center">
            Birlikte daha güçlüyüz
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            Çözüme ulaşan her çağrı, Trabzone dayanışmasının bir parçası.
            Teşekkür duyuruları gizliliği koruyarak anonim paylaşılır.
          </AppText>
        </Card>

        {notices.isLoading ? (
          <View style={styles.gap}>
            <Skeleton height={90} radius={18} />
            <Skeleton height={90} radius={18} />
          </View>
        ) : !notices.data || notices.data.length === 0 ? (
          <HelpEmptyState
            icon="heart-outline"
            title="Henüz duyuru yok"
            message="İlk çözülen yardım çağrısı burada anonim olarak paylaşılacak."
          />
        ) : (
          notices.data.map((notice) => (
            <Card key={notice.id} padding={14} style={styles.notice}>
              <View style={styles.noticeHead}>
                <View style={[styles.noticeIcon, { backgroundColor: theme.colors.accentSoft }]}>
                  <Ionicons
                    name={HELP_CATEGORY_MAP[notice.category]?.icon ?? 'heart'}
                    size={18}
                    color={theme.colors.accent}
                  />
                </View>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">Bir dostumuzun sorunu çözüldü</AppText>
                  <AppText variant="caption" color="textTertiary">
                    {HELP_CATEGORY_MAP[notice.category]?.label ?? 'Yardım'}
                    {notice.district ? ` · ${notice.district}` : ''}
                    {notice.city ? `, ${notice.city}` : ''}
                  </AppText>
                </View>
              </View>
              <AppText variant="caption" color="textTertiary">
                {formatDate(notice.resolved_at ?? notice.sent_at)} · Dayanışma gösteren Trabzon halkına teşekkür ederiz.
              </AppText>
            </Card>
          ))
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 14, gap: 12, paddingBottom: 40 },
  hero: { alignItems: 'center', gap: 8 },
  gap: { gap: 12 },
  notice: { gap: 8 },
  noticeHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  noticeIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
