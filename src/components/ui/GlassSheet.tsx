import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurView } from 'expo-blur';
import type { ReactNode } from 'react';
import { Keyboard, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardBottomInset } from '@/providers/keyboard';
import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './AppText';

export type GlassSheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  /** 'none' verilirse panel animasyonsuz anında açılır (titreme olmaz). */
  animationType?: 'slide' | 'fade' | 'none';
};

/**
 * Yarı saydam "cam" alt panel. SelectSheet'in opak yüzeyi yerine temadaki
 * glass/glassBorder token'ları + iOS'ta gerçek blur ile çizilir; modern ve
 * içeriği bastırmayan bir görünüm verir.
 */
export function GlassSheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  animationType = 'slide',
}: GlassSheetProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const blurTint = theme.scheme === 'dark' ? 'dark' : 'light';
  // Modal ayrı pencerede açıldığı için klavye paneli itmez; kök kapsayıcıda
  // ayrılan boşluk tüm paneli (başlık + alt eylem çubuğu dahil) klavyenin
  // üstüne taşır.
  const keyboardInset = useKeyboardBottomInset();

  const close = () => {
    Keyboard.dismiss();
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={animationType}
      onRequestClose={close}
      statusBarTranslucent
    >
      <Animated.View style={[styles.root, keyboardInset]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Pencereyi kapat"
          style={[styles.backdrop, { backgroundColor: theme.colors.overlay }]}
          onPress={close}
        />
        <View
          style={[
            styles.sheet,
            theme.shadows.card,
            {
              borderTopLeftRadius: theme.radius.xl,
              borderTopRightRadius: theme.radius.xl,
              borderColor: theme.colors.glassBorder,
              paddingBottom: insets.bottom + 14,
            },
          ]}
        >
          {/* Cam zemini kendi katmanında tutulur; içerik net kalır. */}
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {Platform.OS === 'ios' ? (
              <BlurView intensity={55} tint={blurTint} style={StyleSheet.absoluteFill} />
            ) : null}
            <View
              style={[
                StyleSheet.absoluteFill,
                styles.sheetBg,
                {
                  backgroundColor: theme.colors.glass,
                  borderTopLeftRadius: theme.radius.xl,
                  borderTopRightRadius: theme.radius.xl,
                },
              ]}
            />
            <View
              style={[
                styles.highlight,
                {
                  backgroundColor: theme.colors.glassHighlight,
                  borderTopLeftRadius: theme.radius.xl,
                  borderTopRightRadius: theme.radius.xl,
                },
              ]}
            />
          </View>

          <View style={[styles.grabber, { backgroundColor: theme.colors.borderStrong }]} />
          {title ? (
            <View style={styles.head}>
              <View style={styles.headText}>
                <AppText variant="h3">{title}</AppText>
                {subtitle ? (
                  <AppText variant="caption" color="textTertiary">
                    {subtitle}
                  </AppText>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kapat"
                hitSlop={10}
                onPress={close}
              >
                <Ionicons name="close" size={22} color={theme.colors.textSecondary} />
              </Pressable>
            </View>
          ) : null}
          {children}
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  sheet: {
    maxHeight: '86%',
    paddingHorizontal: 18,
    paddingTop: 8,
    gap: 10,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
  },
  sheetBg: { opacity: 0.97 },
  highlight: { position: 'absolute', left: 0, right: 0, top: 0, height: 1 },
  grabber: {
    width: 40,
    height: 4,
    borderRadius: 999,
    alignSelf: 'center',
    marginBottom: 4,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headText: { flex: 1, gap: 2 },
});
