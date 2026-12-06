import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Badge, Card, Screen, ScreenHeader } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useMyProfile, useMyRoles } from '@/features/profile/hooks/use-my-profile';
import { useMyPrivacySettings, useUpdatePrivacySettings } from '@/features/profile/hooks/use-profile-mutations';
import { useSubscriptionStore } from '@/features/subscription/subscription-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

type BadgeKey =
  | 'hide_verified_badge'
  | 'hide_founder_badge'
  | 'hide_supporter_badge'
  | 'hide_staff_badge';

type BadgeItem = {
  id: string;
  key: BadgeKey;
  label: string;
  category: string;
  description: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  color: string;
  has: boolean;
  extraInfo?: string | null;
};

export default function BadgesScreen() {
  const { theme } = useTheme();
  const { data: profile } = useMyProfile();
  const { data: settings, isLoading, isError } = useMyPrivacySettings();
  const update = useUpdatePrivacySettings();
  const { data: roles } = useMyRoles();
  const subStatus = useSubscriptionStore((state) => state.status);
  const refreshSubscription = useSubscriptionStore((state) => state.refresh);

  useEffect(() => {
    void refreshSubscription();
  }, [refreshSubscription]);

  const [error, setError] = useState<string | null>(null);

  const isStaff = (roles ?? []).some((role) =>
    ['moderator', 'admin', 'super_admin'].includes(role),
  );
  const isFounder = Boolean(profile?.is_founder_member);
  // Abonelik sistemi kapalıyken Destekçi rozeti bu ekranda da listelenmez.
  const subscriptionOn = useFeature('subscription.enabled');
  const isSupporter = subscriptionOn && Boolean(subStatus?.is_supporter);
  const isVerified = Boolean(profile?.has_verified ?? profile?.is_verified);

  // Kullanıcının sistemdeki tüm rozetleri
  const allBadges: BadgeItem[] = [
    {
      id: 'verified',
      key: 'hide_verified_badge',
      label: 'Doğrulanmış Hesap',
      category: 'Topluluk Güveni',
      description: 'Profilinde, paylaştığın gönderilerde ve yorumlarda mavi onay tiki görünür.',
      icon: 'checkmark-circle',
      color: '#3B82F6',
      has: isVerified,
    },
    {
      id: 'founder',
      key: 'hide_founder_badge',
      label: 'Kurucu Üye',
      category: 'Trabzone Kuruluş',
      description: 'Trabzone erken dönem kurucu üyeliğini temsil eden özel rozet.',
      icon: 'star',
      color: '#F59E0B',
      has: isFounder,
      extraInfo: profile?.founder_number ? `Üye #${profile.founder_number}` : null,
    },
    {
      id: 'supporter',
      key: 'hide_supporter_badge',
      label: 'Trabzone Destekçisi',
      category: 'Abonelik',
      description: 'Uygulamayı destekleyen üyelere özel pembe kalp rozeti.',
      icon: 'heart',
      color: '#EC4899',
      has: isSupporter,
    },
    {
      id: 'staff',
      key: 'hide_staff_badge',
      label: 'Platform Yetkilisi',
      category: 'Yönetim',
      description: 'Yetkili moderasyon ve operasyon ekibi üyesi rozeti.',
      icon: 'shield-checkmark',
      color: '#8B5CF6',
      has: isStaff,
    },
  ];

  // Kullanıcının kazandığı rozetler
  const earnedBadges = allBadges.filter((b) => b.has);
  const earnedCount = earnedBadges.length;

  const toggleBadge = useCallback(
    (badge: BadgeItem) => {
      setError(null);
      const isCurrentlyHidden = Boolean(settings?.[badge.key]);
      const nextHidden = !isCurrentlyHidden;
      haptics.selection();
      update.mutate(
        { [badge.key]: nextHidden },
        {
          onError: (mutationError) => {
            haptics.error();
            setError(mutationError.message);
          },
        },
      );
    },
    [settings, update],
  );

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <ScreenHeader title="Rozetlerim" />

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : isError ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={32} color={theme.colors.danger} />
          <AppText variant="body" color="danger">
            Rozet bilgileri yüklenemedi.
          </AppText>
        </View>
      ) : (
        <View style={styles.container}>
          {error ? (
            <View
              style={[
                styles.errorBox,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  borderColor: theme.colors.danger,
                },
              ]}
            >
              <Ionicons name="alert-circle" size={16} color={theme.colors.danger} />
              <AppText variant="caption" color="danger" style={styles.flex}>
                {error}
              </AppText>
            </View>
          ) : null}

          {/* Hero Banner: Kullanıcının genel rozet özeti */}
          <Card padding={18} style={styles.heroCard}>
            <View style={styles.heroRow}>
              <View
                style={[
                  styles.heroIconBox,
                  { backgroundColor: theme.colors.primarySoft },
                ]}
              >
                <Ionicons name="ribbon" size={28} color={theme.colors.primary} />
              </View>
              <View style={styles.heroText}>
                <View style={styles.heroTitleRow}>
                  <AppText variant="title">Kazanılan Rozetler</AppText>
                  <Badge
                    label={`${earnedCount} Rozet`}
                    tone={earnedCount > 0 ? 'primary' : 'neutral'}
                  />
                </View>
                <AppText variant="caption" color="textSecondary">
                  Sahip olduğun tüm tikleri buradan yönetebilir, istediğin rozeti profilinde ve gönderilerinde tek dokunuşla gizleyip açabilirsin.
                </AppText>
              </View>
            </View>
          </Card>

          {/* Sahip olunan rozetler listesi */}
          {earnedBadges.length > 0 ? (
            <View style={styles.section}>
              <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
                AKTİF ROZETLERİN ({earnedBadges.length})
              </AppText>
              <View style={styles.cardsList}>
                {earnedBadges.map((badge) => {
                  const isHidden = Boolean(settings?.[badge.key]);
                  const isVisible = !isHidden;

                  return (
                    <Card key={badge.id} padding={16} style={styles.badgeCard}>
                      <View style={styles.badgeCardHeader}>
                        <View
                          style={[
                            styles.badgeIconBox,
                            { backgroundColor: `${badge.color}1A` },
                          ]}
                        >
                          <Ionicons name={badge.icon} size={24} color={badge.color} />
                        </View>
                        <View style={styles.badgeCardInfo}>
                          <View style={styles.badgeTitleRow}>
                            <AppText variant="bodyStrong" numberOfLines={1}>
                              {badge.label}
                            </AppText>
                            {badge.extraInfo ? (
                              <Badge label={badge.extraInfo} tone="neutral" />
                            ) : null}
                          </View>
                          <AppText variant="caption" color="textTertiary">
                            {badge.category}
                          </AppText>
                        </View>

                        {/* Modern Durum Butonu / Switch */}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${badge.label} rozetini ${isVisible ? 'gizle' : 'göster'}`}
                          disabled={update.isPending}
                          onPress={() => toggleBadge(badge)}
                          style={({ pressed }) => [
                            styles.switchButton,
                            {
                              backgroundColor: isVisible
                                ? theme.colors.primarySoft
                                : theme.colors.surfaceMuted,
                              borderColor: isVisible
                                ? theme.colors.primary
                                : theme.colors.border,
                              opacity: pressed || update.isPending ? 0.7 : 1,
                            },
                          ]}
                        >
                          <Ionicons
                            name={isVisible ? 'eye-outline' : 'eye-off-outline'}
                            size={14}
                            color={isVisible ? theme.colors.primary : theme.colors.textTertiary}
                          />
                          <AppText
                            variant="label"
                            color={isVisible ? 'primary' : 'textTertiary'}
                            style={styles.switchButtonText}
                          >
                            {isVisible ? 'Açık' : 'Gizli'}
                          </AppText>
                        </Pressable>
                      </View>

                      <AppText variant="caption" color="textSecondary" style={styles.badgeDesc}>
                        {badge.description}
                      </AppText>

                      <View
                        style={[
                          styles.statusNotice,
                          {
                            backgroundColor: isVisible
                              ? 'rgba(46, 125, 50, 0.08)'
                              : theme.colors.surfaceMuted,
                          },
                        ]}
                      >
                        <Ionicons
                          name={isVisible ? 'checkmark-circle' : 'remove-circle-outline'}
                          size={14}
                          color={isVisible ? theme.colors.success : theme.colors.textTertiary}
                        />
                        <AppText
                          variant="caption"
                          color={isVisible ? 'success' : 'textTertiary'}
                          numberOfLines={1}
                        >
                          {isVisible
                            ? 'Profilinde ve içeriklerinde herkese görünür'
                            : 'Şu anda profilinde ve içeriklerinde gizli'}
                        </AppText>
                      </View>
                    </Card>
                  );
                })}
              </View>
            </View>
          ) : (
            <Card padding={24} style={styles.emptyCard}>
              <View
                style={[
                  styles.emptyIconBox,
                  { backgroundColor: theme.colors.surfaceMuted },
                ]}
              >
                <Ionicons name="ribbon-outline" size={36} color={theme.colors.textTertiary} />
              </View>
              <AppText variant="bodyStrong" align="center">
                Henüz bir rozetin bulunmuyor
              </AppText>
              <AppText variant="caption" color="textSecondary" align="center" style={styles.emptyDesc}>
                Mavi tik, kurucu üyelik ve destekçi rozetleri kazanıldığında burada listelenir ve görünürlüklerini dilediğin gibi açıp kapatabilirsin.
              </AppText>
            </Card>
          )}

          {/* Bilgilendirme Kartı */}
          <Card padding={14} tone="muted" style={styles.infoCard}>
            <Ionicons name="information-circle-outline" size={20} color={theme.colors.primary} />
            <AppText variant="caption" color="textSecondary" style={styles.flex}>
              Rozetini kapattığında yetkilerin veya onay durumun kaybolmaz; yalnızca diğer kullanıcılara görsel olarak gösterilmez. İstediğin zaman tekrar açabilirsin.
            </AppText>
          </Card>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { gap: 18, paddingBottom: 32 },
  center: { paddingVertical: 60, alignItems: 'center', gap: 12 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  heroCard: { gap: 12 },
  heroRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  heroIconBox: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroText: { flex: 1, gap: 4 },
  heroTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  section: { gap: 8 },
  sectionTitle: { paddingHorizontal: 4, letterSpacing: 0.8 },
  cardsList: { gap: 12 },
  badgeCard: { gap: 12 },
  badgeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  badgeIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeCardInfo: { flex: 1, gap: 2 },
  badgeTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  switchButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
  },
  switchButtonText: {
    fontSize: 12,
    fontWeight: '600',
  },
  badgeDesc: { lineHeight: 18 },
  statusNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  emptyCard: { alignItems: 'center', gap: 10, paddingVertical: 32 },
  emptyIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyDesc: { maxWidth: 280, lineHeight: 18 },
  infoCard: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
