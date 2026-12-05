import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import {
  Alert,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import { AppImage, AppText, Avatar, Button, IconButton } from '@/components/ui';
import type { PostMedia } from '@/features/feed/services/feed-service';
import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useMentionSearch, useMediaTagPoints, useSetMediaTagPoints } from '../hooks/use-tags';
import type { MentionUser } from '../types';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

type PendingPoint = { x: number; y: number };
type DraftPoint = { user_id: string; username: string; x: number; y: number };

type Props = {
  visible: boolean;
  /** Gönderinin medyaları; içlerinden biri seçilip üzerine nokta konur. */
  media: PostMedia[];
  onClose: () => void;
};

/**
 * Medya üzerine kişi etiketi düzenleyici. Görsele dokununca normalize
 * koordinat kaydedilir ve kullanıcı araması açılır; seçilen kişi noktaya
 * bağlanır. Kaydet sunucudaki tam listeyi yeniler (RPC owned-content
 * kontrolü yapar).
 */
export function MediaTagEditor({ visible, media, onClose }: Props) {
  const { theme } = useTheme();

  const images = useMemo(
    () => media.filter((item) => item.media_type === 'image'),
    [media],
  );
  const [mediaId, setMediaId] = useState<string | null>(images[0]?.id ?? null);
  const current = images.find((item) => item.id === mediaId) ?? images[0] ?? null;

  const serverPoints = useMediaTagPoints(current?.id ?? null);
  const savePoints = useSetMediaTagPoints();

  // Medya id'sine göre taslak düzenlemeler; kaydı olmayan medyada
  // sunucudaki liste geçerlidir. Böylece görseller arasında geçişte
  // yapılan değişiklikler korunur.
  const [edits, setEdits] = useState<Record<string, DraftPoint[]>>({});
  const [pending, setPending] = useState<PendingPoint | null>(null);
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query.trim(), 250);
  const people = useMentionSearch(debounced, pending !== null);

  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const currentId = current?.id ?? '';

  const draft = useMemo<DraftPoint[]>(
    () =>
      edits[currentId] ??
      (serverPoints.data ?? []).map((point) => ({
        user_id: point.user_id,
        username: point.username,
        x: point.x,
        y: point.y,
      })),
    [currentId, edits, serverPoints.data],
  );

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setSize({ width, height });
    }
  };

  const onTapImage = (event: GestureResponderEvent) => {
    if (!size || pending) {
      return;
    }
    const { locationX, locationY } = event.nativeEvent;
    setPending({
      x: Math.min(1, Math.max(0, locationX / size.width)),
      y: Math.min(1, Math.max(0, locationY / size.height)),
    });
    setQuery('');
    haptics.tap();
  };

  const pickUser = (user: MentionUser) => {
    if (!pending) {
      return;
    }
    setEdits((prev) => ({
      ...prev,
      [currentId]: [
        ...draft.filter((point) => point.user_id !== user.id),
        { user_id: user.id, username: user.username, x: pending.x, y: pending.y },
      ],
    }));
    setPending(null);
    Keyboard.dismiss();
    haptics.success();
  };

  const removePoint = (userId: string) => {
    setEdits((prev) => ({
      ...prev,
      [currentId]: draft.filter((point) => point.user_id !== userId),
    }));
    haptics.tap();
  };

  const close = () => {
    setPending(null);
    setEdits({});
    onClose();
  };

  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!current || saving) {
      return;
    }
    setSaving(true);
    try {
      // Yalnızca üzerinde değişiklik yapılan medyalar yazılır.
      for (const [mid, points] of Object.entries(edits)) {
        await savePoints.mutateAsync({
          mediaId: mid,
          points: points.map(({ user_id, x, y }) => ({ user_id, x, y })),
        });
      }
      haptics.success();
      close();
    } catch (error) {
      Alert.alert('Kaydedilemedi', error instanceof Error ? error.message : 'Bilinmeyen hata');
    } finally {
      setSaving(false);
    }
  };

  const imageUri = current ? publicMediaUrl('posts', current.storage_path) : null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={close}
      presentationStyle="fullScreen"
    >
      <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
        <View style={styles.header}>
          <IconButton
            name="close"
            accessibilityLabel="Kapat"
            size={22}
            onPress={close}
          />
          <AppText variant="h3">Kişileri etiketle</AppText>
          <View style={styles.headerSpacer} />
        </View>

        {images.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="image-outline" size={30} color={theme.colors.textTertiary} />
            <AppText variant="body" color="textSecondary" align="center">
              Bu gönderide etiketlenebilir görsel yok.
            </AppText>
          </View>
        ) : (
          <>
            <AppText variant="caption" color="textTertiary" style={styles.hint}>
              Görsele dokun, kişi seç. Etiketler gönderi sahibinin izniyle gösterilir.
            </AppText>

            <Pressable
              accessibilityRole="imagebutton"
              accessibilityLabel="Etiket noktası ekle"
              onPress={onTapImage}
              onLayout={onLayout}
              style={[styles.canvas, { backgroundColor: theme.colors.surfaceMuted }]}
            >
              {imageUri ? (
                <AppImage source={{ uri: imageUri }} style={StyleSheet.absoluteFill} />
              ) : null}
              {size
                ? draft.map((point) => (
                    <Pressable
                      key={point.user_id}
                      accessibilityRole="button"
                      accessibilityLabel={`@${point.username} etiketini kaldır`}
                      onPress={() => removePoint(point.user_id)}
                      style={[styles.dotWrap, { left: point.x * size.width - 14, top: point.y * size.height - 14 }]}
                    >
                      <View style={[styles.dot, { borderColor: theme.colors.primary }]} />
                      <View style={styles.pill}>
                        <AppText variant="caption" color="#FFFFFF" numberOfLines={1}>
                          @{point.username}
                        </AppText>
                      </View>
                    </Pressable>
                  ))
                : null}
              {pending && size ? (
                <View
                  style={[
                    styles.dotWrap,
                    { left: pending.x * size.width - 14, top: pending.y * size.height - 14 },
                  ]}
                >
                  <View style={[styles.dot, styles.dotPending, { borderColor: theme.colors.accent }]} />
                </View>
              ) : null}
            </Pressable>

            {images.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.thumbs}
              >
                {images.map((item) => {
                  const uri = publicMediaUrl('posts', item.storage_path);
                  const active = item.id === current?.id;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel="Medyayı seç"
                      onPress={() => {
                        setMediaId(item.id);
                        setPending(null);
                        haptics.tap();
                      }}
                      style={[
                        styles.thumb,
                        { borderColor: active ? theme.colors.primary : 'transparent' },
                      ]}
                    >
                      {uri ? <AppImage source={{ uri }} style={styles.thumbImage} /> : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            {pending ? (
              <View style={[styles.searchCard, { backgroundColor: theme.colors.surface }]}>
                <View style={[styles.searchField, { backgroundColor: theme.colors.surfaceMuted }]}>
                  <Ionicons name="at" size={16} color={theme.colors.textTertiary} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder="Kullanıcı ara"
                    placeholderTextColor={theme.colors.textTertiary}
                    autoFocus
                    autoCapitalize="none"
                    style={[styles.input, { color: theme.colors.text }]}
                  />
                  <IconButton
                    name="close"
                    accessibilityLabel="Nokta seçimini iptal et"
                    size={16}
                    onPress={() => setPending(null)}
                  />
                </View>
                {/* Sonuçlar sınırlı yükseklikte kendi içinde kayar; satıra
                    dokunmak veya listeyi kaydırmak klavyeyi kapatmaz. */}
                <ScrollView
                  style={styles.peopleScroll}
                  keyboardShouldPersistTaps="always"
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                >
                  {(people.data ?? []).map((user) => (
                    <Pressable
                      key={user.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${user.username} kişisini etiketle`}
                      onPress={() => pickUser(user)}
                      style={({ pressed }) => [
                        styles.personRow,
                        { opacity: pressed ? 0.7 : 1 },
                      ]}
                    >
                      <Avatar
                        uri={mediaPublicUrl('avatar', user.avatar_path)}
                        name={user.display_name ?? user.username}
                        size={34}
                      />
                      <View style={styles.personText}>
                        <AppText variant="bodyStrong" numberOfLines={1}>
                          {user.display_name ?? user.username}
                        </AppText>
                        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                          @{user.username}
                        </AppText>
                      </View>
                      {user.is_verified ? (
                        <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
                      ) : null}
                    </Pressable>
                  ))}
                </ScrollView>
                {debounced.length >= 2 && (people.data ?? []).length === 0 && !people.isLoading ? (
                  <AppText variant="caption" color="textTertiary" style={styles.noResult}>
                    Sonuç yok
                  </AppText>
                ) : null}
              </View>
            ) : null}

            <View style={styles.footer}>
              <Button
                label="Kaydet"
                onPress={() => void save()}
                loading={saving}
                disabled={!current}
              />
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 14,
  },
  headerSpacer: { width: 40 },
  hint: { paddingHorizontal: 16, paddingVertical: 10 },
  canvas: {
    alignSelf: 'center',
    aspectRatio: 1,
    borderRadius: 12,
    marginHorizontal: 16,
    overflow: 'hidden',
    width: '92%',
  },
  dotWrap: { alignItems: 'center', gap: 2, position: 'absolute' },
  dot: {
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 14,
    borderWidth: 3,
    height: 28,
    width: 28,
  },
  dotPending: { backgroundColor: 'rgba(255,255,255,0.6)' },
  pill: {
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 8,
    maxWidth: 120,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  thumbs: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: 12,
  },
  thumb: {
    borderRadius: 8,
    borderWidth: 2,
    height: 52,
    overflow: 'hidden',
    width: 52,
  },
  thumbImage: { flex: 1 },
  searchCard: {
    borderRadius: 16,
    marginHorizontal: 16,
    marginTop: 8,
    padding: 10,
  },
  searchField: {
    alignItems: 'center',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 6,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  input: { flex: 1, fontSize: 15, padding: 0 },
  // ~6 satır görünür; fazlası kart içinde kaydırılır.
  peopleScroll: { maxHeight: 290 },
  personRow: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingVertical: 7 },
  personText: { flex: 1, minWidth: 0 },
  noResult: { paddingVertical: 10, textAlign: 'center' },
  footer: { marginTop: 'auto', padding: 16 },
  empty: { alignItems: 'center', flex: 1, gap: 10, justifyContent: 'center', padding: 24 },
});
