import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import { useMediaTagPoints } from '../hooks/use-tags';
import type { MediaTagPoint } from '../types';

type Size = { width: number; height: number };

/**
 * Gönderi medyası üzerinde kişi etiket noktaları. Koordinatlar 0–1
 * normalize edilmiş; kap ölçüsüyle çarpılarak çözünürlükten bağımsız
 * yerleştirilir. Nokta yoksa hiçbir şey çizilmez ve dokunuş alttaki
 * medyaya geçer.
 */
export function MediaTagDots({ mediaId }: { mediaId: string }) {
  const { theme } = useTheme();
  const router = useRouter();
  // `social.mentions` kapanınca noktalar ve sorgusu anında kesilir.
  const mentionsOn = useFeature('social.mentions');
  const points = useMediaTagPoints(mediaId, mentionsOn);
  const [size, setSize] = useState<Size | null>(null);

  const items = mentionsOn ? (points.data ?? []) : [];

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setSize((prev) => (prev?.width === width && prev.height === height ? prev : { width, height }));
    }
  };

  return (
    <View
      pointerEvents={items.length > 0 ? 'box-none' : 'none'}
      onLayout={onLayout}
      style={StyleSheet.absoluteFill}
    >
      {size
        ? items.map((point) => (
            <TagDot
              key={point.id}
              point={point}
              left={point.x * size.width}
              top={point.y * size.height}
              onOpen={() => {
                haptics.tap();
                router.push(`/profile/${point.username}` as never);
              }}
              accent={theme.colors.primary}
            />
          ))
        : null}
    </View>
  );
}

function TagDot({
  point,
  left,
  top,
  onOpen,
  accent,
}: {
  point: MediaTagPoint;
  left: number;
  top: number;
  onOpen: () => void;
  accent: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${point.display_name ?? point.username} etiketini aç`}
      onPress={onOpen}
      hitSlop={10}
      style={({ pressed }) => [
        styles.dot,
        {
          left: Math.max(0, left - 14),
          top: Math.max(0, top - 14),
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <View style={[styles.avatarRing, { borderColor: accent }]}>
        <Avatar
          uri={mediaPublicUrl('avatar', point.avatar_path)}
          name={point.display_name ?? point.username}
          size={22}
        />
      </View>
      <View style={styles.pill}>
        <AppText variant="caption" color="#FFFFFF" numberOfLines={1}>
          @{point.username}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dot: { alignItems: 'center', gap: 2, position: 'absolute' },
  avatarRing: {
    borderRadius: 15,
    borderWidth: 2,
    overflow: 'hidden',
  },
  pill: {
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 8,
    maxWidth: 110,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
});
