import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useCallback, useMemo, type ComponentProps } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, Card, QuickRefreshControl, Skeleton } from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { HelpEmptyState, HelpSection, HelpStat } from '@/features/help/components/HelpBits';
import { HelpRequestCard } from '@/features/help/components/HelpRequestCard';
import { useHelpDiscover, useHelpStats, useMyHelpRequests } from '@/features/help/hooks/use-help';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import type { HelpRequest } from '@/features/help/types';

const EMERGENCY_TEL = Platform.OS === 'ios' ? 'telprompt:112' : 'tel:112';

function callEmergency() {
  haptics.warning();
  void Linking.openURL(EMERGENCY_TEL).catch(() => undefined);
}

export default function HelpHubScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const stats = useHelpStats();
  const myActive = useMyHelpRequests('active');
  const discover = useHelpDiscover({});

  const nearby = useMemo(
    () => (discover.data?.pages ?? []).flatMap((page) => page.items).slice(0, 4),
    [discover.data],
  );
  const activeRequests = myActive.data ?? [];

  const go = useCallback(
    (href: string) => {
      haptics.tap();
      router.push(href as never);
    },
    [router],
  );

  const refresh = useCallback(async () => {
    await Promise.all([stats.refetch(), myActive.refetch(), discover.refetch()]);
  }, [stats, myActive, discover]);

  return (
    <Screen edges={['left', 'right', 'top']} keyboardAware={false}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 28 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <QuickRefreshControl refreshing={discover.isRefetching} onRefresh={refresh} />
        }
      >
        {/* Hero */}
        <View
          style={[
            styles.hero,
            theme.shadows.card,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <LinearGradient
            colors={[theme.colors.primarySoft, theme.colors.primarySoft + '55', 'transparent']}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <Ionicons
            name="heart"
            size={130}
            color={theme.colors.primaryDeep}
            style={styles.heroWatermark}
          />
          <View style={styles.heroRow}>
            <LinearGradient
              colors={[theme.colors.primaryDeep, theme.colors.primary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.heroIcon}
            >
              <Ionicons name="heart" size={22} color={theme.colors.onPrimary} />
            </LinearGradient>
            <View style={styles.flex}>
              <AppText variant="h2">Dost Zorda</AppText>
              <AppText variant="caption" color="textSecondary">
                Yalnız değilsin. Trabzone yanında.
              </AppText>
            </View>
          </View>
          <AppText variant="body" color="textSecondary">
            Zor durumda kaldığında topluluktan güvenle destek iste; sen de bir komşuna yardım et.
          </AppText>
          <View style={styles.heroActions}>
            <Button
              label="Yardım İste"
              variant="primary"
              leftIcon={
                <Ionicons name="megaphone-outline" size={16} color={theme.colors.onPrimary} />
              }
              onPress={() => go('/help/create')}
              style={styles.flex}
            />
            <Button
              label="Yardım Et"
              variant="outline"
              leftIcon={<Ionicons name="hand-left-outline" size={16} color={theme.colors.text} />}
              onPress={() => go('/help/discover')}
              style={styles.flex}
            />
          </View>
        </View>

        {/* Nasıl çalışır */}
        <Card padding={14}>
          <View style={styles.stepsRow}>
            <StepBadge icon="megaphone-outline" index={1} label="Çağrı aç" />
            <Ionicons name="chevron-forward" size={13} color={theme.colors.textTertiary} />
            <StepBadge icon="hand-left-outline" index={2} label="Teklif seç" />
            <Ionicons name="chevron-forward" size={13} color={theme.colors.textTertiary} />
            <StepBadge icon="checkmark-done-outline" index={3} label="Onayla" />
          </View>
        </Card>

        {/* Aktif çağrılarım */}
        {activeRequests.length > 0 ? (
          <HelpSection
            title="Aktif Yardım Taleplerim"
            subtitle={`${activeRequests.length} açık çağrı`}
            action={
              <Pressable onPress={() => go('/help/mine')} accessibilityRole="button">
                <AppText variant="caption" color="primary">
                  Tümü
                </AppText>
              </Pressable>
            }
            bare
          >
            {activeRequests.slice(0, 2).map((request: HelpRequest) => (
              <HelpRequestCard
                key={request.id}
                request={request}
                onPress={() => go(`/help/request/${request.id}`)}
              />
            ))}
          </HelpSection>
        ) : null}

        {/* Yakınımdaki çağrılar */}
        <HelpSection
          title="Yakınımdaki Yardım Çağrıları"
          subtitle="Topluluktan güncel destek istekleri"
          action={
            <Pressable onPress={() => go('/help/discover')} accessibilityRole="button">
              <AppText variant="caption" color="primary">
                Tümü
              </AppText>
            </Pressable>
          }
          bare
        >
          {discover.isLoading ? (
            <Skeleton height={120} radius={18} />
          ) : nearby.length === 0 ? (
            <HelpEmptyState
              icon="heart-dislike-outline"
              title="Şu an açık çağrı yok"
              message="Çevrende yardım bekleyen kimse yok. İlk çağrı açıldığında burada görünecek."
            />
          ) : (
            nearby.map((request: HelpRequest) => (
              <HelpRequestCard
                key={request.id}
                request={request}
                onPress={() => go(`/help/request/${request.id}`)}
                onHelp={() => go(`/help/request/${request.id}?offer=1`)}
              />
            ))
          )}
        </HelpSection>

        {/* Topluluk dayanışması */}
        <HelpSection title="Topluluk Dayanışması" bare>
          <Card padding={14}>
            <View style={styles.statsRow}>
              <HelpStat
                icon="megaphone-outline"
                value={stats.data?.total ?? '—'}
                label="Toplam çağrı"
              />
              <HelpStat
                icon="checkmark-circle-outline"
                value={stats.data?.resolved ?? '—'}
                label="Çözülen"
                tone="success"
              />
              <HelpStat
                icon="pulse-outline"
                value={stats.data?.active ?? '—'}
                label="Aktif"
                tone="accent"
              />
              <HelpStat
                icon="hand-left-outline"
                value={stats.data?.helpers ?? '—'}
                label="Yardım eden"
              />
            </View>
            {stats.data && stats.data.top_districts.length > 0 ? (
              <AppText variant="caption" color="textTertiary" style={styles.topDistricts}>
                En çok dayanışma:{' '}
                {stats.data.top_districts.map((d) => `${d.district} (${d.resolved})`).join(' · ')}
              </AppText>
            ) : null}
          </Card>
        </HelpSection>

        {/* Kısayollar */}
        <View style={styles.shortcutRow}>
          <ShortcutTile
            icon="albums-outline"
            label="Kayıtlarım"
            hint="Talep ve teklifler"
            onPress={() => go('/help/mine')}
          />
          <ShortcutTile
            icon="heart-circle-outline"
            label="Başarılar"
            hint="Çözülen çağrılar"
            tone="accent"
            onPress={() => go('/help/thanks')}
          />
          <ShortcutTile
            icon="shield-checkmark-outline"
            label="Güvenlik"
            hint="Gizlilik ve destek"
            tone="success"
            onPress={() => go('/help/safety')}
          />
        </View>

        {/* 112 Acil */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="112 Acil'i ara"
          onPress={callEmergency}
          style={({ pressed }) => [
            styles.emergency,
            {
              backgroundColor: theme.colors.dangerSoft,
              borderColor: theme.colors.danger,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Ionicons name="call" size={20} color={theme.colors.danger} />
          <View style={styles.flex}>
            <AppText variant="bodyStrong" color="danger">
              Hayati tehlike mi var? 112&apos;yi ara
            </AppText>
            <AppText variant="caption" color="textSecondary">
              Dost Zorda resmi acil yardım hattı değildir; acil durumda doğrudan 112.
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.colors.danger} />
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

function StepBadge({
  icon,
  index,
  label,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  index: number;
  label: string;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.step}>
      <View>
        <View style={[styles.stepIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name={icon} size={18} color={theme.colors.primaryDeep} />
        </View>
        <View style={[styles.stepIndex, { backgroundColor: theme.colors.primaryDeep }]}>
          <AppText variant="caption" style={{ color: theme.colors.onPrimary }}>
            {index}
          </AppText>
        </View>
      </View>
      <AppText variant="caption" align="center">
        {label}
      </AppText>
    </View>
  );
}

function ShortcutTile({
  icon,
  label,
  hint,
  tone = 'primary',
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  hint?: string;
  tone?: 'primary' | 'accent' | 'success';
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const soft =
    tone === 'accent'
      ? theme.colors.accentSoft
      : tone === 'success'
        ? theme.colors.successSoft
        : theme.colors.primarySoft;
  const strong =
    tone === 'accent'
      ? theme.colors.accent
      : tone === 'success'
        ? theme.colors.success
        : theme.colors.primaryDeep;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.shortcut,
        theme.shadows.xs,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <LinearGradient
        colors={[soft, theme.colors.surfaceMuted]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.shortcutIcon}
      >
        <Ionicons name={icon} size={19} color={strong} />
      </LinearGradient>
      <AppText variant="label" align="center">
        {label}
      </AppText>
      {hint ? (
        <AppText variant="caption" color="textTertiary" align="center">
          {hint}
        </AppText>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 14, gap: 16 },
  hero: {
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    gap: 14,
    overflow: 'hidden',
  },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroIcon: {
    width: 46,
    height: 46,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroWatermark: { position: 'absolute', right: -28, top: -24, opacity: 0.14 },
  heroActions: { flexDirection: 'row', gap: 10 },
  emergency: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  statsRow: { flexDirection: 'row', gap: 6 },
  topDistricts: { marginTop: 10 },
  stepsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  step: { flex: 1, alignItems: 'center', gap: 6 },
  stepIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepIndex: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  shortcutRow: { flexDirection: 'row', gap: 10 },
  shortcut: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 16,
    paddingHorizontal: 8,
  },
  shortcutIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
