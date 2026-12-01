import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Skeleton } from '@/components/ui';
import { openSafeLink } from '@/features/comments/links';
import { useTheme } from '@/theme/ThemeProvider';

import { hostOf, useLinkPreview } from '../link-preview';

type Props = {
  /** Yorum metnindeki ilk bağlantı (normalize edilmiş mutlak adres). */
  href: string;
  /**
   * Bağlantı açma isteği. Yorum kartı açıkken uygulama içi tarayıcı Modal'ı
   * üstüne binemediği için CommentsSheet kendi kapat-sonra-aç akışını verir.
   */
  onOpen?: (href: string) => void;
};

/**
 * Yorum altındaki bağlantı önizleme kartı. Open Graph verisi `link-preview`
 * fonksiyonundan gelir; veri yoksa/başarısızsa yalnızca alan adı gösterilir,
 * kart her durumda bağlantıyı açma görevi görür.
 */
export function CommentLinkPreview({ href, onOpen }: Props) {
  const { theme } = useTheme();
  const { data, isLoading } = useLinkPreview(href);

  const domain = data?.domain ?? hostOf(href);
  const siteName = data?.siteName?.trim();
  const title = data?.title?.trim();
  const description = data?.description?.trim();
  const image = data?.image ?? null;

  const open = () => {
    if (onOpen) {
      onOpen(href);
      return;
    }
    void openSafeLink(href);
  };

  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={`${title || domain} bağlantısını aç`}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      {isLoading ? (
        <View style={styles.loading}>
          <Skeleton width="100%" height={92} radius={0} />
          <View style={styles.loadingBody}>
            <Skeleton width="55%" height={11} />
            <Skeleton width="88%" height={13} />
            <Skeleton width="70%" height={11} />
          </View>
        </View>
      ) : (
        <>
          {image ? (
            <Image
              source={{ uri: image }}
              style={styles.image}
              contentFit="cover"
              transition={160}
              cachePolicy="memory-disk"
            />
          ) : null}
          <View style={styles.body}>
            <View style={styles.domainRow}>
              <Ionicons name="link-outline" size={11} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textTertiary" numberOfLines={1} style={styles.flex}>
                {siteName || domain}
              </AppText>
              <Ionicons name="open-outline" size={12} color={theme.colors.textTertiary} />
            </View>
            {title ? (
              <AppText variant="bodyStrong" numberOfLines={2} style={styles.title}>
                {title}
              </AppText>
            ) : null}
            {description ? (
              <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                {description}
              </AppText>
            ) : !title ? (
              <AppText variant="caption" color="primaryDeep">
                Bağlantıyı aç
              </AppText>
            ) : null}
          </View>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    overflow: 'hidden',
  },
  image: { width: '100%', height: 128 },
  body: { paddingHorizontal: 11, paddingVertical: 9, gap: 2 },
  domainRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { fontSize: 13.5, marginTop: 2 },
  flex: { flex: 1 },
  loading: { padding: 10, gap: 9 },
  loadingBody: { gap: 8 },
});
