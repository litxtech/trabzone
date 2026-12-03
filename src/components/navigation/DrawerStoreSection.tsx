import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useRef } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AppText } from '@/components/ui';
import { siteBase } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

const APP_STORE_URL = 'https://apps.apple.com/tr/app/trabzone/id6825082780?l=tr';
const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.litxtech.trabzone&pcampaignid=web_share';

const SHARE_MESSAGE =
  'Trabzon ve Karadeniz artık cebinde!\n\n' +
  'Trabzone ile şehrindeki gelişmeleri takip et, paylaşım yap, yeni insanlarla ' +
  "tanış ve Karadeniz'in gündeminden haberdar ol.\n\n" +
  'Sen de Trabzone’a katıl!';

/**
 * Paylaşımda platforma uygun mağaza bağlantısı gönderilir: iOS → App Store,
 * Android → Google Play, web/diğer → site ana sayfası.
 */
const SHARE_URL = Platform.select({
  ios: APP_STORE_URL,
  android: PLAY_STORE_URL,
  default: `${siteBase()}/`,
});

/** Resmî Apple silüeti (simple-icons/apple vektörü, 24 grid). */
function AppleMark({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill={color}
        d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09z"
      />
      <Path
        fill={color}
        d="M15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
      />
    </Svg>
  );
}

/**
 * Resmî Google Play üçgeni (simple-icons/googleplay geometrisi).
 * Dört parça resmî marka renkleriyle doldurulur: sol kama mavi, üst kol
 * yeşil, sağ uç sarı, alt kol kırmızı.
 */
function PlayMark({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill="#00A0FF"
        d="M1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924z"
      />
      <Path
        fill="#00F076"
        d="m12.504 10.989 3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973z"
      />
      <Path
        fill="#FFE000"
        d="M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594z"
      />
      <Path
        fill="#FF3A44"
        d="m13.544 13.056-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z"
      />
    </Svg>
  );
}

/** Özgün paylaşım ikonu: tepsiden çıkan ok (tab ikon ailesiyle aynı çizgi dili). */
function ShareMark({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 15.4V4.2M8.3 7.6 12 3.9l3.7 3.7"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M5.8 10.4v7.6A2.6 2.6 0 0 0 8.4 20.6h7.2a2.6 2.6 0 0 0 2.6-2.6v-7.6"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

type StoreCardProps = {
  title: string;
  hint: string;
  url: string;
  logo: React.ReactNode;
  /** Logo chip zemini; marka zemininden bağımsız kalır (App Store siyah). */
  logoBackground: string;
  accessibilityLabel: string;
};

function StoreCard({
  title,
  hint,
  url,
  logo,
  logoBackground,
  accessibilityLabel,
}: StoreCardProps) {
  const { theme } = useTheme();

  const open = useCallback(() => {
    haptics.tap();
    // Mağaza bağlantıları sisteme verilir: iOS App Store uygulaması,
    // Android Play Store uygulaması açılır; web'de yeni sekme.
    void Linking.openURL(url).catch(() => undefined);
  }, [url]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={open}
      style={({ pressed }) => [
        styles.card,
        theme.shadows.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          transform: [{ scale: pressed ? 0.985 : 1 }],
          opacity: pressed ? 0.92 : 1,
        },
      ]}
    >
      <View style={[styles.logoChip, { backgroundColor: logoBackground }]}>{logo}</View>
      <View style={styles.cardText}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {hint}
        </AppText>
      </View>
      <View style={[styles.goChip, { backgroundColor: theme.colors.surfaceMuted }]}>
        <Ionicons name="open-outline" size={14} color={theme.colors.textSecondary} />
      </View>
    </Pressable>
  );
}

/**
 * Hamburger menünün en altındaki mağaza vitrini: App Store ve Google Play
 * indirme kartları + Trabzone'u arkadaşlarla paylaş kartı.
 */
export function DrawerStoreSection() {
  const { theme } = useTheme();
  // Native paylaşım sayfası açıkken ikinci bir tanesinin açılmasını engeller.
  const shareOpen = useRef(false);

  const shareApp = useCallback(() => {
    if (shareOpen.current) {
      return;
    }
    shareOpen.current = true;
    haptics.tap();
    void shareContent({
      title: "Trabzone'u paylaş",
      message: SHARE_MESSAGE,
      url: SHARE_URL,
    }).finally(() => {
      shareOpen.current = false;
    });
  }, []);

  return (
    <View style={styles.section}>
      <View style={styles.heading}>
        <AppText variant="bodyStrong">Trabzone’u Keşfet ve Paylaş</AppText>
        <AppText variant="caption" color="textSecondary">
          Trabzone’u arkadaşlarınla paylaş, uygulamamızı indir.
        </AppText>
      </View>

      <View style={styles.cards}>
        <StoreCard
          title="App Store"
          hint="iPhone için indir"
          url={APP_STORE_URL}
          logo={<AppleMark size={21} />}
          logoBackground="#000000"
          accessibilityLabel="App Store'da Trabzone — iPhone için indir"
        />
        <StoreCard
          title="Google Play"
          hint="Android için indir"
          url={PLAY_STORE_URL}
          logo={<PlayMark size={20} />}
          logoBackground="#FFFFFF"
          accessibilityLabel="Google Play'de Trabzone — Android için indir"
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Trabzone'u arkadaşlarınla paylaş"
          onPress={shareApp}
          style={({ pressed }) => [
            styles.card,
            theme.shadows.xs,
            {
              backgroundColor: theme.colors.primarySoft,
              borderColor: theme.colors.primary,
              transform: [{ scale: pressed ? 0.985 : 1 }],
              opacity: pressed ? 0.9 : 1,
            },
          ]}
        >
          <View
            style={[
              styles.logoChip,
              { backgroundColor: theme.colors.primary },
            ]}
          >
            <ShareMark size={18} color={theme.colors.onPrimary} />
          </View>
          <View style={styles.cardText}>
            <AppText variant="bodyStrong" color="primaryDeep" numberOfLines={1}>
              Trabzone’u Arkadaşlarınla Paylaş
            </AppText>
            <AppText variant="caption" color="primaryDeep" numberOfLines={1} style={styles.shareHint}>
              Daha fazla kişiyi Trabzone’a davet et.
            </AppText>
          </View>
          <Ionicons name="share-social-outline" size={16} color={theme.colors.primaryDeep} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10 },
  heading: { gap: 2, paddingHorizontal: 4 },
  cards: { gap: 8 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  logoChip: {
    width: 40,
    height: 40,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(120, 140, 180, 0.18)',
  },
  cardText: { flex: 1, gap: 1 },
  goChip: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareHint: { opacity: 0.8 },
});
