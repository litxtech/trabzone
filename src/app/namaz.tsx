import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Card, Screen, ScreenHeader } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { formatCountdown, usePrayerTimes } from '@/features/prayer/hooks/use-prayer-times';
import { PRAYER_ICONS, PRAYER_KEYS, PRAYER_LABELS, type PrayerKey } from '@/features/prayer/types';
import { useTheme } from '@/theme/ThemeProvider';
import { useWebMeta } from '@/features/web/use-web-meta';
import { formatDateTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

const HERO_GRADIENT = ['#0B1020', '#1B2A5E', '#2F55D4', '#8057F4'] as const;

/** Ezan Vakitleri — gradient hero, saniyelik canlı geri sayım ve modern vakit listesi. */
export default function PrayerTimesScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const enabled = useFeature('module.prayer');
  const soundsOn = useFeature('prayer.sounds');
  const times = usePrayerTimes(enabled);

  // Canlı sayaç: hook 30 sn'de bir yenilenir; ekran tarafında saniyelik
  // tick ile geri sayım akar ve vakit geçişinde sıradaki vakte kendiliğinden
  // geçer (upcoming listesi birkaç vakit öncesini de taşır).
  const [tick, setTick] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setTick(new Date()), 1000);
    return () => clearInterval(timer);
  }, [enabled]);

  useWebMeta({
    title: 'Ezan Vakitleri | Trabzone',
    description: 'Bulunduğunuz yere göre günlük namaz vakitleri ve ezan bildirim ayarları.',
    path: '/namaz',
    noIndex: true,
  });

  if (!enabled) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="Ezan Vakitleri" onBack={() => router.back()} />
        <View style={styles.center}>
          <AppText variant="body" color="textSecondary" align="center">
            Ezan Vakitleri şu anda kullanıma kapalı.
          </AppText>
        </View>
      </Screen>
    );
  }

  const { today, hijri, locationStatus, upcoming } = times;

  // `upcoming` hook'un 30 sn'lik `now` değeriyle hesaplanır; içindeki
  // 5 dk'lık tolerans sayesinde az önce geçen vakit de listede kalabilir.
  // Canlı tick'e göre ilk "hâlâ gelmemiş" vakti buluyoruz.
  const liveNext = upcoming.find((u) => u.at.getTime() > tick.getTime()) ?? null;
  const remainMs = liveNext ? liveNext.at.getTime() - tick.getTime() : null;
  const countdownText =
    remainMs != null && remainMs > 0 ? formatCountdown(remainMs) : liveNext ? '—' : null;

  // Günün ilerlemesi: İmsak → Yatsı aralığında geçen süre oranı.
  // Tick saniyede yenilendiği için memo anlamsız; doğrudan hesaplanır.
  let dayProgress: number | null = null;
  if (today) {
    const start = slotToDate(today, 'imsak').getTime();
    const end = slotToDate(today, 'isha').getTime();
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      dayProgress = Math.min(1, Math.max(0, (tick.getTime() - start) / (end - start)));
    }
  }

  const ymd = today?.date.split('-').map(Number) ?? [];
  const nextIsToday =
    liveNext != null &&
    ymd[0] != null && ymd[1] != null && ymd[2] != null &&
    liveNext.at.getFullYear() === ymd[0] &&
    liveNext.at.getMonth() === ymd[1] - 1 &&
    liveNext.at.getDate() === ymd[2];

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <ScreenHeader
        title="Ezan Vakitleri"
        subtitle={times.location?.label ?? times.prefs?.location_label ?? 'Konum belirleniyor'}
        onBack={() => router.back()}
      />

      {/* Konum durum şeridi */}
      {locationStatus === 'needs_location' || locationStatus === 'denied' ? (
        <Card style={styles.noticeCard}>
          <View style={[styles.noticeIcon, { backgroundColor: theme.colors.warningSoft }]}>
            <Ionicons name="location-outline" size={20} color={theme.colors.warning} />
          </View>
          <View style={styles.noticeText}>
            <AppText variant="bodyStrong">Konum seçilmedi</AppText>
            <AppText variant="caption" color="textSecondary">
              {locationStatus === 'denied'
                ? 'Konum izni verilmedi. Şehir seçerek vakitleri görebilirsiniz.'
                : 'Vakitleri görmek için konum izni verin veya şehir seçin.'}
            </AppText>
          </View>
          <Button
            label="Şehir seç"
            variant="outline"
            size="sm"
            onPress={() => router.push('/namaz-ayarlar' as never)}
          />
        </Card>
      ) : null}

      {/* Hero: sıradaki vakit + canlı geri sayım */}
      <View
        style={[
          styles.hero,
          { borderRadius: theme.radius.xl },
          theme.scheme === 'dark' ? theme.shadows.card : theme.shadows.floating,
        ]}
      >
        <LinearGradient
          colors={HERO_GRADIENT}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: theme.radius.xl }]}
        />
        <View style={styles.heroGlow} pointerEvents="none" />

        <View style={styles.heroTop}>
          <View style={styles.flex}>
            <AppText variant="overline" color="rgba(255,255,255,0.6)">
              {formatDateTr(tick)}
            </AppText>
            {hijri ? (
              <AppText variant="caption" color="rgba(255,255,255,0.65)">
                {hijri}
              </AppText>
            ) : null}
          </View>
          <View style={styles.heroLoc}>
            <Ionicons name="location" size={12} color="rgba(255,255,255,0.75)" />
            <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1}>
              {times.location?.label ?? times.prefs?.location_label ?? '—'}
            </AppText>
          </View>
        </View>

        {times.monthError ? (
          <View style={styles.heroState}>
            <AppText variant="body" color="rgba(255,255,255,0.85)" align="center">
              {times.monthError}
            </AppText>
            <Button
              label="Tekrar dene"
              variant="secondary"
              size="sm"
              onPress={() => router.replace('/namaz' as never)}
            />
          </View>
        ) : !today ? (
          <View style={styles.heroState}>
            <ActivityIndicator color="#FFFFFF" />
            <AppText variant="caption" color="rgba(255,255,255,0.7)">
              Vakitler yükleniyor…
            </AppText>
          </View>
        ) : liveNext ? (
          <>
            <View style={styles.heroNextRow}>
              <View style={styles.heroIcon}>
                <Ionicons name={PRAYER_ICONS[liveNext.key]} size={22} color="#FFFFFF" />
              </View>
              <AppText variant="overline" color="rgba(255,255,255,0.65)">
                Sıradaki vakit
              </AppText>
            </View>
            <AppText variant="h1" color="#FFFFFF" style={styles.heroPrayerName}>
              {liveNext.label}
              <AppText variant="h2" color="rgba(255,255,255,0.75)">
                {'  '}
                {liveNext.time}
              </AppText>
            </AppText>
            <AppText
              variant="displayXl"
              color="#FFFFFF"
              style={styles.heroCountdown}
              accessibilityLiveRegion="polite"
            >
              {countdownText}
            </AppText>
            <AppText variant="caption" color="rgba(255,255,255,0.65)" align="center">
              {liveNext.label} vaktine kalan süre
            </AppText>
          </>
        ) : (
          <View style={styles.heroState}>
            <AppText variant="body" color="rgba(255,255,255,0.85)" align="center">
              Bugünün vakitleri listelendi
            </AppText>
          </View>
        )}
      </View>

      {/* Günün vakitleri */}
      {today ? (
        <Card padding={0} style={styles.timesCard}>
          <View style={styles.timesHeader}>
            <AppText variant="overline" color="textTertiary">
              GÜNÜN VAKİTLERİ
            </AppText>
            {dayProgress != null ? (
              <AppText variant="caption" color="textTertiary">
                %{Math.round(dayProgress * 100)} geçti
              </AppText>
            ) : null}
          </View>
          {dayProgress != null ? (
            <View style={[styles.progressTrack, { backgroundColor: theme.colors.surfaceMuted }]}>
              <LinearGradient
                colors={theme.gradients.primary}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={[styles.progressFill, { width: `${dayProgress * 100}%` }]}
              />
            </View>
          ) : null}
          {PRAYER_KEYS.map((key, index) => {
            const slot = today.timings[key];
            const isNext = nextIsToday && liveNext?.key === key;
            const passed = slotToDate(today, key).getTime() < tick.getTime();
            return (
              <View key={key}>
                {index > 0 ? (
                  <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
                ) : null}
                <View
                  style={[
                    styles.timeRow,
                    isNext && {
                      backgroundColor: theme.colors.primarySoft,
                      borderRadius: theme.radius.md,
                    },
                    passed && !isNext && styles.timeRowPassed,
                  ]}
                >
                  <View
                    style={[
                      styles.prayerIcon,
                      {
                        backgroundColor: isNext
                          ? 'rgba(65,105,245,0.16)'
                          : theme.colors.surfaceMuted,
                      },
                    ]}
                  >
                    <Ionicons
                      name={PRAYER_ICONS[key]}
                      size={16}
                      color={isNext ? theme.colors.primaryDeep : theme.colors.textSecondary}
                    />
                  </View>
                  <AppText
                    variant="bodyStrong"
                    color={isNext ? 'primaryDeep' : passed ? 'textTertiary' : 'text'}
                    style={styles.timeLabel}
                  >
                    {PRAYER_LABELS[key]}
                  </AppText>
                  {isNext ? (
                    <View style={[styles.nextPill, { backgroundColor: theme.colors.primarySoft }]}>
                      <AppText variant="caption" color="primaryDeep">
                        Sıradaki
                      </AppText>
                    </View>
                  ) : null}
                  <AppText
                    variant="body"
                    color={isNext ? 'primaryDeep' : passed ? 'textTertiary' : 'text'}
                    style={styles.timeValue}
                  >
                    {slot?.time || '—'}
                  </AppText>
                </View>
              </View>
            );
          })}
        </Card>
      ) : null}

      {/* Sıradaki vakitler şeridi */}
      {upcoming.length > 1 ? (
        <Card padding={14} style={styles.upcomingCard}>
          <AppText variant="overline" color="textTertiary" style={styles.upcomingTitle}>
            SIRADAKİ VAKİTLER
          </AppText>
          <View style={styles.upcomingRow}>
            {upcoming.slice(0, 4).map((u, i) => {
              const isLive = liveNext?.at.getTime() === u.at.getTime();
              return (
                <View key={`${u.key}-${u.at.getTime()}`} style={styles.upcomingItem}>
                  {i > 0 ? (
                    <View
                      style={[styles.upcomingDivider, { backgroundColor: theme.colors.divider }]}
                    />
                  ) : null}
                  <Ionicons
                    name={PRAYER_ICONS[u.key]}
                    size={15}
                    color={isLive ? theme.colors.primaryDeep : theme.colors.textTertiary}
                  />
                  <AppText
                    variant="caption"
                    color={isLive ? 'primaryDeep' : 'textTertiary'}
                    numberOfLines={1}
                  >
                    {u.label}
                  </AppText>
                  <AppText
                    variant="label"
                    color={isLive ? 'primaryDeep' : 'text'}
                    style={styles.upcomingTime}
                  >
                    {u.time}
                  </AppText>
                </View>
              );
            })}
          </View>
        </Card>
      ) : null}

      {/* Kısayollar */}
      <View style={styles.shortcuts}>
        <ShortcutCard
          icon="notifications-outline"
          title="Bildirim ayarları"
          subtitle="Vakit bazlı aç/kapat"
          onPress={() => router.push('/namaz-ayarlar?s=bildirim' as never)}
        />
        {soundsOn ? (
          <ShortcutCard
            icon="musical-notes-outline"
            title="Ezan sesleri"
            subtitle="Varsayılan ve özel ses"
            onPress={() => router.push('/namaz-ayarlar?s=ses' as never)}
          />
        ) : null}
      </View>

      <Button
        label="Ezan ayarları"
        variant="secondary"
        leftIcon={<Ionicons name="settings-outline" size={18} color={theme.colors.primaryDeep} />}
        onPress={() => router.push('/namaz-ayarlar' as never)}
        fullWidth
        style={styles.settingsButton}
      />

      <AppText variant="caption" color="textTertiary" style={styles.sourceNote}>
        Vakitler AlAdhan API (Diyanet yöntemi) ile hesaplanır; resmî Diyanet
        takvimiyle küçük farklar olabilir.
      </AppText>
    </Screen>
  );
}

function slotToDate(day: { date: string; timings: Record<PrayerKey, { time: string; utc: string | null }> }, key: PrayerKey): Date {
  const slot = day.timings[key];
  if (slot?.utc) {
    const d = new Date(slot.utc);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const hm = (slot?.time ?? '0:0').split(':').map(Number);
  const ymd = day.date.split('-').map(Number);
  return new Date(
    ymd[0] ?? 1970,
    (ymd[1] ?? 1) - 1,
    ymd[2] ?? 1,
    hm[0] ?? 0,
    hm[1] ?? 0,
    0,
    0,
  );
}

function ShortcutCard({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.shortcut,
        { backgroundColor: pressed ? theme.colors.surfaceMuted : theme.colors.surface },
        { borderColor: theme.colors.border, borderRadius: theme.radius.lg },
      ]}
    >
      <View style={[styles.shortcutIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons name={icon} size={19} color={theme.colors.primaryDeep} />
      </View>
      <View style={styles.shortcutText}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="caption" color="textTertiary">
          {subtitle}
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { paddingVertical: 48, paddingHorizontal: 24, gap: 14, alignItems: 'center' },
  flex: { flex: 1 },
  noticeCard: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
  noticeIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noticeText: { flex: 1, gap: 2 },
  hero: {
    marginTop: 14,
    padding: 20,
    gap: 10,
    overflow: 'hidden',
  },
  heroGlow: {
    position: 'absolute',
    top: -70,
    right: -50,
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(98,132,255,0.28)',
  },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  heroLoc: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '48%',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  heroState: { paddingVertical: 22, alignItems: 'center', gap: 12 },
  heroNextRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  heroPrayerName: { marginTop: 2 },
  heroCountdown: {
    fontVariant: ['tabular-nums'],
    fontSize: 46,
    lineHeight: 52,
    letterSpacing: -1,
    marginTop: 4,
  },
  timesCard: { marginTop: 14, paddingBottom: 8 },
  timesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 8,
  },
  progressTrack: {
    height: 4,
    marginHorizontal: 14,
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 6,
  },
  progressFill: { height: '100%', borderRadius: 2 },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 11,
    minHeight: 52,
    marginHorizontal: 6,
  },
  timeRowPassed: { opacity: 0.5 },
  prayerIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeLabel: { flex: 1 },
  timeValue: { fontVariant: ['tabular-nums'], minWidth: 52, textAlign: 'right' },
  nextPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 56 },
  upcomingCard: { marginTop: 12 },
  upcomingTitle: { marginBottom: 10 },
  upcomingRow: { flexDirection: 'row' },
  upcomingItem: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 4,
  },
  upcomingDivider: { position: 'absolute', left: 0, top: 8, bottom: 8, width: StyleSheet.hairlineWidth },
  upcomingTime: { fontVariant: ['tabular-nums'] },
  shortcuts: { marginTop: 16, gap: 10 },
  shortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  shortcutIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutText: { flex: 1, gap: 2 },
  settingsButton: { marginTop: 14 },
  sourceNote: { marginTop: 14, lineHeight: 17, textAlign: 'center' },
});
