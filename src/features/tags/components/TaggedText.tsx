import { useRouter } from '@/utils/router';
import { Text } from 'react-native';

import { AppText, type AppTextProps } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { tokenizeTaggedText } from '../tag-text';

type Props = AppTextProps & {
  body: string;
  /** Dokunulabilir bağlantı rengi; varsayılan tema primary. */
  linkColor?: string;
};

/**
 * Gönderi/yorum metnini '#' ve '@' bağlantılarıyla işler.
 * Parçalama kuralları sunucu tarafıyla birebir aynıdır (tag-text.ts).
 */
export function TaggedText({ body, linkColor, children, ...rest }: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  // `module.tags` kapalıyken '#' parçaları bağlantı olmadan düz metin kalır.
  const tagsOn = useFeature('module.tags');
  const segments = tokenizeTaggedText(body);
  const accent = linkColor ?? theme.colors.primary;

  return (
    <AppText {...rest}>
      {segments.map((segment, index) => {
        if (segment.kind === 'hashtag' && tagsOn) {
          return (
            <Text
              key={`h-${index}`}
              accessibilityRole="link"
              onPress={() => {
                haptics.tap();
                router.push(`/tag/${segment.slug}` as never);
              }}
              style={{ color: accent }}
            >
              {segment.text}
            </Text>
          );
        }
        if (segment.kind === 'mention') {
          return (
            <Text
              key={`m-${index}`}
              accessibilityRole="link"
              onPress={() => {
                haptics.tap();
                router.push(`/profile/${segment.username}` as never);
              }}
              style={{ color: accent, fontWeight: '600' }}
            >
              {segment.text}
            </Text>
          );
        }
        if (segment.kind === 'public_id') {
          return (
            <Text
              key={`p-${index}`}
              accessibilityRole="link"
              onPress={() => {
                haptics.tap();
                router.push(`/profile/${segment.publicId}` as never);
              }}
              style={{ color: accent, fontWeight: '600' }}
            >
              {segment.text}
            </Text>
          );
        }
        return <Text key={`t-${index}`}>{segment.text}</Text>;
      })}
      {children}
    </AppText>
  );
}
