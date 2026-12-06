import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams } from 'expo-router';
import { router } from '@/utils/router';
import * as Haptics from 'expo-haptics';

import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { pickMedia } from '@/features/media/media-picker';
import { uploadMedia, removeMedia } from '@/features/media/media-service';
import { supabase } from '@/services/supabase/client';
import { useTheme } from '@/theme/ThemeProvider';
import { ColorPicker } from '@/features/chat-theme/components/ColorPicker';
import { ChatThemePreview } from '@/features/chat-theme/components/ChatThemePreview';
import {
  useChatThemePrefs,
  useSaveConversationTheme,
  useSaveDefaultChatTheme,
  resolveChatTheme as resolveForConv,
} from '@/features/chat-theme/use-chat-theme';
import {
  CHAT_THEME_PRESETS,
  type ChatTheme,
  type ChatThemeBackground,
} from '@/features/chat-theme/theme-model';
import { contrastRatio } from '@/features/chat-theme/color-utils';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

type Tab = 'themes' | 'colors' | 'background';
type Scope = 'conversation' | 'global';

/** Düzenlenebilir renk alanı tanımı. */
type ColorField = {
  key: string;
  label: string;
  get: (t: ChatTheme) => string;
  set: (t: ChatTheme, hex: string) => ChatTheme;
};

function clone(t: ChatTheme): ChatTheme {
  return JSON.parse(JSON.stringify(t)) as ChatTheme;
}

const TEXT_FIELD = /\.(text|meta|tick|subtitle|placeholder|inputText|sendText|icon)$/;

function isTextField(key: string): boolean {
  return TEXT_FIELD.test(key);
}

/** Metin alanının kontrast kontrolü için eşleşen zemin rengini bulur. */
function pairBackgroundFor(theme: ChatTheme, key: string): string | null {
  if (key.startsWith('header.')) {
    return theme.header.bg;
  }
  if (key.startsWith('outgoing.')) {
    return theme.outgoing.bg;
  }
  if (key.startsWith('incoming.')) {
    return theme.incoming.bg;
  }
  if (key.startsWith('composer.')) {
    if (key === 'composer.sendText') {
      return theme.composer.send;
    }
    if (key === 'composer.inputText' || key === 'composer.placeholder') {
      return theme.composer.input;
    }
    return theme.composer.bg;
  }
  return null;
}

const COLOR_FIELDS: { section: string; fields: ColorField[] }[] = [
  {
    section: 'Header',
    fields: [
      { key: 'header.bg', label: 'Arka plan', get: (t) => t.header.bg ?? '', set: (t, v) => ({ ...t, header: { ...t.header, bg: v } }) },
      { key: 'header.text', label: 'Başlık yazısı', get: (t) => t.header.text ?? '', set: (t, v) => ({ ...t, header: { ...t.header, text: v } }) },
      { key: 'header.icon', label: 'İkonlar', get: (t) => t.header.icon ?? '', set: (t, v) => ({ ...t, header: { ...t.header, icon: v } }) },
      { key: 'header.subtitle', label: 'Alt yazı', get: (t) => t.header.subtitle ?? '', set: (t, v) => ({ ...t, header: { ...t.header, subtitle: v } }) },
    ],
  },
  {
    section: 'Giden mesajlar',
    fields: [
      { key: 'outgoing.bg', label: 'Arka plan', get: (t) => t.outgoing.bg ?? '', set: (t, v) => ({ ...t, outgoing: { ...t.outgoing, bg: v } }) },
      { key: 'outgoing.text', label: 'Yazı', get: (t) => t.outgoing.text ?? '', set: (t, v) => ({ ...t, outgoing: { ...t.outgoing, text: v } }) },
      { key: 'outgoing.meta', label: 'Saat', get: (t) => t.outgoing.meta ?? '', set: (t, v) => ({ ...t, outgoing: { ...t.outgoing, meta: v } }) },
      { key: 'outgoing.tick', label: 'Tik işareti', get: (t) => t.outgoing.tick ?? '', set: (t, v) => ({ ...t, outgoing: { ...t.outgoing, tick: v } }) },
    ],
  },
  {
    section: 'Gelen mesajlar',
    fields: [
      { key: 'incoming.bg', label: 'Arka plan', get: (t) => t.incoming.bg ?? '', set: (t, v) => ({ ...t, incoming: { ...t.incoming, bg: v } }) },
      { key: 'incoming.text', label: 'Yazı', get: (t) => t.incoming.text ?? '', set: (t, v) => ({ ...t, incoming: { ...t.incoming, text: v } }) },
      { key: 'incoming.meta', label: 'Saat', get: (t) => t.incoming.meta ?? '', set: (t, v) => ({ ...t, incoming: { ...t.incoming, meta: v } }) },
    ],
  },
  {
    section: 'Yazma alanı',
    fields: [
      { key: 'composer.bg', label: 'Arka plan', get: (t) => t.composer.bg ?? '', set: (t, v) => ({ ...t, composer: { ...t.composer, bg: v } }) },
      { key: 'composer.input', label: 'Giriş kutusu', get: (t) => t.composer.input ?? '', set: (t, v) => ({ ...t, composer: { ...t.composer, input: v } }) },
      { key: 'composer.inputText', label: 'Yazı', get: (t) => t.composer.inputText ?? '', set: (t, v) => ({ ...t, composer: { ...t.composer, inputText: v } }) },
      { key: 'composer.placeholder', label: 'Placeholder', get: (t) => t.composer.placeholder ?? '', set: (t, v) => ({ ...t, composer: { ...t.composer, placeholder: v } }) },
      { key: 'composer.send', label: 'Gönder butonu', get: (t) => t.composer.send ?? '', set: (t, v) => ({ ...t, composer: { ...t.composer, send: v } }) },
      { key: 'composer.sendText', label: 'Gönder ikonu', get: (t) => t.composer.sendText ?? '', set: (t, v) => ({ ...t, composer: { ...t.composer, sendText: v } }) },
      { key: 'composer.icon', label: 'Diğer ikonlar', get: (t) => t.composer.icon ?? '', set: (t, v) => ({ ...t, composer: { ...t.composer, icon: v } }) },
      { key: 'composer.border', label: 'Kenar rengi', get: (t) => t.composer.border ?? '', set: (t, v) => ({ ...t, composer: { ...t.composer, border: v } }) },
    ],
  },
];

export default function ChatThemeScreen() {
  return (
    <FeatureGate feature="module.messages" title="Sohbet teması">
      <ChatThemeScreenInner />
    </FeatureGate>
  );
}

function ChatThemeScreenInner() {
  const { theme } = useTheme();
  const params = useLocalSearchParams<{ conversationId?: string }>();
  const conversationId = params.conversationId ?? null;

  const prefsQuery = useChatThemePrefs();
  const saveConversation = useSaveConversationTheme(conversationId ?? '');
  const saveDefault = useSaveDefaultChatTheme();

  const initial = useMemo(() => {
    const prefs = prefsQuery.data;
    const resolved = resolveForConv(prefs, conversationId);
    if (resolved) {
      return clone(resolved);
    }
    // Varsayılan: ilk preset'ten başla (kullanıcı değiştirecek)
    return clone(CHAT_THEME_PRESETS[7]!); // Minimal White — temiz başlangıç
  }, [prefsQuery.data, conversationId]);

  const [draft, setDraft] = useState<ChatTheme | null>(null);
  const [tab, setTab] = useState<Tab>('themes');
  const [scope, setScope] = useState<Scope>(conversationId ? 'conversation' : 'global');
  const [activeField, setActiveField] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ct = draft ?? initial;

  const setTheme = (updater: (t: ChatTheme) => ChatTheme) => {
    setDraft((prev) => {
      const base = prev ?? initial;
      return updater(clone(base));
    });
  };

  const apply = async () => {
    setBusy(true);
    const result =
      scope === 'conversation' && conversationId
        ? await saveConversation.mutateAsync(ct)
        : await saveDefault.mutateAsync(ct);
    setBusy(false);
    if (result.ok) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } else {
      Alert.alert('Kaydedilemedi', 'Tema kaydedilirken bir sorun oluştu.');
    }
  };

  const reset = async () => {
    setBusy(true);
    const result =
      scope === 'conversation' && conversationId
        ? await saveConversation.mutateAsync(null)
        : await saveDefault.mutateAsync(null);
    setBusy(false);
    if (result.ok) {
      router.back();
    }
  };

  const pickPreset = (preset: ChatTheme) => {
    setDraft(clone(preset));
    void Haptics.selectionAsync();
  };

  const pickBackgroundImage = async () => {
    const assets = await pickMedia({ source: 'library', kind: 'image' });
    const asset = assets?.[0];
    if (!asset) {
      return;
    }
    setBusy(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        return;
      }
      const uploaded = await uploadMedia({
        bucket: 'posts',
        // r2-sign sahiplik kontrolü ilk yol parçasının uid olmasını şart
        // koşar; alt klasör yazılamaz.
        folder: user.id,
        uri: asset.uri,
        mime: asset.mimeType,
        fileName: asset.fileName ?? 'chat-theme.jpg',
      });
      if (!uploaded.ok) {
        Alert.alert('Yüklenemedi', 'Fotoğraf yüklenirken sorun oluştu.');
        return;
      }
      // Eski fotoğraf varsa depolamadan temizle.
      const previous = ct.background;
      if (previous.kind === 'image' && previous.image.path) {
        void removeMedia('posts', [previous.image.path]);
      }
      setTheme((t) => ({
        ...t,
        background: {
          kind: 'image',
          image: {
            path: uploaded.data.path,
            url: uploaded.data.publicUrl ?? uploaded.data.path,
            offsetX: 0,
            offsetY: 0,
            scale: 1,
            dim: 0.45,
          },
        },
      }));
    } finally {
      setBusy(false);
    }
  };

  const removeBackgroundImage = () => {
    setTheme((t) => {
      if (t.background.kind === 'image') {
        void removeMedia('posts', [t.background.image.path]);
      }
      return { ...t, background: { kind: 'color', color: '#F4F4F5' } };
    });
  };

  return (
    <Screen padded={false} background="background">
      <ScreenHeader title="Sohbeti Özelleştir" onBack={() => router.back()} />

      <View style={styles.previewWrap}>
        <ChatThemePreview theme={ct} height={280} />
      </View>

      {/* Sekmeler */}
      <View style={[styles.tabs, { borderBottomColor: theme.colors.border }]}>
        {(
          [
            ['themes', 'Temalar'],
            ['colors', 'Renkler'],
            ['background', 'Arka Plan'],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <Pressable
            key={key}
            onPress={() => setTab(key)}
            style={[styles.tab, tab === key && { borderBottomColor: theme.colors.primary, borderBottomWidth: 2 }]}
          >
            <AppText
              variant="body"
              color={tab === key ? 'primary' : 'textSecondary'}
              style={{ fontWeight: tab === key ? '700' : '500' }}
            >
              {label}
            </AppText>
          </Pressable>
        ))}
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {tab === 'themes' ? (
          <View style={styles.presetGrid}>
            {CHAT_THEME_PRESETS.map((preset) => {
              const bg = preset.background;
              const swatch =
                bg.kind === 'color'
                  ? bg.color
                  : bg.kind === 'gradient'
                    ? bg.from
                    : '#888';
              const active = ct.name === preset.name && !draft?.name?.startsWith('Özel');
              return (
                <Pressable
                  key={preset.name}
                  onPress={() => pickPreset(preset)}
                  style={[
                    styles.presetCard,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: active ? theme.colors.primary : theme.colors.border,
                      borderWidth: active ? 2 : StyleSheet.hairlineWidth,
                    },
                  ]}
                >
                  <View style={[styles.presetSwatch, { backgroundColor: swatch }]}>
                    {bg.kind === 'gradient' ? (
                      <LinearGradient
                        colors={[bg.from, bg.to]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={StyleSheet.absoluteFill}
                      />
                    ) : null}
                  </View>
                  <AppText variant="caption" color="text" style={{ fontWeight: '600' }}>
                    {preset.name}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {tab === 'colors' ? (
          <View style={styles.colorSections}>
            {COLOR_FIELDS.map(({ section, fields }) => (
              <View key={section} style={styles.colorSection}>
                <AppText variant="caption" color="textTertiary" style={{ fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                  {section}
                </AppText>
                {fields.map((field) => {
                  const raw = field.get(ct);
                  const fallback = field.get(initial);
                  const value = raw || fallback || '#888888';
                  const isOpen = activeField === field.key;
                  const pairBg = pairBackgroundFor(ct, field.key);
                  const warning =
                    pairBg && isTextField(field.key)
                      ? contrastRatio(value, pairBg)
                      : null;
                  return (
                    <View key={field.key}>
                      <Pressable
                        onPress={() => setActiveField(isOpen ? null : field.key)}
                        style={[styles.colorRow, { borderBottomColor: theme.colors.divider }]}
                      >
                        <View style={[styles.colorDot, { backgroundColor: value }]} />
                        <AppText variant="body" color="text" style={{ flex: 1 }}>
                          {field.label}
                        </AppText>
                        {warning !== null && warning < 3 ? (
                          <Ionicons name="warning-outline" size={15} color={theme.colors.warning} />
                        ) : null}
                        <Ionicons
                          name={isOpen ? 'chevron-up' : 'chevron-down'}
                          size={16}
                          color={theme.colors.textTertiary}
                        />
                      </Pressable>
                      {isOpen ? (
                        <View style={styles.pickerWrap}>
                          <ColorPicker
                            value={value}
                            onChange={(hex) =>
                              setTheme((t) => field.set(t, hex))
                            }
                            onCommit={() => undefined}
                          />
                          {field.key.includes('text') || field.key.includes('meta') || field.key.includes('tick') || field.key.includes('sendText') ? (
                            <ContrastHint textColor={value} />
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        ) : null}

        {tab === 'colors' ? (
          <RadiusControl
            value={ct.composer.radius}
            onChange={(radius) =>
              setTheme((t) => ({ ...t, composer: { ...t.composer, radius } }))
            }
          />
        ) : null}

        {tab === 'background' ? (
          <BackgroundTab
            theme={ct}
            setTheme={setTheme}
            onPickImage={pickBackgroundImage}
            onRemoveImage={removeBackgroundImage}
            busy={busy}
          />
        ) : null}
      </ScrollView>

      {/* Alt bar */}
      <View style={[styles.footer, { borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface }]}>
        {conversationId ? (
          <Pressable onPress={() => setScope(scope === 'conversation' ? 'global' : 'conversation')} style={styles.scopeRow}>
            <Ionicons
              name={scope === 'conversation' ? 'chatbubble-ellipses-outline' : 'globe-outline'}
              size={14}
              color={theme.colors.primary}
            />
            <AppText variant="caption" color="primary" style={{ fontWeight: '600' }}>
              {scope === 'conversation' ? 'Bu sohbet' : 'Tüm sohbetler'}
            </AppText>
            <AppText variant="caption" color="textTertiary">· değiştir</AppText>
          </Pressable>
        ) : null}
        <View style={styles.footerButtons}>
          <Button variant="ghost" onPress={() => router.back()} style={styles.footerBtn} label="Vazgeç" />
          <Button variant="secondary" onPress={reset} disabled={busy} style={styles.footerBtn} label="Sıfırla" />
          <Button onPress={apply} loading={busy} style={styles.footerBtn} label="Uygula" />
        </View>
      </View>
    </Screen>
  );
}

/** Giriş kutusu köşe yarıçapı seçici. */
function RadiusControl({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (radius: number) => void;
}) {
  const { theme } = useTheme();
  const options = [
    { radius: 6, label: 'Köşeli' },
    { radius: 14, label: 'Normal' },
    { radius: 22, label: 'Yuvarlak' },
    { radius: 999, label: 'Hap' },
  ];
  const current = value ?? 999;
  return (
    <View style={styles.radiusSection}>
      <AppText variant="caption" color="textTertiary" style={{ fontWeight: '700', textTransform: 'uppercase' }}>
        Giriş kutusu köşesi
      </AppText>
      <View style={styles.radiusRow}>
        {options.map((opt) => {
          const active = current === opt.radius;
          return (
            <Pressable
              key={opt.radius}
              onPress={() => onChange(opt.radius)}
              style={[
                styles.radiusBtn,
                {
                  backgroundColor: active ? theme.colors.primarySoft : theme.colors.surface,
                  borderColor: active ? theme.colors.primary : theme.colors.border,
                },
              ]}
            >
              <View
                style={[
                  styles.radiusPreview,
                  {
                    borderRadius: Math.min(opt.radius, 12),
                    backgroundColor: active ? theme.colors.primary : theme.colors.borderStrong,
                  },
                ]}
              />
              <AppText variant="caption" color={active ? 'primary' : 'textSecondary'}>
                {opt.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function ContrastHint({ textColor }: { textColor: string }) {
  const { theme } = useTheme();
  // Basit uyarı: çok açık veya çok koyu seçildiyse not düş
  const ratio = contrastRatio(textColor, '#FFFFFF');
  const ratioDark = contrastRatio(textColor, '#0B1020');
  const best = Math.max(ratio ?? 0, ratioDark ?? 0);
  if (best >= 4.5) {
    return null;
  }
  return (
    <View style={[styles.hint, { backgroundColor: theme.colors.warningSoft }]}>
      <Ionicons name="contrast-outline" size={13} color={theme.colors.warning} />
      <AppText variant="caption" color="warning">
        Bu renk bazı zeminlerde okunabilirliği düşürebilir.
      </AppText>
    </View>
  );
}

function BackgroundTab({
  theme: chatTheme,
  setTheme,
  onPickImage,
  onRemoveImage,
  busy,
}: {
  theme: ChatTheme;
  setTheme: (updater: (t: ChatTheme) => ChatTheme) => void;
  onPickImage: () => void;
  onRemoveImage: () => void;
  busy: boolean;
}) {
  const { theme } = useTheme();
  const bg = chatTheme.background;

  const setBg = (b: ChatThemeBackground) => setTheme((t) => ({ ...t, background: b }));

  // Fotoğraf önizlemesinde sürükleyerek konumlandırma.
  const bgRef = useRef(bg);
  const setThemeRef = useRef(setTheme);
  const dragStart = useRef({ x: 0, y: 0 });
  useEffect(() => {
    bgRef.current = bg;
    setThemeRef.current = setTheme;
  });

  const imagePan = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () =>
          bgRef.current.kind === 'image' && Boolean(bgRef.current.image.url),
        onMoveShouldSetPanResponder: () =>
          bgRef.current.kind === 'image' && Boolean(bgRef.current.image.url),
        onPanResponderGrant: () => {
          const b = bgRef.current;
          if (b.kind === 'image') {
            dragStart.current = { x: b.image.offsetX, y: b.image.offsetY };
          }
        },
        onPanResponderMove: (_e, g) => {
          const b = bgRef.current;
          if (b.kind !== 'image') {
            return;
          }
          const clamp = (v: number) => Math.max(-160, Math.min(160, v));
          setThemeRef.current((t) => ({
            ...t,
            background: {
              ...b,
              image: {
                ...b.image,
                offsetX: clamp(dragStart.current.x + g.dx),
                offsetY: clamp(dragStart.current.y + g.dy),
              },
            },
          }));
        },
      }),
    [],
  );

  return (
    <View style={styles.bgTab}>
      <AppText variant="caption" color="textTertiary" style={{ fontWeight: '700', textTransform: 'uppercase' }}>
        Tür
      </AppText>
      <View style={styles.bgKindRow}>
        {(
          [
            ['color', 'Renk', 'color-palette-outline'],
            ['gradient', 'Degrade', 'rainbow-outline'],
            ['image', 'Fotoğraf', 'image-outline'],
          ] as const
        ).map(([kind, label, icon]) => (
          <Pressable
            key={kind}
            onPress={() => {
              if (kind === 'color') {
                setBg({ kind: 'color', color: bg.kind === 'color' ? bg.color : '#F4F4F5' });
              } else if (kind === 'gradient') {
                setBg(
                  bg.kind === 'gradient'
                    ? bg
                    : { kind: 'gradient', from: '#4F7CFF', to: '#8B5CF6' },
                );
              } else {
                // image: mevcut image yoksa placeholder ekle
                if (bg.kind !== 'image') {
                  setBg({
                    kind: 'image',
                    image: { path: '', url: '', offsetX: 0, offsetY: 0, scale: 1, dim: 0.45 },
                  });
                }
              }
            }}
            style={[
              styles.bgKindBtn,
              {
                backgroundColor: bg.kind === kind ? theme.colors.primarySoft : theme.colors.surface,
                borderColor: bg.kind === kind ? theme.colors.primary : theme.colors.border,
              },
            ]}
          >
            <Ionicons
              name={icon as never}
              size={18}
              color={bg.kind === kind ? theme.colors.primary : theme.colors.textSecondary}
            />
            <AppText variant="caption" color={bg.kind === kind ? 'primary' : 'textSecondary'}>
              {label}
            </AppText>
          </Pressable>
        ))}
      </View>

      {bg.kind === 'color' ? (
        <View style={styles.pickerWrap}>
          <ColorPicker
            value={bg.color}
            onChange={(hex) => setBg({ kind: 'color', color: hex })}
          />
        </View>
      ) : null}

      {bg.kind === 'gradient' ? (
        <View style={{ gap: 12 }}>
          <View style={styles.pickerWrap}>
            <AppText variant="caption" color="textSecondary">Başlangıç</AppText>
            <ColorPicker
              value={bg.from}
              onChange={(hex) => setBg({ ...bg, from: hex })}
            />
          </View>
          <View style={styles.pickerWrap}>
            <AppText variant="caption" color="textSecondary">Bitiş</AppText>
            <ColorPicker
              value={bg.to}
              onChange={(hex) => setBg({ ...bg, to: hex })}
            />
          </View>
        </View>
      ) : null}

      {bg.kind === 'image' ? (
        <View style={{ gap: 12 }}>
          {bg.image.url ? (
            <View style={styles.imagePreviewWrap} {...imagePan.panHandlers}>
              <Image
                source={{ uri: bg.image.url }}
                style={[
                  styles.imagePreview,
                  {
                    transform: [
                      { translateX: bg.image.offsetX },
                      { translateY: bg.image.offsetY },
                      { scale: bg.image.scale },
                    ],
                  },
                ]}
                contentFit="cover"
              />
              <Pressable onPress={onRemoveImage} style={styles.imageRemove}>
                <Ionicons name="trash-outline" size={14} color="#FFFFFF" />
              </Pressable>
              <View style={styles.imageHint} pointerEvents="none">
                <AppText variant="caption" color="#FFFFFF" style={{ fontSize: 10 }}>
                  Konumlandırmak için sürükle
                </AppText>
              </View>
            </View>
          ) : null}
          <Button
            variant="secondary"
            onPress={onPickImage}
            loading={busy}
            label={bg.image.url ? 'Fotoğrafı değiştir' : 'Galeriden seç'}
            leftIcon={<Ionicons name="image-outline" size={16} color={theme.colors.text} />}
          />

          {bg.image.url ? (
            <>
              <AppText variant="caption" color="textTertiary">Yakınlaştırma: %{Math.round(bg.image.scale * 100)}</AppText>
              <DimSlider
                value={(bg.image.scale - 1) / 1.5}
                onChange={(v) =>
                  setBg({ ...bg, image: { ...bg.image, scale: 1 + v * 1.5 } })
                }
              />
            </>
          ) : null}

          <AppText variant="caption" color="textTertiary">Karartma (okunabilirlik)</AppText>
          <DimSlider
            value={bg.image.dim}
            onChange={(v) =>
              setBg({ ...bg, image: { ...bg.image, dim: v } })
            }
          />
        </View>
      ) : null}

      {/* Scrim / okunabilirlik katmanı */}
      <View style={styles.scrimSection}>
        <AppText variant="caption" color="textTertiary" style={{ fontWeight: '700', textTransform: 'uppercase' }}>
          Okunabilirlik katmanı
        </AppText>
        <View style={styles.scrimRow}>
          <View style={styles.pickerWrap}>
            <ColorPicker
              value={chatTheme.scrim ?? '#000000'}
              onChange={(hex) => setTheme((t) => ({ ...t, scrim: hex }))}
            />
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="caption" color="textSecondary">Şeffaflık: %{Math.round(chatTheme.scrimOpacity * 100)}</AppText>
            <DimSlider
              value={chatTheme.scrimOpacity}
              onChange={(v) => setTheme((t) => ({ ...t, scrimOpacity: v }))}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

/** Basit yatay sürgü (slider paketi yok). */
function DimSlider({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);

  const update = (x: number) => {
    if (width <= 0) {
      return;
    }
    onChange(Math.max(0, Math.min(1, x / width)));
  };

  return (
    <View
      style={[styles.sliderTrack, { backgroundColor: theme.colors.border }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <View
        style={[
          styles.sliderFill,
          { width: `${value * 100}%`, backgroundColor: theme.colors.primary },
        ]}
      />
      <Pressable
        style={styles.sliderHit}
        onPressIn={(e) => {
          setDragging(true);
          update(e.nativeEvent.locationX);
        }}
        onPress={(e) => update(e.nativeEvent.locationX)}
        onPressOut={() => setDragging(false)}
        onTouchMove={(e) => {
          if (dragging) {
            update(e.nativeEvent.locationX);
          }
        }}
      />
      <View
        pointerEvents="none"
        style={[styles.sliderThumb, { left: `${value * 100}%`, backgroundColor: theme.colors.primary }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  previewWrap: { paddingHorizontal: 16, paddingTop: 8 },
  tabs: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, marginTop: 12 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 10 },
  scrollContent: { padding: 16, paddingBottom: 32, gap: 16 },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  presetCard: {
    width: '31%',
    borderRadius: 12,
    padding: 8,
    alignItems: 'center',
    gap: 6,
  },
  presetSwatch: {
    width: '100%',
    height: 44,
    borderRadius: 8,
    overflow: 'hidden',
  },
  colorSections: { gap: 20 },
  colorSection: { gap: 2 },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  colorDot: { width: 22, height: 22, borderRadius: 11, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(128,128,128,0.4)' },
  pickerWrap: {
    backgroundColor: 'rgba(128,128,128,0.08)',
    borderRadius: 12,
    padding: 12,
    marginVertical: 8,
  },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 8,
    padding: 8,
    marginTop: 8,
  },
  radiusSection: { gap: 10 },
  radiusRow: { flexDirection: 'row', gap: 8 },
  radiusBtn: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  radiusPreview: { width: 26, height: 18 },
  bgTab: { gap: 16 },
  bgKindRow: { flexDirection: 'row', gap: 8 },
  bgKindBtn: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  imagePreviewWrap: { borderRadius: 12, overflow: 'hidden', height: 140 },
  imagePreview: { width: '100%', height: '100%' },
  imageRemove: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 14,
    padding: 6,
  },
  imageHint: {
    position: 'absolute',
    bottom: 8,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scrimSection: { gap: 10 },
  scrimRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  sliderTrack: {
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    overflow: 'hidden',
    marginTop: 6,
  },
  sliderFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 14 },
  sliderHit: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  sliderThumb: {
    position: 'absolute',
    top: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    marginLeft: -10,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 16,
    gap: 8,
  },
  scopeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center' },
  footerButtons: { flexDirection: 'row', gap: 8 },
  footerBtn: { flex: 1 },
});
