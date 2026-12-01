import { useCallback, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import {
  reportLiveStream,
  type LiveReportCategory,
} from '../services/live-mod-service';

const CATEGORIES: { key: LiveReportCategory; label: string }[] = [
  { key: 'inappropriate', label: 'Uygunsuz içerik' },
  { key: 'harassment', label: 'Taciz veya zorbalık' },
  { key: 'hate', label: 'Nefret söylemi' },
  { key: 'violence', label: 'Şiddet veya tehlikeli davranış' },
  { key: 'sexual', label: 'Cinsel içerik' },
  { key: 'spam', label: 'Spam veya dolandırıcılık' },
  { key: 'copyright', label: 'Telif hakkı ihlali' },
  { key: 'other', label: 'Diğer' },
];

/**
 * Canlı yayın bildirme akışı: kategori seçimi → isteğe bağlı açıklama →
 * `live_stream_report_add` RPC'si. Hız sınırı sunucudadır.
 */
export function LiveReportSheet({
  visible,
  streamId,
  onClose,
}: {
  visible: boolean;
  streamId: string;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState<LiveReportCategory | null>(null);
  const [description, setDescription] = useState('');
  const [sending, setSending] = useState(false);

  const reset = useCallback(() => {
    setCategory(null);
    setDescription('');
    setSending(false);
  }, []);

  const close = useCallback(() => {
    reset();
    onClose();
  }, [onClose, reset]);

  const submit = useCallback(async () => {
    if (!category || sending) {
      return;
    }
    haptics.tap();
    setSending(true);
    const result = await reportLiveStream({
      streamId,
      category,
      description: description.trim() || undefined,
    });
    setSending(false);
    if (result.ok) {
      haptics.success();
      close();
      Alert.alert('Bildirildi', 'Moderasyon ekibine iletildi. Teşekkürler.');
    } else {
      Alert.alert('Bildirim gönderilemedi', result.error.message);
    }
  }, [category, close, description, sending, streamId]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} />
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface,
              paddingBottom: insets.bottom + 16,
            },
          ]}
        >
          <AppText variant="h3" align="center">
            {category ? 'Açıklama (opsiyonel)' : 'Yayını bildir'}
          </AppText>
          <AppText variant="caption" color="textSecondary" align="center">
            {category
              ? 'Ek bilgi verirsen moderasyon daha hızlı inceleyebilir.'
              : 'Bir neden seç; ekibimiz inceleyecek.'}
          </AppText>

          {!category ? (
            <View style={styles.categoryList}>
              {CATEGORIES.map((item) => (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  onPress={() => {
                    haptics.tap();
                    setCategory(item.key);
                  }}
                  style={({ pressed }) => [
                    styles.categoryRow,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surfaceMuted
                        : theme.colors.inputBackground,
                    },
                  ]}
                >
                  <AppText variant="body">{item.label}</AppText>
                </Pressable>
              ))}
            </View>
          ) : (
            <>
              <TextInput
                value={description}
                onChangeText={setDescription}
                placeholder="Ne oldu? (isteğe bağlı)"
                placeholderTextColor={theme.colors.textTertiary}
                maxLength={500}
                multiline
                style={[
                  styles.input,
                  {
                    color: theme.colors.text,
                    backgroundColor: theme.colors.inputBackground,
                    borderColor: theme.colors.border,
                  },
                ]}
              />
              <Button
                label={sending ? 'Gönderiliyor…' : 'Bildirimi Gönder'}
                loading={sending}
                onPress={() => void submit()}
              />
              <Button label="Vazgeç" variant="ghost" onPress={close} />
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    gap: 10,
    maxHeight: '75%',
  },
  categoryList: { gap: 8, marginTop: 8 },
  categoryRow: {
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  input: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 90,
    textAlignVertical: 'top',
    fontSize: 15,
    marginTop: 8,
  },
});
