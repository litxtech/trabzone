import { useMemo } from 'react';
import { StyleSheet, Text, type TextStyle } from 'react-native';

import { tokenizeTaggedText } from '@/features/tags/tag-text';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import { openSafeLink, tokenizeComment } from '../links';

type Props = {
  body: string;
  /** Yorum sahibi kendi metnini düzenlerken bağlantı açılmasın. */
  interactive?: boolean;
  muted?: boolean;
  style?: TextStyle;
  /**
   * Bağlantı dokunuşu; verilmezse güvenli varsayılan açıcı kullanılır.
   * Yorum kartı açıkken tarayıcı Modal'ı çakıştığı için CommentsSheet
   * kendi "önce kapat, sonra aç" akışını buradan verir.
   */
  onPressLink?: (href: string) => void;
};

/**
 * Yorum metnini güvenli biçimde işler:
 * - Yalnızca http(s) adresleri tıklanabilir.
 * - Uzun adresler zero-width space ile satır sonundan bölünür; kart taşmaz.
 * - Etiket metni orijinal adrestir; kopyalanan değer bozulmaz.
 */
export function RichCommentText({
  body,
  interactive = true,
  muted,
  style,
  onPressLink,
}: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  const tokens = useMemo(() => tokenizeComment(body), [body]);

  return (
    <Text
      style={[
        styles.text,
        { color: muted ? theme.colors.textSecondary : theme.colors.text },
        style,
      ]}
      accessibilityLabel={body}
    >
      {tokens.map((token, index) => {
        if (token.type === 'text') {
          return (
            <Text key={`t-${index}`}>
              {tokenizeTaggedText(token.value).map((segment, sub) => {
                if (segment.kind === 'hashtag') {
                  return (
                    <Text
                      key={`s-${index}-${sub}`}
                      accessibilityRole="link"
                      onPress={
                        interactive
                          ? () => {
                              haptics.tap();
                              router.push(`/tag/${segment.slug}` as never);
                            }
                          : undefined
                      }
                      style={{ color: theme.colors.primary }}
                    >
                      {segment.text}
                    </Text>
                  );
                }
                if (segment.kind === 'mention') {
                  return (
                    <Text
                      key={`s-${index}-${sub}`}
                      accessibilityRole="link"
                      onPress={
                        interactive
                          ? () => {
                              haptics.tap();
                              router.push(`/profile/${segment.username}` as never);
                            }
                          : undefined
                      }
                      style={{ color: theme.colors.primary, fontWeight: '600' }}
                    >
                      {segment.text}
                    </Text>
                  );
                }
                if (segment.kind === 'public_id') {
                  return (
                    <Text
                      key={`p-${index}-${sub}`}
                      accessibilityRole="link"
                      onPress={
                        interactive
                          ? () => {
                              haptics.tap();
                              router.push(`/profile/${segment.publicId}` as never);
                            }
                          : undefined
                      }
                      style={{ color: theme.colors.primary, fontWeight: '600' }}
                    >
                      {segment.text}
                    </Text>
                  );
                }
                return <Text key={`s-${index}-${sub}`}>{segment.text}</Text>;
              })}
            </Text>
          );
        }
        return (
          <Text
            key={`l-${index}`}
            suppressHighlighting
            onPress={
              interactive
                ? () => {
                    if (onPressLink) {
                      onPressLink(token.href);
                    } else {
                      void openSafeLink(token.href);
                    }
                  }
                : undefined
            }
            style={[styles.link, { color: theme.colors.primaryDeep }]}
          >
            {token.value.replaceAll('/', '/\u200B')}
          </Text>
        );
      })}
    </Text>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: 14.5, lineHeight: 20.5, flexShrink: 1 },
  link: { textDecorationLine: 'underline' },
});
