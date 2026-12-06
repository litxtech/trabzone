import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText } from '@/components/ui';
import { StorageImage } from '@/features/explore/components/StorageImage';
import type { RealEstateListing } from '@/features/explore/types';
import { formatPrice, metersLabel, roomLabel } from '@/features/explore/utils/format';
import { listingKindLabel } from '@/features/real-estate/labels';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

type Props = {
  listing: RealEstateListing;
  /** Geniş "hero" hücre: ızgara ritmi için ara sıra iki sütun kaplar. */
  hero?: boolean;
  onPress: () => void;
  onToggleFavorite?: () => void;
};

/**
 * Keşfet ızgarasının fotoğraf-öncelikli hücresi (Instagram explore deseni).
 *
 * Kapak görseli hücreyi doldurur; fiyat/başlık/konum alttaki gradyanda
 * durur. İlan türü rozeti ve favori kalbi görselin üstünde yüzer.
 * Yükseklik aspectRatio'dan türer — masonry sütun genişliğini verir.
 */
export const ExploreTile = memo(function ExploreTile({
  listing,
  hero = false,
  onPress,
  onToggleFavorite,
}: Props) {
  const { theme } = useTheme();
  const cover = listing.photos?.[0] ?? listing.cover_path;
  const photoCount = listing.photo_count ?? listing.photos?.length ?? (cover ? 1 : 0);
  const area = listing.net_m2 ?? listing.gross_m2;
  const meta = [
    listing.room_count ? roomLabel(listing.room_count) : null,
    area != null ? metersLabel(area) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const location = [listing.district, listing.neighborhood].filter(Boolean).join(', ');
  const kind = listingKindLabel(listing.listing_kind);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${listing.title}, ${formatPrice(listing.price_cents, listing.currency, listing.price_period)}`}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.tile,
        {
          aspectRatio: hero ? 1.6 : 0.8,
          backgroundColor: theme.colors.surfaceMuted,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.92 : 1,
        },
      ]}
    >
      {cover?.startsWith('http') ? (
        // Örnek/test ilanları uzak URL taşır; gerçek ilanlar storage yolu.
        <AppImage
          source={{ uri: cover }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          recycleKey={`tile-${listing.id}`}
        />
      ) : cover ? (
        <StorageImage
          path={cover}
          bucket="real-estate-media"
          style={StyleSheet.absoluteFill}
          recycleKey={`tile-${listing.id}`}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.noPhoto]}>
          <Ionicons name="home-outline" size={hero ? 30 : 24} color={theme.colors.textTertiary} />
        </View>
      )}

      {/* Üst satır: ilan türü + fotoğraf sayısı + favori. */}
      <View style={styles.topRow} pointerEvents="box-none">
        <View style={[styles.kindBadge, { backgroundColor: 'rgba(5,10,20,0.62)' }]}>
          <AppText variant="caption" color="#FFFFFF">
            {kind}
          </AppText>
        </View>
        <View style={styles.topRight}>
          {photoCount > 1 ? (
            <View style={[styles.countBadge, { backgroundColor: 'rgba(5,10,20,0.62)' }]}>
              <Ionicons name="images-outline" size={11} color="#FFFFFF" />
              <AppText variant="caption" color="#FFFFFF">
                {photoCount}
              </AppText>
            </View>
          ) : null}
          {onToggleFavorite ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={listing.is_favorite ? 'Favoriden çıkar' : 'Favoriye ekle'}
              hitSlop={8}
              onPress={() => {
                haptics.tap();
                onToggleFavorite();
              }}
              style={({ pressed }) => [
                styles.favButton,
                { backgroundColor: 'rgba(5,10,20,0.62)', opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons
                name={listing.is_favorite ? 'heart' : 'heart-outline'}
                size={15}
                color={listing.is_favorite ? theme.colors.danger : '#FFFFFF'}
              />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Alt bilgi gradyanı: fiyat → başlık → konum/detay. */}
      <LinearGradient
        pointerEvents="none"
        colors={['transparent', 'rgba(3,7,14,0.78)']}
        locations={[0.42, 1]}
        style={styles.gradient}
      >
        <AppText variant={hero ? 'h2' : 'bodyStrong'} color="#FFFFFF" numberOfLines={1}>
          {formatPrice(listing.price_cents, listing.currency, listing.price_period)}
        </AppText>
        <AppText variant={hero ? 'bodyStrong' : 'caption'} color="#FFFFFF" numberOfLines={1}>
          {listing.title}
        </AppText>
        <AppText
          variant="caption"
          color="rgba(255,255,255,0.78)"
          numberOfLines={1}
          style={styles.meta}
        >
          {[location, meta].filter(Boolean).join(' · ') || 'Konum belirtilmedi'}
        </AppText>
      </LinearGradient>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: {
    width: '100%',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  noPhoto: { alignItems: 'center', justifyContent: 'center' },
  topRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  kindBadge: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  countBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  favButton: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 10,
    paddingBottom: 9,
    paddingTop: 30,
    gap: 1,
  },
  meta: { marginTop: 1 },
});
