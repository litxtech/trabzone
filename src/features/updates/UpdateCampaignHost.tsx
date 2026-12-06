import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect } from 'react';
import {
  AppState,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';

import { AppText, Button } from '@/components/ui';
import { APP_STORE_URL, PLAY_STORE_URL } from '@/features/navigation/drawer-menu';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import {
  useActiveUpdateCampaign,
  useDismissUpdateCampaign,
  usePostponeUpdateCampaign,
} from './use-updates';
import { getCurrentAppVersion } from './version-utils';

/**
 * Merkezi Yönetilen Şeffaf Glassmorphism Güncelleme Kartı Host'u.
 * AppLayout içine yerleştirilir, şartlar oluştuğunda yumuşak animasyonla açılır.
 */
export function UpdateCampaignHost() {
  const { data: campaign, refetch } = useActiveUpdateCampaign();
  const dismissMutation = useDismissUpdateCampaign();
  const postponeMutation = usePostponeUpdateCampaign();
  const { theme, scheme } = useTheme();

  // Uygulama ön plana geldiğinde durumu tazele (yarış koşullarını engellemek için hafif aralık)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refetch();
      }
    });
    return () => sub.remove();
  }, [refetch]);

  const onUpdate = useCallback(async () => {
    if (!campaign) return;
    haptics.selection();

    let targetUrl: string | null = null;
    if (Platform.OS === 'ios') {
      targetUrl = campaign.ios_url || APP_STORE_URL;
    } else if (Platform.OS === 'android') {
      targetUrl = campaign.android_url || PLAY_STORE_URL;
    } else {
      targetUrl = campaign.ios_url || campaign.android_url || APP_STORE_URL;
    }

    if (targetUrl) {
      try {
        const canOpen = await Linking.canOpenURL(targetUrl);
        if (canOpen) {
          await Linking.openURL(targetUrl);
        } else {
          await Linking.openURL(Platform.OS === 'ios' ? APP_STORE_URL : PLAY_STORE_URL);
        }
      } catch {
        // Hata durumunda mağazaya normal yönlendirmeyi dene
        void Linking.openURL(Platform.OS === 'ios' ? APP_STORE_URL : PLAY_STORE_URL);
      }
    }
  }, [campaign]);

  const onDismiss = useCallback(() => {
    if (!campaign || campaign.is_forced) return;
    haptics.tap();
    dismissMutation.mutate(campaign.id);
  }, [campaign, dismissMutation]);

  const onPostpone = useCallback(() => {
    if (!campaign || campaign.is_forced) return;
    haptics.tap();
    postponeMutation.mutate({
      campaignId: campaign.id,
      postponeHours: campaign.postpone_hours || 24,
    });
  }, [campaign, postponeMutation]);

  if (!campaign) {
    return null;
  }

  const isDark = scheme === 'dark';
  const currentVer = getCurrentAppVersion();

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => {
        if (!campaign.is_forced) {
          onPostpone();
        }
      }}
    >
      <Animated.View
        entering={FadeIn.duration(240)}
        exiting={FadeOut.duration(180)}
        style={styles.backdrop}
      >
        {/* Yarı saydam arka plan: Mevcut ekran arkadan görünmeye devam eder */}
        <BlurView
          intensity={Platform.OS === 'ios' ? 45 : 30}
          tint={isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: isDark ? 'rgba(7, 11, 22, 0.65)' : 'rgba(240, 244, 252, 0.60)',
            },
          ]}
        />

        {/* Modal Kartı */}
        <Animated.View
          entering={FadeInDown.springify().damping(18).stiffness(160)}
          style={[
            styles.cardWrapper,
            {
              borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(11, 40, 80, 0.12)',
            },
          ]}
        >
          {/* Glassmorphism Gövde */}
          <BlurView
            intensity={Platform.OS === 'ios' ? 75 : 50}
            tint={isDark ? 'dark' : 'default'}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={
              isDark
                ? ['rgba(30, 41, 67, 0.85)', 'rgba(15, 23, 42, 0.92)']
                : ['rgba(255, 255, 255, 0.96)', 'rgba(242, 246, 255, 0.93)']
            }
            style={StyleSheet.absoluteFill}
          />

          {/* Aurora aksan şeridi */}
          <LinearGradient
            colors={[theme.colors.primaryDeep, theme.colors.primary, theme.colors.accentBright]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.accentBar}
          />

          {/* Kart İçeriği */}
          <View style={styles.cardContent}>
            {/* Üst Kapat Butonu (Zorunlu değilse) */}
            {!campaign.is_forced ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kapat"
                onPress={onDismiss}
                hitSlop={12}
                style={({ pressed }) => [
                  styles.closeButton,
                  {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.08)'
                      : 'rgba(0, 0, 0, 0.05)',
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons
                  name="close"
                  size={18}
                  color={isDark ? '#cbd5e1' : '#475569'}
                />
              </Pressable>
            ) : null}

            {/* İsteğe Bağlı Görsel */}
            {campaign.image_url ? (
              <View style={styles.imageContainer}>
                <Image
                  source={{ uri: campaign.image_url }}
                  style={styles.bannerImage}
                  resizeMode="cover"
                />
              </View>
            ) : (
              <LinearGradient
                colors={[theme.colors.primaryDeep, theme.colors.primary]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.iconPill}
              >
                <Ionicons name="rocket" size={24} color="#FFFFFF" />
              </LinearGradient>
            )}

            {/* Başlık ve Sürüm Rozeti */}
            <View style={styles.headerRow}>
              <View style={styles.titleWrap}>
                <AppText variant="h2" style={styles.titleText}>
                  {campaign.title}
                </AppText>
                <View style={styles.versionRow}>
                  <View
                    style={[
                      styles.versionBadge,
                      {
                        backgroundColor: isDark
                          ? 'rgba(59, 130, 246, 0.18)'
                          : 'rgba(59, 130, 246, 0.12)',
                        borderColor: isDark
                          ? 'rgba(59, 130, 246, 0.35)'
                          : 'rgba(59, 130, 246, 0.25)',
                      },
                    ]}
                  >
                    <Ionicons name="arrow-up-circle" size={13} color={theme.colors.primary} />
                    <AppText variant="caption" color="primary" style={styles.versionText}>
                      {campaign.target_version}
                    </AppText>
                  </View>
                  <AppText variant="caption" color="textTertiary">
                    Mevcut: {currentVer}
                  </AppText>
                </View>
              </View>
            </View>

            {/* Açıklama */}
            <AppText variant="body" color="textSecondary" style={styles.descriptionText}>
              {campaign.description}
            </AppText>

            {/* Zorunlu Güncelleme Bilgi Notu */}
            {campaign.is_forced ? (
              <View
                style={[
                  styles.forcedNotice,
                  {
                    backgroundColor: isDark
                      ? 'rgba(239, 68, 68, 0.12)'
                      : 'rgba(239, 68, 68, 0.08)',
                    borderColor: isDark
                      ? 'rgba(239, 68, 68, 0.28)'
                      : 'rgba(239, 68, 68, 0.20)',
                  },
                ]}
              >
                <Ionicons name="alert-circle-outline" size={16} color={theme.colors.danger} />
                <AppText variant="caption" color="danger" style={styles.forcedNoticeText}>
                  Uygulamayı kullanmaya devam edebilmek için bu güncelleme gereklidir.
                </AppText>
              </View>
            ) : null}

            {/* Butonlar */}
            <View style={styles.actions}>
              {/* Güncelle Butonu */}
              <Button
                label={campaign.action_label || 'Güncelle'}
                variant="primary"
                size="lg"
                onPress={onUpdate}
                style={styles.actionBtn}
              />

              {/* Daha Sonra & Kapat Seçenekleri (Zorunlu değilse) */}
              {!campaign.is_forced ? (
                <View style={styles.secondaryActionsRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Daha Sonra"
                    onPress={onPostpone}
                    style={({ pressed }) => [
                      styles.secondaryBtn,
                      { opacity: pressed ? 0.6 : 1 },
                    ]}
                  >
                    <AppText variant="bodyStrong" color="primary">
                      Daha Sonra
                    </AppText>
                  </Pressable>

                  <View style={[styles.actionDivider, { backgroundColor: theme.colors.divider }]} />

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Bir daha gösterme"
                    onPress={onDismiss}
                    style={({ pressed }) => [
                      styles.secondaryBtn,
                      { opacity: pressed ? 0.6 : 1 },
                    ]}
                  >
                    <AppText variant="caption" color="textTertiary">
                      Bu sürümü gizle
                    </AppText>
                  </Pressable>
                </View>
              ) : null}
            </View>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  cardWrapper: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: 1.5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.35,
    shadowRadius: 32,
    elevation: 20,
  },
  accentBar: {
    height: 5,
    width: '100%',
  },
  cardContent: {
    padding: 24,
    paddingTop: 20,
    gap: 16,
  },
  closeButton: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  imageContainer: {
    width: '100%',
    height: 140,
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 4,
  },
  bannerImage: {
    width: '100%',
    height: '100%',
  },
  iconPill: {
    width: 52,
    height: 52,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  headerRow: {
    gap: 4,
  },
  titleWrap: {
    gap: 6,
  },
  titleText: {
    fontSize: 22,
    lineHeight: 28,
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  versionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  versionText: {
    fontWeight: '700',
  },
  descriptionText: {
    lineHeight: 22,
  },
  forcedNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  forcedNoticeText: {
    flex: 1,
    lineHeight: 16,
  },
  actions: {
    marginTop: 6,
    gap: 12,
  },
  actionBtn: {
    width: '100%',
  },
  secondaryActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: 4,
  },
  secondaryBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  actionDivider: {
    width: 1,
    height: 16,
  },
});
