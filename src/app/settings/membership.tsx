import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useRouter } from '@/utils/router';
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { LinearGradient as ExpoLinearGradient } from 'expo-linear-gradient';

import { AppText, Button, Card, IconButton, Screen, Skeleton } from '@/components/ui';
import { fetchSupporterProduct, restoreSupporterPurchases } from '@/features/subscription/iap';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';
import { useSubscriptionStore } from '@/features/subscription/subscription-store';
import {
  SUPPORTER_PRICE_LABEL,
  TRIAL_DAYS,
  type SubscriptionHistoryItem,
  type SubscriptionInfo,
  type SupporterStatus,
} from '@/features/subscription/types';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';

const MANAGE_URL =
  Platform.OS === 'ios'
    ? 'https://apps.apple.com/account/subscriptions'
    : 'https://play.google.com/store/account/subscriptions';

const DAY_MS = 86_400_000;

function formatDateTr(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  return new Date(iso).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatAmount(payment: { amount_cents: number; currency: string }): string {
  if (!payment.amount_cents) {
    return '—';
  }
  return new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: payment.currency || 'TRY',
  }).format(payment.amount_cents / 100);
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = new Date(fromIso).getTime();
  const to = new Date(toIso).getTime();
  if (Number.isNaN(from) || Number.isNaN(to)) {
    return 0;
  }
  return Math.max(0, Math.round((to - from) / DAY_MS));
}

export default function MembershipScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const status = useSubscriptionStore((s) => s.status);
  const loaded = useSubscriptionStore((s) => s.loaded);
  const refresh = useSubscriptionStore((s) => s.refresh);
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [price, setPrice] = useState<string | null>(null);

  useEffect(() => {
    void refresh();
    // Fiyat sabit yazılmaz: mağazanın ürün bilgisinden gelir.
    void fetchSupporterProduct().then((result) => {
      if (result.ok) {
        setPrice(result.data.displayPrice);
      }
    });
  }, [refresh]);

  const restore = async () => {
    if (restoring) {
      return;
    }
    setRestoring(true);
    setNotice(null);
    const result = await restoreSupporterPurchases(() => void refresh());
    setRestoring(false);
    setNotice(
      result.ok
        ? result.data.restored
          ? 'Satın alımlar geri yüklendi.'
          : 'Geri yüklenecek abonelik bulunamadı.'
        : result.error.message,
    );
    void refresh();
  };

  const subscription = status?.subscription ?? null;
  const periodEnd = subscription?.current_period_end ?? status?.supporter_expires_at ?? null;
  const payments = status?.payments ?? [];
  const subscriptions = status?.subscriptions ?? [];
  const isSupporter = Boolean(status?.is_supporter);
  const displayPrice = price ?? SUPPORTER_PRICE_LABEL;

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
        <AppText variant="h3">Üyelik Merkezi</AppText>
        <View style={styles.headerSpacer} />
      </View>

      {!loaded ? (
        <View style={styles.loadingWrap}>
          <Skeleton height={220} width="100%" style={{ borderRadius: 26 }} />
          <Skeleton height={150} width="100%" style={{ borderRadius: 20, marginTop: 14 }} />
          <Skeleton height={150} width="100%" style={{ borderRadius: 20, marginTop: 12 }} />
        </View>
      ) : (
        <>
          <HeroCard status={status} />

          {!isSupporter || status?.is_trial ? (
            <Animated.View entering={FadeInDown.duration(420).delay(120)}>
              <PrivilegesGrid />
            </Animated.View>
          ) : null}

          {isSupporter ? (
            <>
              <Animated.View entering={FadeInDown.duration(420).delay(140)}>
                <JourneyCard
                  status={status}
                  subscription={subscription}
                  periodEnd={periodEnd}
                  displayPrice={displayPrice}
                />
              </Animated.View>
              <Animated.View entering={FadeInDown.duration(420).delay(200)}>
                {/* Deneme sunucu hediyesi: mağazada yönetilecek/iptal edilecek
                    bir abonelik yoksa yönetim alanı gösterilmez. */}
                {!(status?.is_trial && !subscription) ? (
                  <ManagementCard
                    restoring={restoring}
                    notice={notice}
                    onManage={() => void Linking.openURL(MANAGE_URL)}
                    onRestore={() => void restore()}
                  />
                ) : null}
              </Animated.View>
            </>
          ) : (
            <>
              <Animated.View entering={FadeInDown.duration(420).delay(160)}>
                <CompareCard />
              </Animated.View>
              <Animated.View entering={FadeInDown.duration(420).delay(220)}>
                <PriceCard
                  status={status}
                  displayPrice={displayPrice}
                  onJoin={() => router.push('/subscription' as never)}
                />
              </Animated.View>
            </>
          )}

          {/* Deneme üyesi doğrudan ücretli aboneliğe geçebilir. */}
          {isSupporter && status?.is_trial ? (
            <Animated.View entering={FadeInDown.duration(420).delay(240)} style={styles.trialCta}>
              <Button
                label="Şimdi Abone Ol"
                variant="primary"
                size="lg"
                onPress={() => router.push('/subscription' as never)}
              />
              <AppText variant="caption" color="textTertiary" align="center">
                Deneme bitiminde ücret alınmaz; aboneliği şimdi başlatırsan
                kaldığın yerden ücretli üyeliğe geçersin.
              </AppText>
            </Animated.View>
          ) : null}

          {/* Abonelik geçmişi */}
          {subscriptions.length > 0 ? (
            <View style={styles.section}>
              <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
                ABONELİK GEÇMİŞİ
              </AppText>
              <Card padding={0}>
                {subscriptions.map((item, index) => (
                  <SubscriptionHistoryRow
                    key={item.id}
                    item={item}
                    isCurrent={index === 0 && item.id === subscription?.id}
                    first={index === 0}
                  />
                ))}
              </Card>
            </View>
          ) : null}

          {/* Satın alma geçmişi */}
          {payments.length > 0 ? (
            <View style={styles.section}>
              <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
                SATIN ALMA GEÇMİŞİ
              </AppText>
              <Card padding={0}>
                {payments.slice(0, 10).map((payment) => (
                  <View
                    key={payment.id}
                    style={[styles.paymentRow, { borderTopColor: theme.colors.border }]}
                  >
                    <View>
                      <AppText variant="bodyStrong">
                        {formatAmount(payment)}
                        {payment.is_renewal ? ' · yenileme' : ''}
                      </AppText>
                      <AppText variant="caption" color="textTertiary">
                        {formatDateTr(payment.paid_at ?? payment.created_at)}
                        {payment.platform
                          ? ` · ${payment.platform === 'ios' ? 'App Store' : 'Google Play'}`
                          : ''}
                      </AppText>
                    </View>
                    <AppText
                      variant="caption"
                      color={payment.status === 'succeeded' ? 'success' : 'textTertiary'}
                    >
                      {payment.status === 'succeeded' ? 'Ödendi' : payment.status}
                    </AppText>
                  </View>
                ))}
              </Card>
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}

/** Üst üyelik kimliği: gradient zemin, nabız atan amblem, durum ve rozet önizlemesi. */
function HeroCard({ status }: { status: SupporterStatus | null }) {
  const { theme } = useTheme();
  const { data: profile } = useMyProfile();
  const isSupporter = Boolean(status?.is_supporter);
  const isTrial = Boolean(status?.is_trial);

  const chip = isTrial
    ? 'Ücretsiz deneme'
    : isSupporter
      ? status?.status === 'canceled'
        ? 'Dönem sonuna kadar aktif'
        : 'Aktif destekçi'
      : 'Henüz destekçi değil';

  const avatarUrl = mediaPublicUrl('avatar', profile?.avatar_path);
  const displayName = profile
    ? `${profile.first_name} ${profile.last_name}`.trim() || `@${profile.username}`
    : 'Adın';

  return (
    <Animated.View entering={FadeInDown.duration(480)} style={styles.heroWrap}>
      <ExpoLinearGradient
        colors={['#12275E', theme.colors.primaryDeep, theme.colors.primary, '#5B4BE8']}
        locations={[0, 0.45, 0.8, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.hero}
      >
        {/* Dekoratif yumuşak daireler */}
        <View style={[styles.heroOrb, styles.heroOrbA]} pointerEvents="none" />
        <View style={[styles.heroOrb, styles.heroOrbB]} pointerEvents="none" />

        <View style={styles.heroTop}>
          <HeroEmblem />
          <View style={styles.heroChip}>
            <AppText variant="caption" color="#FFFFFF" style={{ fontWeight: '700' }}>
              {chip}
            </AppText>
          </View>
        </View>

        <AppText variant="h1" color="#FFFFFF" style={styles.heroTitle}>
          Trabzone Destekçisi
        </AppText>
        <AppText variant="body" color="rgba(255,255,255,0.82)" style={styles.heroSub}>
          Bu şehrin dijital geleceğine sen de katkıda bulun.
        </AppText>

        {/* Canlı rozet önizlemesi */}
        <View style={styles.previewCard}>
          <View style={styles.previewAvatarWrap}>
            {avatarUrl ? (
              <Image
                source={{ uri: avatarUrl }}
                style={styles.previewAvatar}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            ) : (
              <View style={[styles.previewAvatar, styles.previewAvatarFallback]}>
                <Ionicons name="person" size={18} color="#FFFFFF" />
              </View>
            )}
          </View>
          <View style={styles.previewText}>
            <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
              {displayName}
            </AppText>
            <AppText variant="caption" color="rgba(255,255,255,0.7)" numberOfLines={1}>
              {profile?.username ? `@${profile.username}` : 'Profilinde'}
            </AppText>
          </View>
          <SupporterBadge size={15} showLabel />
        </View>
        <AppText variant="caption" color="rgba(255,255,255,0.65)" style={styles.previewNote}>
          {isSupporter ? 'Rozetin profilinde ve paylaşımlarında görünür.' : 'Abone olunca profilinde böyle görünür.'}
        </AppText>
      </ExpoLinearGradient>
    </Animated.View>
  );
}

/** Nabız atan kalp amblemi — üyelik kimliğinin canlı işareti. */
function HeroEmblem() {
  const pulse = useSharedValue(0);

  useEffect(() => {
    pulse.set(
      withRepeat(withTiming(1, { duration: 1800, easing: Easing.out(Easing.quad) }), -1, false),
    );
  }, [pulse]);

  const ringStyle = useAnimatedStyle(() => ({
    opacity: 0.5 * (1 - pulse.get()),
    transform: [{ scale: 1 + pulse.get() * 0.55 }],
  }));
  const heartStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + pulse.get() * 0.06 }],
  }));

  return (
    <View style={styles.emblemWrap}>
      <Animated.View style={[styles.emblemRing, ringStyle]} />
      <Animated.View style={[styles.emblemCore, heartStyle]}>
        <Ionicons name="heart" size={26} color="#FFFFFF" />
      </Animated.View>
    </View>
  );
}

const PRIVILEGES: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  desc: string;
}[] = [
  {
    icon: 'heart',
    title: 'Özel rozet',
    desc: 'Profilinde ve paylaşımlarında Destekçi kalp rozetin görünür.',
  },
  {
    icon: 'megaphone-outline',
    title: 'Paylaşım göstergesi',
    desc: 'Gönderilerinde destekçi işaretin taşınır.',
  },
  {
    icon: 'flash-outline',
    title: 'Yorumlarda öncelik',
    desc: 'Tartışmalarda sesin öne çıkar.',
  },
  {
    icon: 'trending-up-outline',
    title: 'Platforma katkı',
    desc: 'Bağımsız Trabzone’un gelişimine doğrudan destek olursun.',
  },
  {
    icon: 'sparkles-outline',
    title: 'Gelecek ayrıcalıklar',
    desc: 'Destekçilere özel yeni özellikler çıktığında ilk sen haberdar olursun.',
  },
  {
    icon: 'people-outline',
    title: 'Topluluk desteği',
    desc: 'Şehrimizin dijital geleceğine katkıda bulunursun.',
  },
];

/** Ayrıcalık merkezi — 2 sütunlu ikonlu kartlar. */
function PrivilegesGrid() {
  const { theme } = useTheme();
  return (
    <View style={styles.privWrap}>
      <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
        DESTEKÇİ AYRICALIKLARI
      </AppText>
      <View style={styles.privGrid}>
        {PRIVILEGES.map((item) => (
          <Card key={item.title} style={styles.privCard} padding={14}>
            <View style={[styles.privIcon, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons name={item.icon} size={17} color={theme.colors.primaryDeep} />
            </View>
            <AppText variant="bodyStrong" style={styles.privTitle}>
              {item.title}
            </AppText>
            <AppText variant="caption" color="textSecondary" style={styles.privDesc}>
              {item.desc}
            </AppText>
          </Card>
        ))}
      </View>
    </View>
  );
}

/** Abone olmadan / olduktan sonra karşılaştırması. */
function CompareCard() {
  const { theme } = useTheme();
  const rows: { label: string; free: boolean; supporter: boolean }[] = [
    { label: 'Profilde Destekçi rozeti', free: false, supporter: true },
    { label: 'Paylaşımlarda Destekçi göstergesi', free: false, supporter: true },
    { label: 'Yorumlarda öncelikli görünüm', free: false, supporter: true },
    { label: 'Tüm temel özellikler', free: true, supporter: true },
    { label: 'Gelecekteki Destekçi ayrıcalıkları', free: false, supporter: true },
  ];
  return (
    <View style={styles.sectionFlush}>
      <Card style={styles.compareCard}>
        <AppText variant="overline" color="textTertiary" style={styles.cardLabel}>
          ABONE OLMADAN / OLDUKTAN SONRA
        </AppText>
        <View style={styles.compareHead}>
          <View style={styles.compareFeatureHead}>
            <AppText variant="caption" color="textTertiary">
              Özellik
            </AppText>
          </View>
          <AppText variant="caption" color="textTertiary" style={styles.compareCell}>
            Ücretsiz
          </AppText>
          <AppText variant="caption" color="primaryDeep" style={styles.compareCell}>
            Destekçi
          </AppText>
        </View>
        {rows.map((row, index) => (
          <View
            key={row.label}
            style={[
              styles.compareRow,
              index > 0 && {
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.colors.border,
              },
            ]}
          >
            <AppText variant="body" style={styles.compareFeature} numberOfLines={2}>
              {row.label}
            </AppText>
            <CompareCell value={row.free} active={false} />
            <CompareCell value={row.supporter} active />
          </View>
        ))}
      </Card>
    </View>
  );
}

function CompareCell({ value, active }: { value: boolean; active: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={styles.compareCell}>
      <Ionicons
        name={value ? 'checkmark-circle' : 'close-circle-outline'}
        size={18}
        color={
          value
            ? active
              ? theme.colors.primary
              : theme.colors.textTertiary
            : theme.colors.textTertiary
        }
      />
    </View>
  );
}

/** Fiyat + deneme koşulları + ana CTA. */
function PriceCard({
  status,
  displayPrice,
  onJoin,
}: {
  status: SupporterStatus | null;
  displayPrice: string;
  onJoin: () => void;
}) {
  const { theme } = useTheme();
  const isWeb = Platform.OS === 'web';
  const trialUsed = Boolean(status?.trial_started_at);

  return (
    <View style={styles.sectionFlush}>
      <Card style={styles.priceCardOuter}>
        <View style={styles.priceTop}>
          <View>
            <AppText variant="caption" color="textTertiary">Aylık abonelik</AppText>
            <View style={styles.priceLine}>
              <AppText variant="h1">{displayPrice}</AppText>
              <AppText variant="body" color="textSecondary">
                / ay
              </AppText>
            </View>
          </View>
          {!trialUsed ? (
            <View style={[styles.trialPill, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons name="gift-outline" size={13} color={theme.colors.primaryDeep} />
              <AppText variant="caption" color="primaryDeep" style={{ fontWeight: '700' }}>
                {TRIAL_DAYS} gün ücretsiz
              </AppText>
            </View>
          ) : null}
        </View>
        <AppText variant="caption" color="textSecondary" style={styles.priceNote}>
          {trialUsed
            ? `Abonelik aylık ${displayPrice} olarak yenilenir; iptal edersen mevcut dönem sonuna kadar hakların korunur.`
            : `İlk ${TRIAL_DAYS} gün ücretsiz dene — deneme bitiminde otomatik ücret alınmaz. Devam etmek için aboneliğini ayrıca başlatırsın; aylık ${displayPrice}, istediğin zaman mağazadan iptal edebilirsin.`}
        </AppText>
        {isWeb ? (
          <AppText variant="caption" color="textSecondary" align="center">
            Abonelik mobil uygulama içinden App Store veya Google Play ile başlatılır.
          </AppText>
        ) : null}
        <Button
          label="Trabzone’u Destekle"
          variant="primary"
          size="lg"
          disabled={isWeb}
          onPress={onJoin}
        />
      </Card>
    </View>
  );
}

/** Üye yolculuğu: dairesel sayaç + zaman çizgisi + üyelik detayları. */
function JourneyCard({
  status,
  subscription,
  periodEnd,
  displayPrice,
}: {
  status: SupporterStatus | null;
  subscription: SubscriptionInfo | null;
  periodEnd: string | null;
  displayPrice: string;
}) {
  const { theme } = useTheme();
  const isTrial = Boolean(status?.is_trial);
  // Deneme mağaza aboneliği değildir; ücretli üyelik satırları yalnızca
  // gerçek abonelik varken gösterilir.
  const autoRenew =
    !isTrial && subscription?.auto_renew !== false && status?.status !== 'canceled';
  // Gün hesabı ekran açılışındaki ana göre yapılır; render'da Date.now çağrılmaz.
  const [nowTs] = useState(() => Date.now());

  const startIso = isTrial
    ? (status?.trial_started_at ?? subscription?.started_at ?? null)
    : (subscription?.started_at ?? status?.supporter_expires_at ?? null);
  const endIso = isTrial ? (status?.trial_ends_at ?? periodEnd) : periodEnd;

  const totalDays = startIso && endIso ? daysBetween(startIso, endIso) : 0;
  const elapsedDays = startIso && endIso ? daysBetween(startIso, new Date(nowTs).toISOString()) : 0;
  const progress = totalDays > 0 ? Math.min(1, elapsedDays / totalDays) : 0;
  const daysLeft = endIso
    ? Math.max(0, Math.ceil((new Date(endIso).getTime() - nowTs) / DAY_MS))
    : null;

  const journeyLine = isTrial
    ? 'gün deneme hakkın kaldı'
    : autoRenew
      ? 'gün sonra yenilenir'
      : 'gün üyeliğin sürer';
  const journeyEndLabel = isTrial
    ? 'deneme bitişi'
    : autoRenew
      ? 'sonraki yenileme'
      : 'üyelik bitişi';

  const rows: { label: string; value: string }[] = [];
  if (isTrial && status?.trial_ends_at) {
    rows.push({ label: 'Deneme başlangıcı', value: formatDateTr(status.trial_started_at) });
    rows.push({ label: 'Deneme bitişi', value: formatDateTr(status.trial_ends_at) });
  }
  if (!isTrial && subscription?.started_at) {
    rows.push({ label: 'Üyelik başlangıcı', value: formatDateTr(subscription.started_at) });
  }
  if (!isTrial && periodEnd) {
    rows.push({
      label: autoRenew ? 'Sonraki yenileme' : 'Üyelik bitişi',
      value: `${formatDateTr(periodEnd)} · ${displayPrice}`,
    });
  }
  if (!isTrial) {
    rows.push({ label: 'Otomatik yenileme', value: autoRenew ? 'Açık' : 'Kapalı' });
  }
  if (!isTrial && subscription?.platform) {
    rows.push({
      label: 'Ödeme kanalı',
      value: subscription.platform === 'ios' ? 'App Store' : 'Google Play',
    });
  }

  return (
    <View style={styles.section}>
      <Card style={styles.journeyCard}>
        <View style={styles.journeyTop}>
          <JourneyRing progress={progress} />
          <View style={styles.journeyCenter}>
            <AppText variant="h1" color={theme.colors.primaryDeep} style={styles.journeyDays}>
              {daysLeft ?? '—'}
            </AppText>
            <AppText variant="caption" color="textSecondary" align="center">
              {journeyLine}
            </AppText>
            {endIso ? (
              <AppText variant="caption" color="textTertiary" align="center">
                {journeyEndLabel}: {formatDateTr(endIso)}
              </AppText>
            ) : null}
          </View>
        </View>

        {/* Zaman çizgisi: başlangıç — bugün — bitiş */}
        {startIso && endIso ? (
          <View style={styles.timeline}>
            <TimelineNode label="Başlangıç" value={formatDateTr(startIso)} />
            <TimelineNode label="Bugün" value="" highlight />
            <TimelineNode
              label={isTrial ? 'Deneme bitişi' : 'Bitiş'}
              value={formatDateTr(endIso)}
            />
          </View>
        ) : null}

        <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
        {rows.map((row) => (
          <InfoRow key={row.label} label={row.label} value={row.value} />
        ))}
        <AppText variant="caption" color="textTertiary" style={styles.journeyNote}>
          {isTrial
            ? `Deneme ${formatDateTr(endIso)} tarihinde sona erer. Bu süre boyunca ücret alınmaz ve ödeme otomatik başlamaz; devam etmek istersen dilediğin zaman abone olabilirsin.`
            : autoRenew
              ? `Aboneliğin ${formatDateTr(periodEnd)} tarihinde ${displayPrice} tutarında yenilenir.`
              : 'Otomatik yenileme kapalı; üyeliğin bitiş tarihinde yenilenmez.'}
        </AppText>
      </Card>
    </View>
  );
}

/** Dairesel ilerleme halkası — svg gradient stroke. */
function JourneyRing({ progress }: { progress: number }) {
  const { theme } = useTheme();
  const size = 128;
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const cx = size / 2;
  return (
    <Svg width={size} height={size}>
      <Defs>
        <LinearGradient id="journeyRing" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={theme.colors.primary} />
          <Stop offset="1" stopColor={theme.colors.accent} />
        </LinearGradient>
      </Defs>
      <Circle
        cx={cx}
        cy={cx}
        r={r}
        stroke={theme.colors.primarySoft}
        strokeWidth={stroke}
        fill="none"
      />
      <Circle
        cx={cx}
        cy={cx}
        r={r}
        stroke="url(#journeyRing)"
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${Math.max(c * progress, 0.01)} ${c}`}
        transform={`rotate(-90 ${cx} ${cx})`}
      />
    </Svg>
  );
}

function TimelineNode({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.tlNode}>
      <View
        style={[
          styles.tlDot,
          {
            backgroundColor: highlight ? theme.colors.primary : theme.colors.borderStrong,
            borderColor: highlight ? theme.colors.primary : theme.colors.border,
          },
        ]}
      />
      <AppText
        variant="caption"
        color={highlight ? 'primaryDeep' : 'textTertiary'}
        style={{ fontWeight: highlight ? '700' : '400' }}
      >
        {label}
      </AppText>
      {!!value && (
        <AppText variant="caption" color="textSecondary" numberOfLines={1}>
          {value}
        </AppText>
      )}
    </View>
  );
}

/** Kompakt yönetim alanı: mağaza, iptal, geri yükleme. */
function ManagementCard({
  restoring,
  notice,
  onManage,
  onRestore,
}: {
  restoring: boolean;
  notice: string | null;
  onManage: () => void;
  onRestore: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.section}>
      <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
        YÖNETİM
      </AppText>
      <Card padding={0}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Aboneliği mağazada yönet"
          onPress={onManage}
          style={({ pressed }) => [
            styles.manageRow,
            { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
          ]}
        >
          <View style={[styles.rowIcon, { backgroundColor: theme.colors.surfaceMuted }]}>
            <Ionicons name="open-outline" size={18} color={theme.colors.primaryDeep} />
          </View>
          <View style={styles.manageText}>
            <AppText variant="bodyStrong">Aboneliği mağazada yönet</AppText>
            <AppText variant="caption" color="textTertiary">
              Ödeme yöntemi ve fatura detayları mağaza hesabında.
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textTertiary} />
        </Pressable>
        <View style={[styles.rowDivider, { backgroundColor: theme.colors.border }]} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Aboneliği iptal et"
          onPress={onManage}
          style={({ pressed }) => [
            styles.manageRow,
            { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
          ]}
        >
          <View style={[styles.rowIcon, { backgroundColor: theme.colors.dangerSoft }]}>
            <Ionicons name="close-circle-outline" size={18} color={theme.colors.danger} />
          </View>
          <View style={styles.manageText}>
            <AppText variant="bodyStrong">Aboneliği iptal et</AppText>
            <AppText variant="caption" color="textTertiary">
              İptal mağaza üzerinden yapılır; dönem sonuna kadar hakların korunur.
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textTertiary} />
        </Pressable>
        <View style={[styles.rowDivider, { backgroundColor: theme.colors.border }]} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Satın alımları geri yükle"
          onPress={onRestore}
          disabled={restoring}
          style={({ pressed }) => [
            styles.manageRow,
            { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
          ]}
        >
          <View style={[styles.rowIcon, { backgroundColor: theme.colors.surfaceMuted }]}>
            {restoring ? (
              <Ionicons name="sync" size={17} color={theme.colors.primaryDeep} />
            ) : (
              <Ionicons name="download-outline" size={18} color={theme.colors.primaryDeep} />
            )}
          </View>
          <View style={styles.manageText}>
            <AppText variant="bodyStrong">
              {restoring ? 'Geri yükleniyor…' : 'Satın alımları geri yükle'}
            </AppText>
            <AppText variant="caption" color="textTertiary">
              Başka cihazdaki aboneliğini bu hesaba bağla.
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textTertiary} />
        </Pressable>
      </Card>
      {notice ? (
        <AppText variant="caption" color="textSecondary" align="center" style={styles.notice}>
          {notice}
        </AppText>
      ) : null}
    </View>
  );
}

const SUB_HISTORY_STATUS: Record<string, string> = {
  active: 'Aktif',
  canceled: 'İptal edildi',
  expired: 'Süresi doldu',
  refunded: 'İade edildi',
  payment_pending: 'Ödeme bekleniyor',
  past_due: 'Ödeme gecikti',
};

function SubscriptionHistoryRow({
  item,
  isCurrent,
  first,
}: {
  item: SubscriptionHistoryItem;
  isCurrent: boolean;
  first: boolean;
}) {
  const { theme } = useTheme();
  const period =
    item.current_period_end && item.current_period_end > new Date().toISOString()
      ? ` · ${formatDateTr(item.current_period_end)} tarihine kadar`
      : '';
  return (
    <View
      style={[
        styles.paymentRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border },
      ]}
    >
      <View style={styles.historyText}>
        <View style={styles.historyTitleRow}>
          <AppText variant="bodyStrong">
            {item.platform === 'ios'
              ? 'App Store'
              : item.platform === 'android'
                ? 'Google Play'
                : 'Mağaza'}
            {item.product_id ? ` · ${item.product_id}` : ''}
          </AppText>
          {isCurrent ? (
            <View style={[styles.currentPill, { backgroundColor: theme.colors.primarySoft }]}>
              <AppText variant="caption" color="primaryDeep" style={{ fontWeight: '700' }}>
                Güncel
              </AppText>
            </View>
          ) : null}
        </View>
        <AppText variant="caption" color="textTertiary">
          {formatDateTr(item.started_at ?? item.created_at)} başlangıç
          {period}
          {item.auto_renew ? ' · otomatik yenileme açık' : ' · otomatik yenileme kapalı'}
        </AppText>
      </View>
      <AppText
        variant="caption"
        color={item.status === 'active' || item.status === 'past_due' ? 'success' : 'textTertiary'}
      >
        {SUB_HISTORY_STATUS[item.status] ?? item.status}
      </AppText>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
      <AppText variant="bodyStrong" style={styles.infoValue}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  headerSpacer: { width: 40 },
  loadingWrap: { marginHorizontal: 16, marginTop: 8, gap: 12 },

  // Hero
  heroWrap: { marginHorizontal: 16, marginTop: 6 },
  hero: {
    borderRadius: 28,
    padding: 22,
    gap: 8,
    overflow: 'hidden',
  },
  heroOrb: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  heroOrbA: { width: 190, height: 190, top: -70, right: -50 },
  heroOrbB: { width: 130, height: 130, bottom: -60, left: -40, backgroundColor: 'rgba(124,77,255,0.16)' },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  emblemWrap: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center' },
  emblemRing: {
    position: 'absolute',
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.5)',
  },
  emblemCore: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroChip: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.3)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  heroTitle: { letterSpacing: -0.4 },
  heroSub: { lineHeight: 21 },
  previewCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
    padding: 10,
    borderRadius: 18,
    backgroundColor: 'rgba(9,14,28,0.22)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  previewAvatarWrap: {},
  previewAvatar: { width: 38, height: 38, borderRadius: 19 },
  previewAvatarFallback: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewText: { flex: 1, gap: 1 },
  previewNote: { marginTop: 8, textAlign: 'center' },

  // Bölümler
  section: { marginHorizontal: 16, marginTop: 18, gap: 10 },
  sectionFlush: { marginHorizontal: 16, marginTop: 18 },
  sectionTitle: { marginLeft: 4, letterSpacing: 0.6 },

  // Ayrıcalıklar
  privWrap: { marginHorizontal: 16, marginTop: 18, gap: 10 },
  privGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  privCard: { width: '48.4%', gap: 8 },
  privIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privTitle: {},
  privDesc: { lineHeight: 17 },

  // Karşılaştırma
  compareCard: { gap: 8 },
  cardLabel: { letterSpacing: 0.6 },
  compareHead: { flexDirection: 'row', alignItems: 'center', paddingBottom: 4 },
  compareRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, gap: 8 },
  compareFeatureHead: { flex: 1 },
  compareFeature: { flex: 1 },
  compareCell: { width: 64, alignItems: 'center' },

  // Fiyat
  priceCardOuter: { gap: 12 },
  priceTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  priceLine: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  trialPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  priceNote: { lineHeight: 18 },

  // Yolculuk
  journeyCard: { gap: 14 },
  journeyTop: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  journeyCenter: { flex: 1, alignItems: 'flex-start', gap: 2 },
  journeyDays: { fontVariant: ['tabular-nums'] },
  timeline: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 8,
  },
  tlNode: { flex: 1, alignItems: 'center', gap: 3 },
  tlDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    marginBottom: 4,
  },
  journeyNote: { lineHeight: 17 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  infoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  infoValue: { flexShrink: 1, textAlign: 'right' },

  // Yönetim
  manageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowDivider: { height: StyleSheet.hairlineWidth, marginLeft: 62 },
  manageText: { flex: 1, gap: 2 },
  notice: { marginTop: 8 },

  // Geçmiş
  paymentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  currentPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  historyText: { flex: 1, gap: 2 },
  historyTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  trialCta: { marginHorizontal: 16, marginTop: 18, gap: 8 },
});
