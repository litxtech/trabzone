import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { AppText, Button, Card } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

import { buySupporterSubscription, fetchSupporterProduct } from './iap';
import { useSubscriptionStore } from './subscription-store';
import {
  SUPPORTER_PRICE_LABEL,
  SUPPORTER_PRICE_PER_MONTH,
  TRIAL_DAYS,
  type SupporterStatus,
} from './types';

const BENEFITS = [
  'Trabzone’un tüm sosyal özelliklerinden yararlanma',
  'Özel mesajlaşma',
  'Sesli ve görüntülü arama',
  'Gönderi paylaşma ve yorum yapma',
  'Topluluklarda aktif etkileşim',
  'Trabzone Destekçisi rozeti',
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
      label: 'Üyelik başlangıcı',
      value: formatDateTr(status.subscription.started_at),
    });
  }
  const periodEnd = status.subscription?.current_period_end ?? status.supporter_expires_at;
  if (periodEnd) {
    rows.push({
      label:
        status.subscription?.auto_renew === false || status.status === 'canceled'
          ? 'Üyelik bitişi'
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
  const isExpiredVariant = variant === 'expired' || (!entitled && status?.status === 'expired');

  const isWeb = Platform.OS === 'web';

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
      <View style={styles.hero}>
        <View style={[styles.heroIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="heart" size={26} color={theme.colors.primary} />
        </View>
        <AppText variant="h2" align="center">
          {isExpiredVariant
            ? 'Ücretsiz deneme süreniz sona erdi.'
            : 'Şehrimizin platformu, birlikte büyüyelim!'}
        </AppText>
        <AppText variant="body" color="textSecondary" align="center" style={styles.heroText}>
          {isExpiredVariant
            ? 'Trabzone’u 14 gün boyunca tüm özellikleriyle deneyimlediniz. Şehrimizin dijital topluluğunun gelişimine katkıda bulunmak ve mesajlaşma, arama, paylaşım ve yorum gibi özellikleri kullanmaya devam etmek için Trabzone Destekçisi üyeliğinizi başlatabilirsiniz.'
            : 'Trabzone, şehrimizin insanlarını, işletmelerini ve topluluklarını aynı dijital platformda buluşturmak amacıyla geliştirilmiştir. Platformumuzun sürdürülebilirliğini sağlamak, teknik altyapısını geliştirmek, sunucu ve bakım giderlerini karşılamak ve hizmet kalitesini devam ettirmek için Trabzone Destekçisi üyeliği sunulmaktadır.'}
        </AppText>
      </View>

      {entitled && status ? (
        <StatusLine status={status} />
      ) : null}
      {!entitled ? (
        <Card style={styles.benefitsCard}>
          {BENEFITS.map((benefit) => (
            <View key={benefit} style={styles.benefitRow}>
              <Ionicons name="checkmark-circle" size={17} color={theme.colors.primary} />
              <AppText variant="body" style={styles.benefitText}>
                {benefit}
              </AppText>
            </View>
          ))}
        </Card>
      ) : null}

      {canPurchase ? (
        <Card style={styles.priceCard}>
          <View style={styles.priceRow}>
            <View>
              <AppText variant="h2">{price}</AppText>
              <AppText variant="caption" color="textTertiary">
                aylık abonelik
              </AppText>
            </View>
            <View style={[styles.trialPill, { backgroundColor: theme.colors.primarySoft }]}>
              <AppText variant="caption" color="primaryDeep">
                {isTrial ? 'Deneme devam ediyor' : `İlk ${TRIAL_DAYS} gün ücretsiz`}
              </AppText>
            </View>
          </View>
          <AppText variant="caption" color="textSecondary" style={styles.priceNote}>
            {isTrial
              ? 'Aboneliği şimdi başlatırsan denemen biter bitmez ücretli üyeliğe geçersin; deneme bitimine kadar iptal edersen ücret alınmaz.'
              : 'Deneme süreniz sona erdiğinde otomatik ücret alınmaz. Trabzone’u kullanmaya devam etmek ve tüm özellikleri açmak için üyeliğinizi ayrıca başlatabilirsiniz.'}
          </AppText>
        </Card>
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
        <>
          {isWeb ? (
            <AppText variant="caption" color="textSecondary" align="center">
              Abonelik mobil uygulama içinden App Store veya Google Play ile başlatılır.
            </AppText>
          ) : null}
          <Button
            label={isTrial ? 'Denemeyi Aboneliğe Çevir' : 'Trabzone Destekçisi Ol'}
            variant="primary"
            size="lg"
            loading={busy}
            disabled={isWeb}
            onPress={() => void buy()}
          />
          {isTrial ? (
            <Button
              label="Denemeye Devam Et"
              variant="ghost"
              onPress={() => onClose?.()}
            />
          ) : (
            <Button
              label={isExpiredVariant ? 'Ücretsiz Kullanıma Devam Et' : 'Şimdilik Ücretsiz Devam Et'}
              variant="ghost"
              onPress={() => onClose?.()}
            />
          )}
        </>
      ) : (
        <Button
          label="Üyeliğimi Yönet"
          variant="primary"
          onPress={() => (onManage ?? onClose)?.()}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 16 },
  hero: { alignItems: 'center', gap: 10, paddingTop: 8 },
  heroIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  heroText: { lineHeight: 21 },
  benefitsCard: { gap: 10 },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  benefitText: { flex: 1 },
  statusCard: { gap: 8 },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  statusDivider: { height: StyleSheet.hairlineWidth, marginVertical: 2 },
  priceCard: { gap: 8 },
  priceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  trialPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  priceNote: { lineHeight: 18 },
  feedback: { minHeight: 16 },
});
