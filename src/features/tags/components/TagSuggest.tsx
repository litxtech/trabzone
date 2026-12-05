import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useTagSuggest } from '../hooks/use-tags';
import { findActiveToken, tagSlug } from '../tag-text';
import type { MentionUser, TagSummary } from '../types';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

type Props = {
  body: string;
  /** Metin içindeki imleç konumu (TextInput selection.start). */
  cursor: number;
  /** Seçilen öneri token'ı tamamlayıp sonuna boşluk koyarak döner. */
  onPick: (insert: { start: number; text: string }) => void;
  enabled?: boolean;
};

/**
 * Composer üstüne binen otomatik öneri katmanı.
 * '#': etiket önerileri + "yeni etiket oluştur" satırı.
 * '@': kullanıcı önerileri (avatar + ad + kullanıcı adı).
 */
export function TagSuggest({ body, cursor, onPick, enabled = true }: Props) {
  const { theme } = useTheme();
  // Yönetici bayrakları token türüne göre ayrı kapı: '#' önerileri
  // `module.tags`, '@' önerileri `social.mentions` ile canlı kapanır.
  const flags = useFeatureFlags().data;
  const tokenKind = useMemo(() => findActiveToken(body, cursor)?.kind ?? null, [body, cursor]);
  const kindOn =
    tokenKind === 'hashtag'
      ? flags?.['module.tags'] !== false
      : tokenKind === 'mention'
        ? flags?.['social.mentions'] !== false
        : true;
  const suggest = useTagSuggest(body, cursor, enabled && kindOn);

  const pickTag = useCallback(
    (tag: TagSummary | { slug: string; display: string }) => {
      if (!suggest.token) {
        return;
      }
      haptics.tap();
      onPick({ start: suggest.token.start, text: `#${tag.display} ` });
    },
    [onPick, suggest.token],
  );

  const pickMention = useCallback(
    (user: MentionUser) => {
      if (!suggest.token) {
        return;
      }
      haptics.tap();
      onPick({ start: suggest.token.start, text: `@${user.username} ` });
    },
    [onPick, suggest.token],
  );

  const rows = useMemo(() => {
    if (!suggest.token) {
      return null;
    }
    if (suggest.token.kind === 'hashtag') {
      const items = suggest.hashtagItems;
      const normalized =
        suggest.hashtagNormalized ?? tagSlug(suggest.token.query) ?? null;
      const exists = normalized != null && items.some((item) => item.slug === normalized);
      return (
        <>
          {items.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`#${item.display} etiketini ekle`}
              onPressIn={() => pickTag(item)}
              style={({ pressed }) => [
                styles.row,
                { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
              ]}
            >
              <View style={[styles.iconBox, { backgroundColor: theme.colors.primarySoft }]}>
                <AppText variant="label" color="primary">
                  #
                </AppText>
              </View>
              <View style={styles.rowText}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  #{item.display}
                </AppText>
                <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                  {item.usage_count} içerik
                </AppText>
              </View>
            </Pressable>
          ))}
          {normalized && !exists ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`#${suggest.token.query} yeni etiketini oluştur`}
              onPressIn={() =>
                pickTag({ slug: normalized, display: suggest.token!.query || normalized })
              }
              style={({ pressed }) => [
                styles.row,
                { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
              ]}
            >
              <View style={[styles.iconBox, { backgroundColor: theme.colors.accentSoft }]}>
                <Ionicons name="add" size={16} color={theme.colors.accent} />
              </View>
              <View style={styles.rowText}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  #{suggest.token.query}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  Yeni etiket oluştur
                </AppText>
              </View>
            </Pressable>
          ) : null}
        </>
      );
    }
    return (
      <>
        {suggest.mentionItems.map((user) => (
          <Pressable
            key={user.id}
            accessibilityRole="button"
            accessibilityLabel={`@${user.username} kullanıcısını etiketle`}
            onPressIn={() => pickMention(user)}
            style={({ pressed }) => [
              styles.row,
              { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
            ]}
          >
            <Avatar
              uri={mediaPublicUrl('avatar', user.avatar_path)}
              name={user.display_name ?? user.username}
              size={34}
              recycleKey={user.id}
            />
            <View style={styles.rowText}>
              <View style={styles.nameRow}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  {user.display_name ?? user.username}
                </AppText>
                {user.is_verified ? (
                  <VerifiedBadge name="checkmark-circle" size={13} color={theme.colors.info} />
                ) : null}
              </View>
              <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                @{user.username}
              </AppText>
            </View>
          </Pressable>
        ))}
      </>
    );
  }, [pickMention, pickTag, suggest, theme]);

  if (!suggest.token || !kindOn) {
    return null;
  }

  const empty =
    suggest.token.kind === 'hashtag'
      ? suggest.hashtagItems.length === 0 && !suggest.hashtagNormalized && !suggest.loading
      : suggest.mentionItems.length === 0 && !suggest.loading;

  return (
    <View
      style={[
        styles.panel,
        theme.shadows.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      {suggest.loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
        </View>
      ) : empty ? (
        <View style={styles.loadingRow}>
          <AppText variant="caption" color="textTertiary">
            {suggest.token.kind === 'hashtag'
              ? 'Eşleşen etiket yok — yazmaya devam edip yenisini oluşturabilirsin'
              : 'Kullanıcı bulunamadı'}
          </AppText>
        </View>
      ) : (
        // Klavye açıkken panel taşan satırlar erişilemez oluyordu; liste
        // kendi içinde kayar, dokunuşlar klavyeyi kapatmaz.
        <ScrollView
          style={styles.rowsScroll}
          keyboardShouldPersistTaps="always"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          {rows}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 6,
    overflow: 'hidden',
  },
  // Yaklaşık 5 satır görünür; fazlası panel içinde kaydırılır.
  rowsScroll: { maxHeight: 230 },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  iconBox: {
    alignItems: 'center',
    borderRadius: 9,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  rowText: { flex: 1, minWidth: 0 },
  nameRow: { alignItems: 'center', flexDirection: 'row', gap: 4 },
  loadingRow: { alignItems: 'center', paddingVertical: 12 },
});
