import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';

import {
  ActionSheet,
  AppImage,
  AppText,
  IconButton,
  Screen,
} from '@/components/ui';
import { useCapsCategories, useCapsTemplates } from '@/features/caps/hooks/use-caps';
import type { CapsTemplate } from '@/features/caps/types';
import { publicMediaUrl } from '@/features/media/media-service';
import { useMeasuredWidth } from '@/hooks/use-measured-width';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const GAP = 10;
/** İki sütunlu galeri — kartlar görsel ağırlıklı. */
const COLS = 2;

/**
 * Şablon galerisi — kullanıcı buradan şablon seçip düzenleyiciye geçer.
 * İlk sürümde üretim yalnızca sistemdeki hazır şablonlarla yapılır.
 */
export default function CapsCreateScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [mediaSheet, setMediaSheet] = useState(false);

  const categories = useCapsCategories();
  const templates = useCapsTemplates(category);

  // Arama istemci tarafında başlık üzerinden filtreler — anlık sonuç.
  const items = useMemo(() => {
    const list = templates.data ?? [];
    const needle = search.trim().toLocaleLowerCase('tr-TR');
    if (!needle) {
      return list;
    }
    return list.filter((item) =>
      item.title.toLocaleLowerCase('tr-TR').includes(needle),
    );
  }, [templates.data, search]);

  // Izgara genişliği `onLayout` ile ölçülür — pencere genişliği Screen +
  // liste padding'lerini içermez, son sütun sağ kenarın altında kesiliyordu.
  const grid = useMeasuredWidth(
    Math.max(1, width - theme.layout.screenPadding * 2),
  );
  const tileW = (grid.width - 32 - GAP * (COLS - 1)) / COLS;

  const pick = (template: CapsTemplate) => {
    haptics.tap();
    router.push({ pathname: '/caps/editor', params: { template: template.id } } as never);
  };

  // Kendi medyası: fotoğraf önce kırpma ekranına, video kare
  // seçim/kırpma ekranına (trim) gider — oradan çıkan kare yine
  // editöre taşınır.
  const openCropWithImage = (asset: { uri: string; width?: number; height?: number }) => {
    router.push({
      pathname: '/caps/crop',
      params: {
        src: asset.uri,
        w: String(asset.width ?? 0),
        h: String(asset.height ?? 0),
      },
    } as never);
  };

  const openTrimWithVideo = (asset: {
    uri: string;
    duration?: number | null;
    width?: number;
    height?: number;
  }) => {
    router.push({
      pathname: '/caps/trim',
      params: {
        src: asset.uri,
        dur: String(Math.round(asset.duration ?? 0)),
        w: String(asset.width ?? 0),
        h: String(asset.height ?? 0),
      },
    } as never);
  };

  const pickImageGallery = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Caps', 'Fotoğraf eklemek için galeri izni gerekli.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.9,
      exif: false,
    });
    if (!result.canceled && result.assets[0]) {
      openCropWithImage(result.assets[0]);
    }
  };

  const captureImage = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Caps', 'Fotoğraf çekmek için kamera izni gerekli.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.9,
      exif: false,
    });
    if (!result.canceled && result.assets[0]) {
      openCropWithImage(result.assets[0]);
    }
  };

  const pickVideoGallery = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Caps', 'Video eklemek için galeri izni gerekli.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      openTrimWithVideo(result.assets[0]);
    }
  };

  const captureVideo = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Caps', 'Video çekmek için kamera izni gerekli.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['videos'],
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      openTrimWithVideo(result.assets[0]);
    }
  };

  const mediaItems = Platform.OS === 'web'
    ? [
        { key: 'photo', label: 'Galeriden fotoğraf', icon: 'images-outline' as const },
        { key: 'video', label: 'Galeriden video', icon: 'videocam-outline' as const },
      ]
    : [
        { key: 'photo', label: 'Galeriden fotoğraf', icon: 'images-outline' as const },
        { key: 'camera', label: 'Fotoğraf çek', icon: 'camera-outline' as const },
        { key: 'video', label: 'Galeriden video', icon: 'videocam-outline' as const },
        { key: 'record', label: 'Video çek', icon: 'recording-outline' as const },
      ];

  const onMediaSelect = (key: string) => {
    setMediaSheet(false);
    if (key === 'photo') void pickImageGallery();
    else if (key === 'camera') void captureImage();
    else if (key === 'video') void pickVideoGallery();
    else if (key === 'record') void captureVideo();
  };

  const activeCategory = (categories.data ?? []).find(
    (item) => item.key === category,
  );

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <View style={styles.header}>
        <IconButton
          name="chevron-back"
          accessibilityLabel="Geri"
          variant="surface"
          size={20}
          onPress={() => router.back()}
        />
        <View style={{ flex: 1 }}>
          <AppText variant="h3">Caps Oluştur</AppText>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            Şablon seç → yazını gir → yayınla
          </AppText>
        </View>
      </View>

      {/* Şablon ara */}
      <View
        style={[
          styles.search,
          {
            backgroundColor: theme.colors.surfaceMuted,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <Ionicons name="search" size={16} color={theme.colors.textTertiary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
          placeholder="Şablon ara"
          placeholderTextColor={theme.colors.textTertiary}
          style={[styles.searchInput, { color: theme.colors.text }]}
        />
        {search ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Aramayı temizle"
            onPress={() => setSearch('')}
          >
            <Ionicons
              name="close-circle"
              size={16}
              color={theme.colors.textTertiary}
            />
          </Pressable>
        ) : null}
      </View>

      {/* Kategori kapsülleri — aramanın hemen altında, yatay kaydırılabilir.
          flexGrow:0 sart: ScrollView base stili flexGrow:1, aksi halde
          dikeyde genisleyip listeyi iter. */}
      <ScrollView
        horizontal
        style={styles.chipsBar}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        <Pressable
          onPress={() => {
            haptics.selection();
            setCategory(null);
          }}
          style={[
            styles.chip,
            {
              backgroundColor: !category
                ? theme.colors.primary
                : theme.colors.surfaceMuted,
              borderColor: !category ? theme.colors.primary : theme.colors.border,
            },
          ]}
          accessibilityRole="button"
        >
          <AppText
            variant="caption"
            style={{ color: !category ? '#fff' : theme.colors.text, fontWeight: '600' }}
          >
            Tümü
          </AppText>
        </Pressable>
        {(categories.data ?? []).map((item) => {
          const active = category === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => {
                haptics.selection();
                setCategory(active ? null : item.key);
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: active
                    ? theme.colors.primary
                    : theme.colors.surfaceMuted,
                  borderColor: active ? theme.colors.primary : theme.colors.border,
                },
              ]}
              accessibilityRole="button"
            >
              <Ionicons
                name={item.icon as never}
                size={12}
                color={active ? '#fff' : theme.colors.textSecondary}
              />
              <AppText
                variant="caption"
                style={{ color: active ? '#fff' : theme.colors.text, fontWeight: '600' }}
              >
                {item.label_tr}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Kendi medyanı kullan — fotoğraf kırpmaya, video kare
          seçiminden sonra editöre gider. */}
      <Pressable
        onPress={() => {
          haptics.tap();
          setMediaSheet(true);
        }}
        accessibilityRole="button"
        accessibilityLabel="Resimden veya videodan caps oluştur"
        style={({ pressed }) => [
          styles.uploadStrip,
          {
            backgroundColor: theme.colors.primarySoft,
            borderColor: theme.colors.primary,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <View style={[styles.uploadIcon, { backgroundColor: theme.colors.primary }]}>
          <Ionicons name="cloud-upload-outline" size={17} color="#fff" />
        </View>
        <View style={styles.uploadText}>
          <AppText variant="bodyStrong">Resimden / Videodan Caps Oluştur</AppText>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            Galeri veya kameradan yükle — üstüne yazı ekle
          </AppText>
        </View>
        <Ionicons name="chevron-forward" size={16} color={theme.colors.primaryDeep} />
      </Pressable>

      <FlatList
        onLayout={grid.onLayout}
        data={items}
        keyExtractor={(item) => item.id}
        numColumns={COLS}
        columnWrapperStyle={{ gap: GAP }}
        contentContainerStyle={styles.grid}
        refreshing={templates.isRefetching}
        onRefresh={() => void templates.refetch()}
        renderItem={({ item }) => {
          const uri = publicMediaUrl('caps', item.image_path);
          const cat = (categories.data ?? []).find(
            (c) => c.key === item.category_key,
          );
          return (
            <Pressable
              onPress={() => pick(item)}
              accessibilityRole="button"
              accessibilityLabel={`Şablon: ${item.title}`}
              style={({ pressed }) => [
                styles.tile,
                {
                  width: tileW,
                  height: tileW * 1.18,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radius.md,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              {uri ? (
                <AppImage
                  source={{ uri }}
                  style={styles.tileImage}
                  recycleKey={item.id}
                />
              ) : null}
              {item.is_featured ? (
                <View
                  style={[styles.featured, { backgroundColor: theme.colors.primary }]}
                >
                  <Ionicons name="star" size={10} color="#fff" />
                </View>
              ) : null}
              {/* Küçük kategori etiketi — görselin alt köşesinde */}
              {cat ? (
                <View
                  style={[styles.tileTag, { backgroundColor: 'rgba(6,10,22,0.6)' }]}
                >
                  <AppText variant="caption" style={styles.tileTagText}>
                    {cat.label_tr}
                  </AppText>
                </View>
              ) : null}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          templates.isLoading ? (
            // Skeleton: galeri yüklenirken aynı boyutta yer tutucu karolar
            <View style={styles.skeletonGrid}>
              {Array.from({ length: 4 }, (_, i) => (
                <View
                  key={i}
                  style={[
                    styles.skeletonTile,
                    {
                      width: tileW,
                      height: tileW * 1.18,
                      backgroundColor: theme.colors.surfaceMuted,
                      borderRadius: theme.radius.md,
                    },
                  ]}
                />
              ))}
            </View>
          ) : templates.isError ? (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  { backgroundColor: theme.colors.dangerSoft },
                ]}
              >
                <Ionicons
                  name="cloud-offline-outline"
                  size={22}
                  color={theme.colors.danger}
                />
              </View>
              <AppText variant="bodyStrong" align="center">
                Şablonlar yüklenemedi
              </AppText>
              <AppText variant="body" color="textSecondary" align="center">
                Bağlantını kontrol edip tekrar dene.
              </AppText>
              <Pressable
                accessibilityRole="button"
                onPress={() => void templates.refetch()}
                style={[styles.emptyCta, { backgroundColor: theme.colors.primary }]}
              >
                <AppText variant="label" style={{ color: '#fff' }}>
                  Tekrar dene
                </AppText>
              </Pressable>
            </View>
          ) : (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  { backgroundColor: theme.colors.primarySoft },
                ]}
              >
                <Ionicons
                  name="images-outline"
                  size={22}
                  color={theme.colors.primaryDeep}
                />
              </View>
              <AppText variant="bodyStrong" align="center">
                {search
                  ? 'Aramanla eşleşen şablon yok'
                  : category
                    ? `${activeCategory?.label_tr ?? 'Bu'} kategoride henüz şablon yok`
                    : 'Henüz şablon eklenmemiş'}
              </AppText>
              <AppText variant="body" color="textSecondary" align="center">
                {search || category ? 'Diğer kategorilere göz atabilirsin.' : ''}
              </AppText>
              {search || category ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setSearch('');
                    setCategory(null);
                  }}
                  style={[
                    styles.emptyCta,
                    { backgroundColor: theme.colors.primary },
                  ]}
                >
                  <AppText variant="label" style={{ color: '#fff' }}>
                    Tüm kategorilere dön
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          )
        }
      />

      <ActionSheet
        visible={mediaSheet}
        title="Resimden / Videodan Caps Oluştur"
        message="Fotoğraf kırpma ekranına, video kare seçim ekranına gider; ikisi de editörde buluşur."
        items={mediaItems}
        onSelect={onMediaSelect}
        onClose={() => setMediaSheet(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 8,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  chipsBar: { flexGrow: 0 },
  chips: {
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 8,
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  grid: { paddingHorizontal: 16, paddingBottom: 40, gap: GAP },
  uploadStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  uploadIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadText: { flex: 1, gap: 1 },
  tile: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  tileImage: { width: '100%', height: '100%', backgroundColor: '#0B1020' },
  tileTag: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9,
  },
  tileTagText: { color: 'rgba(255,255,255,0.95)', fontWeight: '600' },
  featured: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skeletonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GAP,
  },
  skeletonTile: { overflow: 'hidden' },
  emptyState: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 32,
    paddingVertical: 36,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyCta: {
    marginTop: 6,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 20,
  },
});
