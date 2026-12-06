import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { pickMedia } from '@/features/media/media-picker';
import { SafetySheet } from '@/features/safety/components/SafetySheet';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

type Props = {
  visible: boolean;
  onClose: () => void;
};

type ActionKey =
  | 'post'
  | 'activity'
  | 'live'
  | 'photo'
  | 'video'
  | 'reel'
  | 'story'
  | 'listing'
  | 'poll'
  | 'caps';

/** Üstteki iki büyük gradient kart. */
const HERO_ACTIONS: {
  key: ActionKey;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle: string;
}[] = [
  {
    key: 'post',
    icon: 'create-outline',
    title: 'Gönderi',
    subtitle: 'Metin · foto · video',
  },
  {
    key: 'activity',
    icon: 'location',
    title: 'Ben Buradayım',
    subtitle: 'Mekân + aktivite',
  },
];

/** Alttaki kompakt ikon ızgarası; her aksiyonun kendi ton rengi var. */
const TILE_ACTIONS: {
  key: ActionKey;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  tone: string;
}[] = [
  { key: 'photo', icon: 'images-outline', title: 'Fotoğraf', tone: '#3B82F6' },
  { key: 'video', icon: 'videocam-outline', title: 'Video', tone: '#8B5CF6' },
  { key: 'reel', icon: 'play-circle-outline', title: 'Reels', tone: '#EC4899' },
  { key: 'story', icon: 'aperture-outline', title: 'Hikâye', tone: '#F59E0B' },
  { key: 'live', icon: 'radio-outline', title: 'Anlık Haber', tone: '#EF4444' },
  { key: 'poll', icon: 'stats-chart-outline', title: 'Anket', tone: '#0EA5E9' },
  { key: 'listing', icon: 'storefront-outline', title: 'İlan', tone: '#10B981' },
  { key: 'caps', icon: 'happy-outline', title: 'Caps', tone: '#F97316' },
];

export function ShareSheet({ visible, onClose }: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  // Yönetici panelindeki `share.*` bayrakları aksiyonları canlı gizler.
  const flags = useFeatureFlags().data;
  const enabled = useCallback(
    (key: ActionKey) => flags?.[`share.${key}`] !== false,
    [flags],
  );
  const heroActions = HERO_ACTIONS.filter((action) => enabled(action.key));
  const tileActions = TILE_ACTIONS.filter((action) => enabled(action.key));

  const openComposerFromLibrary = useCallback(
    async (kind: 'image' | 'video') => {
      const picked = await pickMedia({
        source: 'library',
        kind,
        multiple: kind === 'image',
        limit: 10,
      });
      const params: Record<string, string> = { media: kind };
      if (picked && picked.length > 0) {
        params.draft = JSON.stringify(
          picked.map((asset) => ({
            uri: asset.uri,
            mediaType: asset.mediaType,
            mimeType: asset.mimeType,
            fileName: asset.fileName,
            // Süre ve boyut bilgisi taşınmazsa paylaşım ekranı bunları native
            // taraftan yeniden okumak zorunda kalıyor; bu da videoda ekstra
            // bekleme ve çökme riski demek.
            durationMs: asset.durationMs,
            width: asset.width,
            height: asset.height,
            fileSize: asset.fileSize,
          })),
        );
      }
      router.push({ pathname: '/compose/post', params } as never);
    },
    [router],
  );

  const go = useCallback(
    (key: ActionKey) => {
      haptics.tap();
      onClose();
      if (key === 'photo' || key === 'video') {
        // Modal kapanmadan galeriyi acmak iOS'ta cakismaya yol acar; bekleme
        // sadece kapanis karesi icin, kullaniciyi bekletmeyecek kadar kisa.
        setTimeout(() => void openComposerFromLibrary(key === 'photo' ? 'image' : 'video'), 140);
        return;
      }
      const routes: Record<
        'post' | 'activity' | 'live' | 'reel' | 'story' | 'listing' | 'poll' | 'caps',
        string
      > = {
        post: '/compose/post',
        activity: '/checkin',
        live: '/compose/live-news',
        reel: '/compose/reel',
        story: '/compose/story-camera',
        listing: '/marketplace/create',
        poll: '/polls/compose',
        caps: '/caps/create',
      };
      // Modal kapanmadan yeni ekrani itmek iOS'ta cakismaya yol acar.
      setTimeout(() => router.push(routes[key] as never), 140);
    },
    [onClose, openComposerFromLibrary, router],
  );

  return (
    <SafetySheet
      visible={visible}
      onClose={onClose}
      title="Ne paylaşmak istersin?"
      subtitle="Trabzone'da paylaşım birkaç saniye sürer"
      scrollable={false}
    >
      {/* Öne çıkan iki aksiyon: tam genişlikli gradient kartlar */}
      <View style={styles.heroRow}>
        {heroActions.map((action) => (
          <Pressable
            key={action.key}
            accessibilityRole="button"
            accessibilityLabel={action.title}
            onPress={() => go(action.key)}
            style={({ pressed }) => [
              styles.heroCard,
              {
                backgroundColor:
                  action.key === 'activity' ? theme.colors.primaryDeep : theme.colors.primary,
                borderRadius: theme.radius.lg,
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <View style={styles.heroIconWrap}>
              <Ionicons name={action.icon} size={20} color={theme.colors.primary} />
            </View>
            <AppText variant="bodyStrong" style={{ color: theme.colors.onPrimary }}>
              {action.title}
            </AppText>
            <AppText variant="caption" style={{ color: theme.colors.onPrimary, opacity: 0.8 }}>
              {action.subtitle}
            </AppText>
          </Pressable>
        ))}
      </View>

      {/* Kompakt aksiyon ızgarası */}
      <View style={styles.tileGrid}>
        {tileActions.map((action) => (
          <Pressable
            key={action.key}
            accessibilityRole="button"
            accessibilityLabel={action.title}
            onPress={() => go(action.key)}
            style={({ pressed }) => [
              styles.tile,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                borderRadius: theme.radius.md,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <View
              style={[
                styles.tileIcon,
                { backgroundColor: `${action.tone}1A` },
              ]}
            >
              <Ionicons name={action.icon} size={19} color={action.tone} />
            </View>
            <AppText variant="caption" numberOfLines={1} style={styles.tileLabel}>
              {action.title}
            </AppText>
          </Pressable>
        ))}
      </View>
    </SafetySheet>
  );
}

const styles = StyleSheet.create({
  heroRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  heroCard: { flex: 1, padding: 14, gap: 8 },
  heroIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexBasis: '31%',
    flexGrow: 1,
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 6,
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tileIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileLabel: { fontWeight: '600' },
});
