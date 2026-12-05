import { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';

/** Sürüklenebilir metin katmanı modeli (hikâye). */
export type OverlayText = {
  text: string;
  x: number;
  y: number;
  /** Metin rengi; yoksa beyaz. */
  color?: string | null;
  /** Arkaplan balonu; yoksa yalnızca gölge. */
  bg?: boolean | null;
};

/**
 * Medya üstü sürüklenebilir metin katmanı (hikâye).
 *
 * Konum kapsayıcı kutuya göre 0..1 normalize saklanır; izleyicide aynı
 * oranlarla yerleştirildiği için farklı ekran boyutlarında bozulmaz.
 * Sürükleme PanResponder ile yapılır; dokunma düzenleme moduna alır.
 */
export function DraggableOverlayText({
  overlay,
  boxRef,
  onMove,
  onTap,
}: {
  overlay: OverlayText;
  boxRef: React.RefObject<{ w: number; h: number }>;
  onMove: (next: { x: number; y: number }) => void;
  onTap: () => void;
}) {
  const start = useRef({ x: overlay.x, y: overlay.y });
  const movedRef = useRef(false);

  const pan = useMemo(
    () =>
      // Jest callback'leri render sonrasında çalışır; overlay değeri grant'te
      // ref üzerinden okunur.
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          start.current = { x: overlay.x, y: overlay.y };
          movedRef.current = false;
        },
        onPanResponderMove: (_event, gesture) => {
          const box = boxRef.current;
          if (!box.w || !box.h) {
            return;
          }
          movedRef.current = true;
          onMove({
            x: Math.min(0.96, Math.max(0.04, start.current.x + gesture.dx / box.w)),
            y: Math.min(0.96, Math.max(0.04, start.current.y + gesture.dy / box.h)),
          });
        },
        onPanResponderRelease: () => {
          if (!movedRef.current) {
            onTap();
          }
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- overlay anlık değer grant'te okunur
    [boxRef, onMove, onTap],
  );

  return (
    <View
      {...pan.panHandlers}
      style={[
        styles.overlayText,
        {
          left: `${overlay.x * 100}%`,
          top: `${overlay.y * 100}%`,
          backgroundColor: overlay.bg === false ? 'transparent' : 'rgba(9,14,28,0.45)',
        },
      ]}
    >
      <AppText
        variant="h3"
        color={overlay.color ?? '#FFFFFF'}
        align="center"
        numberOfLines={4}
        style={styles.overlayTextContent}
      >
        {overlay.text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  overlayText: {
    position: 'absolute',
    transform: [{ translateX: '-50%' }, { translateY: '-50%' }],
    maxWidth: '80%',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(9,14,28,0.35)',
  },
  overlayTextContent: {
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowRadius: 8,
  },
});
