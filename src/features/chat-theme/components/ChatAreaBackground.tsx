import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

import type { ChatThemeBackground } from '../theme-model';

/**
 * Sohbet mesaj alanının temalı arka planı: düz renk, degrade veya
 * kullanıcı fotoğrafı + opsiyonel karartma ve okunabilirlik katmanı.
 */
export function ChatAreaBackground({
  background,
  scrim,
  scrimOpacity,
}: {
  background: ChatThemeBackground;
  scrim: string | null;
  scrimOpacity: number;
}) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {background.kind === 'color' ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: background.color }]} />
      ) : null}
      {background.kind === 'gradient' ? (
        <LinearGradient
          colors={[background.from, background.to]}
          start={{ x: 0.2, y: 0 }}
          end={{ x: 0.8, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {background.kind === 'image' && background.image.url ? (
        <Image
          source={{ uri: background.image.url }}
          style={[
            // %15 taşma payı: kullanıcı görseli kaydırdığında/z
            // yakınlaştırdığında ekran kenarı asla boş kalmaz.
            { position: 'absolute', left: '-7.5%', top: '-7.5%', width: '115%', height: '115%' },
            {
              transform: [
                { translateX: background.image.offsetX },
                { translateY: background.image.offsetY },
                { scale: background.image.scale },
              ],
            },
          ]}
          contentFit="cover"
        />
      ) : null}
      {background.kind === 'image' && background.image.dim > 0 ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: `rgba(0,0,0,${background.image.dim})` },
          ]}
        />
      ) : null}
      {scrim && scrimOpacity > 0 ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: scrim, opacity: scrimOpacity }]} />
      ) : null}
    </View>
  );
}
