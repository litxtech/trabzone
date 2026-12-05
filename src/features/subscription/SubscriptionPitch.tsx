import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient as ExpoLinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Card } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter } from '@/utils/router';

import { buySupporterSubscription, fetchSupporterProduct } from './iap';
import { useSubscriptionStore } from './subscription-store';
import {
  SUPPORTER_PRICE_LABEL,
  SUPPORTER_PRICE_PER_MONTH,
  type SupporterStatus,
} from './types';

const BENEFITS: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  text: string;
  tint: string;
}[] = [
  { icon: 'chatbubbles', title: 'Tüm sosyal özellikler', text: 'Mesaj, paylaşım ve yorum — hepsi açık', tint: '#4169F5' },
  { icon: 'mail', title: 'Özel mesajlaşma', text: 'İstediğin herkesle birebir sohbet', tint: '#0EA5E9' },
  { icon: 'call', title: 'Sesli ve görüntülü arama', text: 'İnternet üzerinden ücretsiz ara', tint: '#16A34A' },
  { icon: 'megaphone', title: 'Gönderi paylaşma ve yorum', text: 'Şehrin gündemine sen de katıl', tint: '#F59E0B' },
  { icon: 'people', title: 'Topluluklarda etkileşim', text: 'Gruplara katıl, yazış, tanış', tint: '#8057F4' },
  { icon: 'heart', title: 'Destekçi rozeti', text: 'Profilinde özel destekçi işareti', tint: '#E5484D' },
];

function formatDateTr(iso: string | null): string {
  if (!iso) {
    return '—';
  }
  return new Date(iso).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function StatusLine({ status }: { status: SupporterStatus }) {
  const { theme } = useTheme();
  const rows: { label: string; value: string }[] = [];
  if (status.trial_started_at) {
    rows.push({ label: 'Deneme başlangıcı', value: formatDateTr(status.trial_started_at) });
  }
  if (status.trial_ends_at) {
    rows.push({ label: 'Deneme bitişi', value: formatDateTr(status.trial_ends_at) });
  }
  if (status.subscription?.started_at) {
    rows.push({
      label: 'Abonelik başlangıcı',
      value: formatDateTr(status.subscription.started_at),
    });
  }
  const periodEnd = status.subscription?.current_period_end ?? status.supporter_expires_at;
  if (periodEnd) {
    rows.push({
      label:
        status.subscription?.auto_renew === false || status.status === 'canceled'
          ? 'Abonelik bitişi'
          : 'Sonraki yenileme',
      value: formatDateTr(periodEnd),
    });
  }
  if (rows.length === 0) {
    return null;
  }
  return (
    <Card style={styles.statusCard}>
      {rows.map((row) => (
        <View key={row.label} style={styles.statusRow}>
          <AppText variant="caption" color="textSecondary">
            {row.label}
          </AppText>
          <AppText variant="bodyStrong">{row.value}</AppText>
        </View>
      ))}
      <View style={[styles.statusDivider, { backgroundColor: theme.colors.border }]} />
      <View style={styles.statusRow}>
        <AppText variant="caption" color="textSecondary">
          Abonelik fiyatı
        </AppText>
        <AppText variant="bodyStrong">{SUPPORTER_PRICE_PER_MONTH}</AppText>
      </View>
      <View style={styles.statusRow}>
        <AppText variant="caption" color="textSecondary">
          Destekçi rozeti
        </AppText>
        <AppText variant="bodyStrong" color={status.is_supporter ? 'primaryDeep' : 'textTertiary'}>
          {status.is_supporter
            ? status.is_trial
              ? 'Aktif (deneme)'
              : 'Aktif'
            : 'Pasif'}
        </AppText>
      </View>
    </Card>
  );
}

export function SubscriptionPitch({
  variant = 'pitch',
  onClose,
  onManage,
}: {
  /** 'expired': deneme/üyelik bitiş ekranı metni. */
  variant?: 'pitch' | 'expired';
  onClose?: () => void;
  onManage?: () => void;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const status = useSubscriptionStore((s) => s.status);
  const refresh = useSubscriptionStore((s) => s.refresh);
  const [price, setPrice] = useState(SUPPORTER_PRICE_LABEL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void refresh();
    void fetchSupporterProduct().then((result) => {
      if (result.ok) {
        setPrice(result.data.displayPrice);
      }
    });
  }, [refresh]);

  const entitled = Boolean(status?.is_supporter);
  // Deneme üyesi de aboneliği şimdiden başlatabilmeli.
  const isTrial = Boolean(status?.is_trial);
  const canPurchase = !entitled || isTrial;
  // 'expired' metni yalnızca daha önce deneme/aboneliği olanlara gösterilir;
  // hiç aboneliği olmamış kullanıcıya "süreniz doldu" denmez.
  const hadEntitlement = Boolean(
    status?.trial_ends_at || status?.subscription || status?.supporter_expires_at,
  );
  const isExpiredVariant =
    variant === 'expired' ||
    (!entitled && status?.status === 'expired' && hadEntitlement);

  const isWeb = Platform.OS === 'web';

  // Abonelik takvimi: ilk yenileme bugünden bir ay sonra.
  const nextMonth = new Date();
  nextMonth.setMonth(nextMonth.getMonth() + 1);
  const firstChargeLabel = formatDateTr(nextMonth.toISOString());

  const timeline: {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    title: string;
    text: string;
    tint: string;
  }[] = [
    {
      icon: 'checkmark-circle',
      title: 'Bugün',
      text: `Tüm özellikler anında açılır; ilk ödeme ${price} alınır.`,
      tint: '#16A34A',
    },
    {
      icon: 'calendar',
      title: firstChargeLabel,
      text: `İlk yenileme: ${price} tahsil edilir.`,
      tint: theme.colors.primary,
    },
    {
      icon: 'refresh',
      title: 'Her ay',
      text: `İptal edilmediği sürece abonelik ${price}/ay olarak otomatik yenilenir; dilediğin zaman iptal edebilirsin, dönem sonuna kadar hakların kalır.`,
      tint: '#8057F4',
    },
  ];

  const buy = async () => {
    if (busy || isWeb) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await buySupporterSubscription();
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    // Satın alma purchaseUpdatedListener üzerinden sunucuya doğrulanır;
    // durum birazdan yenilenir.
    setNotice('Satın alma alındı, üyeliğin doğrulanıyor…');
    setTimeout(() => void refresh(), 2500);
  };

  return (
    <View style={styles.root}>
      {/* Tek abonelik kartı — plan + Abone Ol düğmesi üstte, altında
          "abone olunca ne olur" takvimi ve dahil olan özellikler. */}
      {canPurchase ? (
        <Card style={styles.planCard} padding={18}>
          <View style={styles.planRow}>
            <View style={[styles.planCheck, { backgroundColor: theme.colors.primary }]}>
              <Ionicons name="checkmark" size={16} color="#FFFFFF" />
            </View>
            <View style={styles.planInfo}>
              <AppText variant="bodyStrong">Destekçi</AppText>
              <AppText variant="caption" color="textSecondary">
                Aylık abonelik
              </AppText>
            </View>
            <View style={styles.planPriceWrap}>
              <AppText variant="h3" color="primaryDeep" align="right">
                {price}
              </AppText>
              <AppText variant="caption" color="textTertiary" align="right">
                / ay
              </AppText>
            </View>
          </View>

          {isWeb ? (
            <AppText variant="caption" color="textSecondary" align="center">
              Abonelik mobil uygulama içinden App Store veya Google Play ile başlatılır.
            </AppText>
          ) : null}
          <Button
            label={`Abone Ol · ${price}/ay`}
            variant="primary"
            size="lg"
            loading={busy}
            disabled={isWeb}
            onPress={() => void buy()}
          />

          <View style={[styles.planDivider, { backgroundColor: theme.colors.divider }]} />

          <View style={styles.timeline}>
            {timeline.map((step, index) => (
              <View key={step.title} style={styles.tlRow}>
                <View style={styles.tlRail}>
                  <View style={[styles.tlDot, { backgroundColor: `${step.tint}1F` }]}>
                    <Ionicons name={step.icon} size={14} color={step.tint} />
                  </View>
                  {index < timeline.length - 1 ? (
                    <View
                      style={[styles.tlLine, { backgroundColor: `${timeline[index + 1]?.tint}55` }]}
                    />
                  ) : null}
                </View>
                <View
                  style={[
                    styles.tlBody,
                    index === timeline.length - 1 ? styles.tlBodyLast : null,
                  ]}
                >
                  <AppText variant="label">{step.title}</AppText>
                  <AppText variant="caption" color="textSecondary" style={styles.tlText}>
                    {step.text}
                  </AppText>
                </View>
              </View>
            ))}
          </View>

          <View style={[styles.planDivider, { backgroundColor: theme.colors.divider }]} />

          <View style={styles.benefitsList}>
            <AppText variant="title">Neler dahil</AppText>
            {BENEFITS.map((benefit, index) => (
              <View
                key={benefit.title}
                style={[
                  styles.benefitRow,
                  index > 0
                    ? {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: theme.colors.divider,
                      }
                    : null,
                ]}
              >
                <View style={[styles.benefitIcon, { backgroundColor: `${benefit.tint}1F` }]}>
                  <Ionicons name={benefit.icon} size={16} color={benefit.tint} />
                </View>
                <View style={styles.benefitTexts}>
                  <AppText variant="label">{benefit.title}</AppText>
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    {benefit.text}
                  </AppText>
                </View>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {/* Hero — gradient kart */}
      <View style={styles.heroWrap}>
        <ExpoLinearGradient
          colors={['#12275E', theme.colors.primaryDeep, theme.colors.primary, '#5B4BE8']}
          locations={[0, 0.45, 0.8, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <View style={[styles.heroOrb, styles.heroOrbA]} pointerEvents="none" />
          <View style={[styles.heroOrb, styles.heroOrbB]} pointerEvents="none" />

          <View style={styles.heroIcon}>
            <Ionicons name="heart" size={24} color="#FFFFFF" />
          </View>
          <AppText variant="h2" color="#FFFFFF" align="center">
            {isExpiredVariant
              ? 'Aboneliğiniz sona erdi.'
              : 'Şehrimizin platformu, birlikte büyüyelim!'}
          </AppText>
          <AppText variant="body" color="rgba(255,255,255,0.82)" align="center" style={styles.heroText}>
            {isExpiredVariant
              ? 'Mesajlaşma, arama, paylaşım ve yorum gibi özellikleri kullanmaya devam etmek için aboneliğinizi başlatabilirsiniz.'
              : 'Trabzone’un tüm özelliklerini kullanmak ve platformun gelişimine katkıda bulunmak için abonelik.'}
          </AppText>
        </ExpoLinearGradient>
      </View>

      {entitled && status ? (
        <StatusLine status={status} />
      ) : null}

      {error ? (
        <AppText variant="caption" color="danger" align="center" style={styles.feedback}>
          {error}
        </AppText>
      ) : null}
      {notice ? (
        <AppText variant="caption" color="primaryDeep" align="center" style={styles.feedback}>
          {notice}
        </AppText>
      ) : null}

      {canPurchase ? (
        <Button
          label={isExpiredVariant ? 'Ücretsiz Kullanıma Devam Et' : 'Şimdilik Ücretsiz Devam Et'}
          variant="ghost"
          onPress={() => onClose?.()}
        />
      ) : (
        <Button
          label="Aboneliğimi Yönet"
          variant="primary"
          onPress={() => (onManage ?? onClose)?.()}
        />
      )}

      {/* Store gerekliliği: satın alma ekranında koşullar + gizlilik bağlantısı. */}
      <View style={styles.legal}>
        <View style={styles.legalRow}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Kullanım Koşulları"
            hitSlop={8}
            onPress={() => router.push({ pathname: '/policy/[slug]', params: { slug: 'terms' } })}
          >
            <AppText variant="caption" color="primary">
              Kullanım Koşulları
            </AppText>
          </Pressable>
          <View style={[styles.legalDot, { backgroundColor: theme.colors.textTertiary }]} />
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Gizlilik Politikası"
            hitSlop={8}
            onPress={() => router.push({ pathname: '/policy/[slug]', params: { slug: 'privacy' } })}
          >
            <AppText variant="caption" color="primary">
              Gizlilik Politikası
            </AppText>
          </Pressable>
        </View>
        <AppText variant="caption" color="textTertiary" align="center" style={styles.legalNote}>
          Abonelik, iptal edilmediği sürece dönem sonunda otomatik yenilenir; satın alma App
          Store / Google Play hesabın üzerinden tahsil edilir. Devam ederek kullanım
          koşullarını ve gizlilik politikasını kabul etmiş olursun.
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 16 },
  heroWrap: { marginTop: 4 },
  heroCard: {
    borderRadius: 26,
    paddingVertical: 26,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  heroOrb: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  heroOrbA: { width: 180, height: 180, top: -70, right: -50 },
  heroOrbB: { width: 120, height: 120, bottom: -60, left: -40, backgroundColor: 'rgba(124,77,255,0.18)' },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  heroText: { lineHeight: 21, maxWidth: 340 },
  benefitsList: { gap: 2 },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
  },
  benefitIcon: {
    width: 32,
    height: 32,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  benefitTexts: { flex: 1, gap: 1 },
  statusCard: { gap: 8 },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  statusDivider: { height: StyleSheet.hairlineWidth, marginVertical: 2 },
  planCard: { gap: 14 },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  planCheck: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planInfo: { flex: 1, gap: 2 },
  planPriceWrap: { alignItems: 'flex-end' },
  planDivider: { height: StyleSheet.hairlineWidth },
  timeline: { gap: 0 },
  tlRow: { flexDirection: 'row', gap: 12 },
  tlRail: { width: 28, alignItems: 'center' },
  tlDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tlLine: { width: 2, flex: 1, marginVertical: 3 },
  tlBody: { flex: 1, gap: 2, paddingBottom: 16 },
  tlBodyLast: { paddingBottom: 0 },
  tlText: { lineHeight: 17 },
  feedback: { minHeight: 16 },
  legal: { alignItems: 'center', gap: 6, paddingTop: 2, paddingBottom: 8 },
  legalRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  legalDot: { width: 3, height: 3, borderRadius: 2 },
  legalNote: { lineHeight: 17, maxWidth: 340 },
});
