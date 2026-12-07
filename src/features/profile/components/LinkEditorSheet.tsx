import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, TextField } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import type { ProfileLink } from '../services/profile-service';
import {
  formatWhatsAppNumber,
  normalizeLinkUrl,
  normalizeWhatsAppNumber,
  PROFILE_LINK_TITLE_LIMIT,
  PROFILE_LINK_URL_LIMIT,
  PROFILE_PLATFORMS,
  whatsAppDigitsFromUrl,
  type ProfileLinkPlatform,
} from '../utils/profile-links';

export type LinkEditorSheetProps = {
  visible: boolean;
  /** Düzenlenen bağlantı; null ise yeni bağlantı ekleniyor. */
  link: ProfileLink | null;
  /** Bağlantı sayısı üst sınırına ulaşıldıysa ekleme kapalı. */
  atLimit: boolean;
  onClose: () => void;
  onSave: (link: ProfileLink) => void;
  onDelete?: () => void;
};

export function LinkEditorSheet({
  visible,
  link,
  atLimit,
  onClose,
  onSave,
  onDelete,
}: LinkEditorSheetProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [phone, setPhone] = useState('');
  const [platform, setPlatform] = useState<ProfileLinkPlatform | null>(null);
  const [errors, setErrors] = useState<{ title?: string; url?: string; phone?: string }>({});

  // Modal her açılışta formu sıfırlar — effect yerine render sırasında
  // prop değişimine bağlı state düzeltmesi (react.dev "adjusting state").
  const [prevVisible, setPrevVisible] = useState(visible);
  const [prevLink, setPrevLink] = useState(link);
  if (visible !== prevVisible || link !== prevLink) {
    setPrevVisible(visible);
    setPrevLink(link);
    if (visible) {
      setTitle(link?.title ?? '');
      setUrl(link?.url ?? '');
      setPhone(whatsAppDigitsFromUrl(link?.url ?? '') ?? '');
      setPlatform(link?.platform ?? null);
      setErrors({});
    }
  }

  const isEdit = link !== null;
  const isWhatsApp = platform === 'whatsapp';
  const waDigits = isWhatsApp ? normalizeWhatsAppNumber(phone) : null;

  const selectPlatform = (key: ProfileLinkPlatform) => {
    haptics.selection();
    const next = platform === key ? null : key;
    setPlatform(next);
    if (next === 'whatsapp' && !title.trim()) {
      setTitle('WhatsApp');
    }
  };

  const submit = () => {
    const nextTitle = title.trim();
    const nextErrors: { title?: string; url?: string; phone?: string } = {};
    if (nextTitle.length < 1 || nextTitle.length > PROFILE_LINK_TITLE_LIMIT) {
      nextErrors.title = `Başlık 1-${PROFILE_LINK_TITLE_LIMIT} karakter olmalı.`;
    }
    let nextUrl = '';
    if (isWhatsApp) {
      if (!waDigits) {
        nextErrors.phone = 'Geçerli bir telefon numarası gir (ülke koduyla veya 05xx…).';
      } else {
        nextUrl = `https://wa.me/${waDigits}`;
      }
    } else {
      nextUrl = normalizeLinkUrl(url);
      if (!/^https?:\/\/[^\s]+\.[^\s]+/.test(nextUrl) || nextUrl.length > PROFILE_LINK_URL_LIMIT) {
        nextErrors.url = 'Geçerli bir https:// adresi gir.';
      }
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      haptics.error();
      return;
    }
    haptics.success();
    onSave({ title: nextTitle, url: nextUrl, platform });
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kapat"
          style={[styles.backdrop, { backgroundColor: theme.colors.overlay }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              borderTopLeftRadius: theme.radius.xl,
              borderTopRightRadius: theme.radius.xl,
              paddingBottom: insets.bottom + 16,
            },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.head}>
            <AppText variant="h3">{isEdit ? 'Bağlantıyı düzenle' : 'Bağlantı ekle'}</AppText>
            <AppText variant="caption" color="textSecondary">
              Profilinde başlıklı bir bağlantı olarak görünür.
            </AppText>
          </View>

          <ScrollView
            style={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <AppText variant="label" color="textSecondary">
              Platform
            </AppText>
            <View style={styles.platforms}>
              {PROFILE_PLATFORMS.map((item) => {
                const active = platform === item.key;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected: active }}
                    onPress={() => selectPlatform(item.key)}
                    style={[
                      styles.platformChip,
                      {
                        borderColor: active ? item.color : theme.colors.border,
                        backgroundColor: active
                          ? `${item.color}14`
                          : theme.colors.surfaceMuted,
                        borderRadius: theme.radius.md,
                      },
                    ]}
                  >
                    <Ionicons
                      name={item.icon}
                      size={17}
                      color={active ? item.color : theme.colors.textSecondary}
                    />
                    <AppText
                      variant="caption"
                      color={active ? 'text' : 'textSecondary'}
                      style={styles.platformLabel}
                    >
                      {item.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>

            <TextField
              label="Başlık"
              value={title}
              onChangeText={setTitle}
              error={errors.title}
              placeholder="Örn. Instagram sayfam"
              maxLength={PROFILE_LINK_TITLE_LIMIT + 10}
              leftIcon="text-outline"
            />
            {isWhatsApp ? (
              <>
                <TextField
                  label="WhatsApp numarası"
                  value={phone}
                  onChangeText={setPhone}
                  error={errors.phone}
                  placeholder="+90 555 123 45 67 veya 0555 123 45 67"
                  keyboardType="phone-pad"
                  autoCorrect={false}
                  maxLength={25}
                  leftIcon="logo-whatsapp"
                />
                {phone.trim().length > 0 ? (
                  <View style={styles.waPreview}>
                    <Ionicons
                      name="logo-whatsapp"
                      size={14}
                      color={waDigits ? '#25D366' : theme.colors.textTertiary}
                    />
                    <AppText
                      variant="caption"
                      color={waDigits ? 'textSecondary' : 'danger'}
                      style={styles.waPreviewText}
                    >
                      {waDigits
                        ? `wa.me/${waDigits} → ${formatWhatsAppNumber(waDigits)}`
                        : 'Numara tanınmadı — ülke kodunu ekleyin (örn. +90…).'}
                    </AppText>
                  </View>
                ) : null}
              </>
            ) : (
              <TextField
                label="Bağlantı"
                value={url}
                onChangeText={setUrl}
                error={errors.url}
                placeholder="https://ornek.com"
                keyboardType="url"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={PROFILE_LINK_URL_LIMIT + 10}
                leftIcon="link-outline"
              />
            )}

            {isEdit && onDelete ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Bağlantıyı sil"
                onPress={() => {
                  haptics.tap();
                  onDelete();
                }}
                style={({ pressed }) => [styles.deleteRow, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="trash-outline" size={17} color={theme.colors.danger} />
                <AppText variant="label" color="danger">
                  Bağlantıyı sil
                </AppText>
              </Pressable>
            ) : null}

            <View style={styles.actions}>
              <Button
                label="Vazgeç"
                variant="secondary"
                onPress={onClose}
                style={styles.flex}
              />
              <Button
                label={isEdit ? 'Kaydet' : 'Ekle'}
                onPress={submit}
                disabled={!isEdit && atLimit}
                style={styles.flex}
              />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  sheet: {
    maxHeight: '88%',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0,0,0,0.08)',
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(120,130,150,0.35)',
    marginBottom: 12,
  },
  head: { gap: 3, marginBottom: 14 },
  scroll: { flexGrow: 0 },
  platforms: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  platformChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
  },
  platformLabel: { fontWeight: '600' },
  waPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: -8,
    marginBottom: 12,
  },
  waPreviewText: { flexShrink: 1 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 16 },
  flex: { flex: 1 },
  deleteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 13,
    marginTop: 6,
  },
});
