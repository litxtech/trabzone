import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { pickMedia, type PickedAsset } from '@/features/media/media-picker';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { enqueueShare } from '@/features/share-center/share-runner';
import { consumeCommunityDraft } from '@/features/share-center/share-drafts';
import { useShareCenter } from '@/features/share-center/share-store';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

const MAX_MEDIA = 4;
const MAX_BODY = 4000;

type DraftAsset = PickedAsset & { key: string };

/**
 * Topluluk Masası paylaşım alanı: oda/konu seçimi olmadan doğrudan ortak
 * akışa yazar. Metin zorunludur; fotoğraf/video isteğe bağlıdır (en fazla 4).
 *
 * "Paylaş" işi paylaşım merkezine bırakır: medya yükleme ve yayın arka planda
 * sürer (Paylaşımlarım'dan izlenir, kaldığı yerden devam eder), alanlar anında
 * temizlenir. Yayınlanınca ShareCenterHost akış sorgularını tazeler.
 */
export function CommunityComposer() {
  const { theme } = useTheme();
  const me = useMyProfile().data;
  const userId = useAuthStore((state) => state.session?.user?.id ?? '');

  const [body, setBody] = useState('');
  const [assets, setAssets] = useState<DraftAsset[]>([]);
  const [focused, setFocused] = useState(false);

  const trimmed = body.trim();
  const meId = me?.id;
  const meUsername = me?.username;
  const canSubmit = trimmed.length > 0 && Boolean(meId && meUsername);
  const avatarUri = mediaPublicUrl('avatar', me?.avatar_path ?? null);
  const avatarName = `${me?.first_name ?? ''} ${me?.last_name ?? ''}`.trim() || 'Ben';

  // Paylaşım merkezinden gelen düzenleme aktarımı (tek kullanımlık taslak).
  const consumedDraft = useRef(false);
  useEffect(() => {
    if (consumedDraft.current || !userId) {
      return;
    }
    consumedDraft.current = true;
    void consumeCommunityDraft(userId).then((draft) => {
      if (!draft) {
        return;
      }
      setBody(draft.body.slice(0, MAX_BODY));
      if (draft.assets.length > 0) {
        setAssets(
          draft.assets.slice(0, MAX_MEDIA).map((asset, index) => ({
            ...asset,
            key: asset.key || `draft-${index}`,
          })),
        );
      }
    });
  }, [userId]);

  const pick = useCallback(async () => {
    haptics.tap();
    const picked = await pickMedia({
      source: 'library',
      kind: 'all',
      multiple: true,
      limit: MAX_MEDIA - assets.length,
    });
    if (!picked) {
      return;
    }
    setAssets((current) =>
      [
        ...current,
        ...picked.map((asset, index) => ({
          ...asset,
          key: `${asset.uri}-${index}-${Math.random().toString(36).slice(2, 7)}`,
        })),
      ].slice(0, MAX_MEDIA),
    );
  }, [assets.length]);

  const removeAsset = useCallback((key: string) => {
    setAssets((current) => current.filter((asset) => asset.key !== key));
  }, []);

  const submit = useCallback(() => {
    if (!canSubmit || !meId || !meUsername) {
      return;
    }
    Keyboard.dismiss();
    haptics.tap();

    // Kuyruğa bırakılır: yükleme/yayın ekrandan bağımsız sürer; başarısız
    // iş "Paylaşımlarım" üzerinden kaldığı yerden tekrar denenebilir.
    enqueueShare({
      ownerId: meId,
      ownerUsername: meUsername,
      payload: {
        kind: 'post',
        surface: 'community',
        body: trimmed,
        visibility: 'public',
        city: null,
        assets: assets.map((asset) => ({
          key: asset.key,
          uri: asset.uri,
          mediaType: asset.mediaType,
          mimeType: asset.mimeType,
          fileName: asset.fileName,
          durationMs: asset.durationMs ?? null,
          width: asset.width ?? null,
          height: asset.height ?? null,
          fileSize: asset.fileSize ?? null,
        })),
        placeTag: null,
      },
      title: trimmed.split('\n')[0]?.slice(0, 80) ?? '',
      thumbnailUri: assets[0]?.uri ?? null,
    });
    useShareCenter
      .getState()
      .showNotice('Paylaşımın kuyruğa alındı — yayınlanınca masada görünecek.', 'info');

    setBody('');
    setAssets([]);
    haptics.success();
  }, [assets, canSubmit, meId, meUsername, trimmed]);

  const counter = useMemo(
    () => (body.length > MAX_BODY - 100 ? `${body.length}/${MAX_BODY}` : null),
    [body.length],
  );

  return (
    <View
      style={[
        styles.card,
        theme.shadows.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: focused ? theme.colors.primary : theme.colors.divider,
        },
      ]}
    >
      <View style={styles.row}>
        <Avatar uri={avatarUri} name={avatarName} size={38} recycleKey={userId} />
        <TextInput
          value={body}
          onChangeText={(text) => setBody(text.slice(0, MAX_BODY))}
          placeholder="Toplulukla paylaş: fikrin, önerin, sorunun…"
          placeholderTextColor={theme.colors.textTertiary}
          multiline
          maxLength={MAX_BODY}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, { color: theme.colors.text }]}
        />
      </View>

      {assets.length > 0 ? (
        <View style={styles.mediaRow}>
          {assets.map((asset) => (
            <View key={asset.key} style={styles.mediaItem}>
              <Image source={{ uri: asset.uri }} style={styles.mediaThumb} contentFit="cover" />
              {asset.mediaType === 'video' ? (
                <View style={styles.mediaBadge}>
                  <Ionicons name="videocam" size={11} color={theme.colors.onPrimary} />
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Medyayı kaldır"
                onPress={() => removeAsset(asset.key)}
                hitSlop={6}
                style={[styles.mediaRemove, { backgroundColor: theme.colors.danger }]}
              >
                <Ionicons name="close" size={11} color={theme.colors.onPrimary} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <View style={[styles.footer, { borderTopColor: theme.colors.divider }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fotoğraf veya video ekle"
          onPress={pick}
          disabled={assets.length >= MAX_MEDIA}
          hitSlop={8}
          style={({ pressed }) => [
            styles.toolButton,
            {
              backgroundColor: theme.colors.primarySoft,
              opacity: assets.length >= MAX_MEDIA ? 0.45 : pressed ? 0.6 : 1,
            },
          ]}
        >
          <Ionicons name="image-outline" size={16} color={theme.colors.primaryDeep} />
          <AppText variant="caption" color="primaryDeep">
            {assets.length > 0 ? `Medya ${assets.length}/${MAX_MEDIA}` : 'Fotoğraf / Video'}
          </AppText>
        </Pressable>

        <View style={styles.footerRight}>
          {counter ? (
            <AppText variant="caption" color="textTertiary">
              {counter}
            </AppText>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Paylaş"
            onPress={submit}
            disabled={!canSubmit}
            style={({ pressed }) => [
              styles.submit,
              {
                backgroundColor: canSubmit ? theme.colors.primary : theme.colors.surfaceMuted,
                opacity: pressed && canSubmit ? 0.85 : 1,
              },
            ]}
          >
            {canSubmit ? (
              <LinearGradient
                colors={theme.gradients.primary}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <Ionicons
              name="send"
              size={13}
              color={canSubmit ? theme.colors.onPrimary : theme.colors.textTertiary}
            />
            <AppText variant="label" color={canSubmit ? 'onPrimary' : 'textTertiary'}>
              Paylaş
            </AppText>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 20,
    marginTop: 14,
    marginBottom: 4,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 140,
    paddingTop: 8,
    fontSize: 15,
    lineHeight: 20,
  },
  mediaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingLeft: 48,
  },
  mediaItem: {
    width: 64,
    height: 64,
    borderRadius: 12,
    overflow: 'visible',
  },
  mediaThumb: {
    width: 64,
    height: 64,
    borderRadius: 12,
  },
  mediaBadge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    borderRadius: 6,
    padding: 2,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  mediaRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    marginTop: 2,
  },
  toolButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  submit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    overflow: 'hidden',
  },
});
