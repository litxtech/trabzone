import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import type Svg from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui';
import { useComments } from '@/features/feed/hooks/use-feed';
import type { FeedPost, PostComment } from '@/features/feed/services/feed-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { shareSnippet } from '@/features/share/links';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { ShareCardSvg } from './ShareCardSvg';
import { useShareCardSource } from '../hooks/use-share-card';
import { saveCardPng, shareCardPng } from '../services/share-card-export';
import {
  recommendedShareCardTemplate,
  SHARE_CARD_FORMATS,
  SHARE_CARD_FORMAT_LIST,
  shareCardTemplatesFor,
  type ShareCardTemplate,
} from '../templates';
import type {
  ShareCardData,
  ShareCardFormatId,
  ShareCardImagePosition,
  ShareCardQuote,
  ShareCardSettings,
  ShareCardTone,
} from '../types';

/**
 * Studio her açılışta yeniden mount olur; son kullanılan ayarlar gönderi
 * bazında modül düzeyinde saklanır. Çarpı ile kapatıp tekrar açan kullanıcı
 * şablon/format/metin/medya seçimlerini kaybetmez.
 */
const lastSettingsByPost = new Map<string, ShareCardSettings>();

function defaultSettings(data: ShareCardData, template: ShareCardTemplate): ShareCardSettings {
  return {
    templateId: template.id,
    formatId: 'portrait',
    tone: template.tones[0] ?? 'dark',
    text: data.body,
    mediaId: data.media[0]?.id ?? null,
    imagePosition: 'center',
    showLogo: true,
    showQr: true,
    quote: null,
  };
}

function quoteFromComment(comment: PostComment): ShareCardQuote {
  const fullName = `${comment.author_first_name ?? ''} ${comment.author_last_name ?? ''}`.trim();
  return {
    id: comment.id,
    authorName: fullName || comment.author_username,
    username: comment.author_username,
    avatarUrl: mediaPublicUrl('avatar', comment.author_avatar_path),
    text: comment.body,
    createdAt: comment.created_at,
  };
}

export function ShareCardStudio({
  visible,
  postId,
  post,
  onClose,
}: {
  visible: boolean;
  postId: string;
  post?: FeedPost | null;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const source = useShareCardSource(visible ? postId : '', post);
  const svgRef = useRef<Svg | null>(null);
  const [settings, setSettings] = useState<ShareCardSettings | null>(
    () => lastSettingsByPost.get(postId) ?? null,
  );
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const data = source.data;
  const commentsQuery = useComments(visible ? postId : '', visible);
  const commentOptions = useMemo(
    () => (commentsQuery.data ?? []).filter((item) => !item.parent_id).slice(0, 8),
    [commentsQuery.data],
  );
  const templates = useMemo(() => (data ? shareCardTemplatesFor(data) : []), [data]);
  const template: ShareCardTemplate | null = data
    ? (templates.find((item) => item.id === settings?.templateId) ??
      recommendedShareCardTemplate(data))
    : null;

  const format = SHARE_CARD_FORMATS[settings?.formatId ?? 'portrait'];
  const tone: ShareCardTone =
    settings?.tone && template?.tones.includes(settings.tone)
      ? settings.tone
      : (template?.tones[0] ?? 'dark');

  const effectiveSettings: ShareCardSettings | null = useMemo(() => {
    if (!data || !template) return null;
    const base = settings ?? defaultSettings(data, template);
    return {
      ...base,
      templateId: template.id,
      formatId: format.id,
      tone,
      mediaId:
        base.mediaId && data.media.some((item) => item.id === base.mediaId)
          ? base.mediaId
          : (data.media[0]?.id ?? null),
    };
  }, [data, format.id, settings, template, tone]);

  // Ayarlar her çözümlendiğinde (varsayılan dahil) gönderi bazında sakla.
  useEffect(() => {
    if (postId && effectiveSettings) {
      lastSettingsByPost.set(postId, effectiveSettings);
    }
  }, [effectiveSettings, postId]);

  const loading = source.post.isLoading || source.rpc.isLoading;
  const blocked =
    source.blocked || source.rpc.isError || (!loading && !data && Boolean(source.post.data));

  const previewWidth = Math.max(
    200,
    Math.min(width - 40, ((height - insets.top - 380) * format.width) / format.height, 430),
  );

  const patchSettings = (patch: Partial<ShareCardSettings>) => {
    if (!effectiveSettings) return;
    haptics.tap();
    setSettings({ ...effectiveSettings, ...patch });
  };

  const selectTemplate = (next: ShareCardTemplate) => {
    if (!effectiveSettings) return;
    haptics.tap();
    setSettings({
      ...effectiveSettings,
      templateId: next.id,
      tone: next.tones[0] ?? effectiveSettings.tone,
      mediaId: next.supportsMedia ? effectiveSettings.mediaId : null,
    });
  };

  const exportPng = (kind: 'share' | 'save') => {
    if (!svgRef.current || !effectiveSettings) return;
    setBusy(kind);
    setMessage(null);
    const targetFormat = SHARE_CARD_FORMATS[effectiveSettings.formatId];
    svgRef.current.toDataURL(
      (base64: string) => {
        const run = kind === 'share' ? shareCardPng : saveCardPng;
        void run({ base64, formatLabel: targetFormat.label }).then((outcome) => {
          setBusy(null);
          if (outcome === 'dismissed') {
            return;
          }
          if (outcome === 'shared' || outcome === 'saved' || outcome === 'downloaded') {
            haptics.success();
            setMessage(
              outcome === 'shared'
                ? 'Görsel paylaşım ekranına hazırlandı.'
                : outcome === 'saved'
                  ? 'Görsel galeriye kaydedildi.'
                  : 'Görsel indirildi.',
            );
          } else {
            setMessage('Görsel oluşturulamadı. Tekrar dene.');
          }
        });
      },
      { width: targetFormat.width, height: targetFormat.height },
    );
  };

  const copyLink = async () => {
    if (!data) return;
    await Clipboard.setStringAsync(data.link);
    haptics.success();
    setMessage('Gönderi bağlantısı panoya kopyalandı.');
  };

  const chip = (active: boolean) => [
    styles.chip,
    {
      backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted,
      borderColor: active ? theme.colors.primary : theme.colors.border,
    },
  ];

  const chipText = (active: boolean) => ({ color: active ? '#fff' : theme.colors.text });

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="fullScreen"
    >
      <View
        style={[styles.root, { backgroundColor: theme.colors.background, paddingTop: insets.top }]}
      >
        <View style={styles.header}>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Kapat"
          >
            <Ionicons name="close" size={24} color={theme.colors.text} />
          </Pressable>
          <AppText variant="h2">Görsel kart</AppText>
          <View style={{ width: 24 }} />
        </View>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.primary} />
            <AppText variant="body" color="textSecondary" align="center">
              Kart verisi hazırlanıyor…
            </AppText>
          </View>
        ) : blocked || !data || !template || !effectiveSettings ? (
          <View style={styles.center}>
            <Ionicons name="lock-closed-outline" size={30} color={theme.colors.textSecondary} />
            <AppText variant="body" color="textSecondary" align="center">
              Bu gönderi görsel kart olarak paylaşılamıyor. Yalnızca herkese açık ve görünür
              içerikler kart oluşturabilir.
            </AppText>
          </View>
        ) : (
          <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 28 }]}>
            <View style={styles.preview}>
              <ShareCardSvg
                data={data}
                settings={effectiveSettings}
                format={format}
                template={template}
                displayWidth={previewWidth}
                svgRef={svgRef}
              />
            </View>
            <AppText variant="caption" color="textTertiary" align="center">
              Önizleme küçük ölçekte; dışa aktarma {format.width}×{format.height} PNG üretir.
            </AppText>

            {templates.length > 1 ? (
              <>
                <AppText variant="caption" color="textSecondary" style={styles.label}>
                  Şablon
                </AppText>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipRow}
                >
                  {templates.map((item) => (
                    <Pressable
                      key={item.id}
                      onPress={() => selectTemplate(item)}
                      style={chip(template.id === item.id)}
                      accessibilityRole="button"
                    >
                      <AppText variant="caption" style={chipText(template.id === item.id)}>
                        {item.label}
                      </AppText>
                    </Pressable>
                  ))}
                </ScrollView>
              </>
            ) : null}

            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Format
            </AppText>
            <View style={styles.wrapRow}>
              {SHARE_CARD_FORMAT_LIST.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => patchSettings({ formatId: item.id as ShareCardFormatId })}
                  style={chip(format.id === item.id)}
                  accessibilityRole="button"
                >
                  <AppText variant="caption" style={chipText(format.id === item.id)}>
                    {item.label}
                  </AppText>
                </Pressable>
              ))}
            </View>

            {template.tones.length > 1 ? (
              <>
                <AppText variant="caption" color="textSecondary" style={styles.label}>
                  Tema
                </AppText>
                <View style={styles.wrapRow}>
                  {template.tones.map((item) => (
                    <Pressable
                      key={item}
                      onPress={() => patchSettings({ tone: item })}
                      style={chip(tone === item)}
                      accessibilityRole="button"
                    >
                      <AppText variant="caption" style={chipText(tone === item)}>
                        {item === 'light' ? 'Açık' : 'Koyu'}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Kart metni
            </AppText>
            <TextInput
              value={effectiveSettings.text}
              onChangeText={(text) => patchSettings({ text })}
              multiline
              maxLength={1400}
              placeholder="Kartta görünecek metin"
              placeholderTextColor={theme.colors.textTertiary}
              style={[
                styles.input,
                {
                  color: theme.colors.text,
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            />
            <AppText variant="caption" color="textTertiary" align="right">
              {effectiveSettings.text.length}/1400
            </AppText>

            {template.supportsMedia && data.media.length > 0 ? (
              <>
                <AppText variant="caption" color="textSecondary" style={styles.label}>
                  Görsel
                </AppText>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipRow}
                >
                  {data.media.map((item, index) => (
                    <Pressable
                      key={item.id}
                      onPress={() => patchSettings({ mediaId: item.id })}
                      style={chip(effectiveSettings.mediaId === item.id)}
                      accessibilityRole="button"
                    >
                      <AppText
                        variant="caption"
                        style={chipText(effectiveSettings.mediaId === item.id)}
                      >
                        {item.label || `Görsel ${index + 1}`}
                      </AppText>
                    </Pressable>
                  ))}
                </ScrollView>
              </>
            ) : null}

            {template.supportsImagePosition && data.media.length > 0 ? (
              <>
                <AppText variant="caption" color="textSecondary" style={styles.label}>
                  Görsel konumu
                </AppText>
                <View style={styles.wrapRow}>
                  {(['center', 'top', 'bottom'] as ShareCardImagePosition[]).map((item) => (
                    <Pressable
                      key={item}
                      onPress={() => patchSettings({ imagePosition: item })}
                      style={chip(effectiveSettings.imagePosition === item)}
                      accessibilityRole="button"
                    >
                      <AppText
                        variant="caption"
                        style={chipText(effectiveSettings.imagePosition === item)}
                      >
                        {item === 'center' ? 'Orta' : item === 'top' ? 'Üst' : 'Alt'}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Kart ayarları
            </AppText>
            <View style={styles.wrapRow}>
              <Pressable
                onPress={() => patchSettings({ showLogo: !effectiveSettings.showLogo })}
                style={chip(effectiveSettings.showLogo)}
                accessibilityRole="button"
                accessibilityLabel="Logoyu göster/gizle"
              >
                <Ionicons
                  name={effectiveSettings.showLogo ? 'checkmark' : 'logo-instagram'}
                  size={15}
                  color={effectiveSettings.showLogo ? '#fff' : theme.colors.text}
                />
              </Pressable>
              <Pressable
                onPress={() => patchSettings({ showQr: !effectiveSettings.showQr })}
                style={chip(effectiveSettings.showQr)}
                accessibilityRole="button"
                accessibilityLabel="QR kodu göster/gizle"
              >
                <Ionicons
                  name={effectiveSettings.showQr ? 'qr-code' : 'qr-code-outline'}
                  size={15}
                  color={effectiveSettings.showQr ? '#fff' : theme.colors.text}
                />
              </Pressable>
            </View>

            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Yorum ekle
            </AppText>
            {commentsQuery.isLoading ? (
              <AppText variant="caption" color="textTertiary">
                Yorumlar yükleniyor…
              </AppText>
            ) : commentOptions.length > 0 || effectiveSettings.quote ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                <Pressable
                  onPress={() => patchSettings({ quote: null })}
                  style={chip(!effectiveSettings.quote)}
                  accessibilityRole="button"
                >
                  <AppText variant="caption" style={chipText(!effectiveSettings.quote)}>
                    Yok
                  </AppText>
                </Pressable>
                {commentOptions.map((comment) => {
                  const active = effectiveSettings.quote?.id === comment.id;
                  return (
                    <Pressable
                      key={comment.id}
                      onPress={() =>
                        patchSettings({ quote: active ? null : quoteFromComment(comment) })
                      }
                      style={chip(active)}
                      accessibilityRole="button"
                    >
                      <AppText
                        variant="caption"
                        numberOfLines={1}
                        style={[chipText(active), { maxWidth: 190 }]}
                      >
                        @{comment.author_username} · {shareSnippet(comment.body, 42)}
                      </AppText>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <AppText variant="caption" color="textTertiary">
                Bu gönderide henüz kartta gösterilecek yorum yok.
              </AppText>
            )}

            {message ? (
              <AppText variant="caption" color="textSecondary" align="center">
                {message}
              </AppText>
            ) : null}

            <View style={styles.actionsRow}>
              <Pressable
                onPress={() => exportPng('share')}
                disabled={busy !== null}
                style={[
                  styles.actionButton,
                  styles.actionPrimary,
                  { backgroundColor: theme.colors.primary, opacity: busy ? 0.6 : 1 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Görseli paylaş"
              >
                {busy === 'share' ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Ionicons name="share-social" size={20} color="#fff" />
                )}
              </Pressable>
              <Pressable
                onPress={() => exportPng('save')}
                disabled={busy !== null}
                style={[
                  styles.actionButton,
                  { borderColor: theme.colors.border, opacity: busy ? 0.6 : 1 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Görseli kaydet"
              >
                {busy === 'save' ? (
                  <ActivityIndicator color={theme.colors.primary} />
                ) : (
                  <Ionicons name="download-outline" size={20} color={theme.colors.text} />
                )}
              </Pressable>
              <Pressable
                onPress={() => void copyLink()}
                style={[styles.actionButton, { borderColor: theme.colors.border }]}
                accessibilityRole="button"
                accessibilityLabel="Bağlantıyı kopyala"
              >
                <Ionicons name="link-outline" size={20} color={theme.colors.text} />
              </Pressable>
            </View>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 32 },
  body: { paddingHorizontal: 18, gap: 8 },
  preview: { alignItems: 'center', paddingVertical: 8 },
  label: { marginTop: 10 },
  chipRow: { gap: 8, paddingVertical: 2 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: {
    minHeight: 92,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: 'top',
    fontSize: 15,
  },
  actionsRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  actionButton: {
    flex: 1,
    height: 52,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionPrimary: { borderWidth: 0 },
});
