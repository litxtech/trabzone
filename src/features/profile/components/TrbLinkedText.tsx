import { Text } from 'react-native';

import { AppText, type AppTextProps } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import { tokenizePublicIds } from '../utils/public-id-text';

type Props = AppTextProps & {
  text: string;
  /** Kimlik bağlantısının rengi; varsayılan tema primary. */
  linkColor?: string;
};

/**
 * Düz metni TRB-… kimlik bağlantılarıyla işler.
 * Mesaj balonları gibi yalnızca kimlik bağlantısı istenen yüzeyler için;
 * hashtag/mention içeren metinlerde TaggedText/RichCommentText kullanılır.
 */
export function TrbLinkedText({ text, linkColor, ...rest }: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  const segments = tokenizePublicIds(text);
  const accent = linkColor ?? theme.colors.primary;

  return (
    <AppText {...rest}>
      {segments.map((segment, index) => {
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
    </AppText>
  );
}
