import Ionicons from '@expo/vector-icons/Ionicons';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar, Card, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useMyMentions, useRemoveMention } from '@/features/tags/hooks/use-tags';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';
import { formatRelativeTr } from '@/utils/date';

const TYPE_LABEL: Record<string, string> = {
  post: 'gönderi',
  post_comment: 'yorum',
  reel: 'video',
  reel_comment: 'video yorumu',
  story: 'hikâye',
};

/** Seni içeriklerinde etiketleyenler; etiketi tek dokunuşla kaldırabilirsin. */
export default function MentionsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const mentions = useMyMentions();
  const removeMention = useRemoveMention();
  const mentionsOn = useFeature('social.mentions');

  const items = mentions.data ?? [];

  const remove = (id: string) => {
    Alert.alert('Etiketi kaldır', 'Bu içerikteki @etiketin kaldırılacak.', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Kaldır',
        style: 'destructive',
        onPress: () => {
          haptics.tap();
          removeMention.mutate(id);
        },
      },
    ]);
  };

  if (!mentionsOn) {
    return <FeatureDisabled title="Etiketler" />;
  }

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <ScreenHeader
        title="Etiketler"
        subtitle="Seni etiketleyen içerikler"
        onBack={() => router.back()}
      />

      {mentions.isLoading ? (
        <View style={styles.skeleton}>
          <Skeleton height={72} radius={16} />
          <Skeleton height={72} radius={16} />
          <Skeleton height={72} radius={16} />
        </View>
      ) : items.length === 0 ? (
        <Card style={styles.empty}>
          <Ionicons name="at-outline" size={26} color={theme.colors.textSecondary} />
          <AppText variant="bodyStrong">Henüz etiketlenmedin</AppText>
          <AppText variant="caption" color="textTertiary" align="center">
            Birisi seni gönderide, yorumda veya hikâyede @ ile etiketlediğinde burada
            görünür. Kimlerin etiketleyebileceğini Gizlilik ayarından seçebilirsin.
          </AppText>
        </Card>
      ) : (
        items.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={`@${item.author_username} tarafından etiketlendiğin içeriği aç`}
            disabled={!item.route}
            onPress={() => {
              if (!item.route) {
                return;
              }
              haptics.tap();
              router.push(item.route as never);
            }}
            style={({ pressed }) => [styles.row, { opacity: pressed ? 0.8 : 1 }]}
          >
            <Avatar
              uri={mediaPublicUrl('avatar', item.author_avatar_path)}
              name={item.author_username}
              size={42}
            />
            <View style={styles.rowText}>
              <AppText variant="bodyStrong" numberOfLines={1}>
                @{item.author_username}
              </AppText>
              <AppText variant="caption" color="textTertiary" numberOfLines={2}>
                {TYPE_LABEL[item.content_type] ?? 'içerik'} içinde etiketledi
                {item.snippet ? ` · "${item.snippet}"` : ''}
                {` · ${formatRelativeTr(item.created_at)}`}
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Etiketi kaldır"
              hitSlop={8}
              onPress={() => remove(item.id)}
              style={({ pressed }) => [
                styles.removeBtn,
                {
                  backgroundColor: theme.colors.dangerSoft,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons name="close" size={14} color={theme.colors.danger} />
            </Pressable>
          </Pressable>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  skeleton: { gap: 12, paddingTop: 8 },
  empty: { alignItems: 'center', gap: 10, marginTop: 20 },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 11,
  },
  rowText: { flex: 1, minWidth: 0 },
  removeBtn: {
    alignItems: 'center',
    borderRadius: 12,
    height: 26,
    justifyContent: 'center',
    width: 26,
  },
});
