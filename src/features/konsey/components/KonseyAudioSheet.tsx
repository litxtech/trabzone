import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui';
import { expoAudioModule } from '@/features/messaging/voice/expo-audio';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import type { KonseyAudioOutput } from '../audio/konsey-audio';
import { useKonseyPrefs, useKonseySession } from '../konsey-store';
import {
  listKonseyAudioOutputs,
  setKonseyAudioPrefs,
  setKonseyDeafened,
  setKonseyOutput,
  showKonseyRoutePicker,
} from '../session/konsey-session';

/** "Diğer konuşanlar" seviye seçenekleri — fazla kısık değil, dengeli. */
const DUCK_LEVELS = [0.2, 0.35, 0.5] as const;
const VOLUME_STEP = 0.1;

function SectionTitle({ title }: { title: string }) {
  return (
    <AppText variant="label" color="textSecondary">
      {title}
    </AppText>
  );
}

/**
 * KONSEY ses ayarları menüsü — ekran başlığındaki seçenekler (≡)
 * düğmesinden açılır. Tüm ses kontrolleri tek kartta: ses aç/kapat,
 * ana seviye, konuşan önceliği (ilk söz alan tam ses) + kısık düzey,
 * çıkış seçimi ve mikrofon izni.
 */
export function KonseyAudioSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const deafened = useKonseyPrefs((state) => state.deafened);
  const duckEnabled = useKonseyPrefs((state) => state.duckEnabled);
  const duckLevel = useKonseyPrefs((state) => state.duckLevel);
  const masterVolume = useKonseyPrefs((state) => state.masterVolume);
  const outputId = useKonseyPrefs((state) => state.outputId);
  const joined = useKonseySession((state) => state.status === 'joined');

  const [outputs, setOutputs] = useState<KonseyAudioOutput[]>([]);
  const [micGranted, setMicGranted] = useState<boolean | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    void listKonseyAudioOutputs().then(setOutputs);
    if (Platform.OS !== 'web') {
      const audio = expoAudioModule();
      if (audio) {
        void audio.getRecordingPermissionsAsync().then(
          (result) => setMicGranted(result.granted),
          () => setMicGranted(null),
        );
      }
    }
  }, [visible]);

  const volumePct = Math.round(masterVolume * 100);

  const bumpVolume = (delta: number) => {
    haptics.tap();
    const next = Math.min(1, Math.max(0, Math.round((masterVolume + delta) * 10) / 10));
    setKonseyAudioPrefs({ masterVolume: next });
  };

  const requestMic = async () => {
    const audio = expoAudioModule();
    if (!audio) {
      return;
    }
    haptics.tap();
    const current = await audio.getRecordingPermissionsAsync().catch(() => null);
    if (current?.granted) {
      setMicGranted(true);
      return;
    }
    const response = await audio.requestRecordingPermissionsAsync().catch(() => null);
    setMicGranted(response?.granted ?? false);
    if (!response?.granted) {
      Alert.alert(
        'Mikrofon izni gerekli',
        'Konseyde konuşabilmek için mikrofon izni vermen gerekiyor.',
        [
          { text: 'Vazgeç', style: 'cancel' },
          { text: 'Ayarları aç', onPress: () => void Linking.openSettings() },
        ],
      );
    }
  };

  const rowBorder = { borderBottomColor: theme.colors.divider };
  const switchProps = {
    trackColor: { true: theme.colors.primary },
    ios_backgroundColor: theme.colors.divider,
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              paddingBottom: insets.bottom + 14,
            },
          ]}
        >
          <View style={styles.headRow}>
            <View style={[styles.headBadge, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons name="options-outline" size={19} color={theme.colors.primary} />
            </View>
            <View style={styles.headText}>
              <AppText variant="h3">Ses ayarları</AppText>
              <AppText variant="caption" color="textSecondary">
                Dinleme, konuşan önceliği ve çıkış kontrolleri
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Menüyü kapat"
              hitSlop={8}
              onPress={() => {
                haptics.tap();
                onClose();
              }}
              style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
            >
              <Ionicons name="close" size={20} color={theme.colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
            <View style={styles.section}>
              <SectionTitle title="Dinleme" />

              {/* Konsey sesi aç/kapat (deafen) */}
              <View style={[styles.row, rowBorder]}>
                <View style={[styles.rowIcon, { backgroundColor: theme.colors.inputBackground }]}>
                  <Ionicons
                    name={deafened ? 'volume-off-outline' : 'volume-high-outline'}
                    size={17}
                    color={theme.colors.primary}
                  />
                </View>
                <View style={styles.rowBody}>
                  <AppText variant="bodyStrong">Konsey sesi</AppText>
                  <AppText variant="caption" color="textSecondary">
                    Kapalıyken konuşanları görürsün ama duymazsın
                  </AppText>
                </View>
                <Switch
                  accessibilityLabel="Konsey sesi"
                  value={!deafened}
                  onValueChange={(value) => setKonseyDeafened(!value)}
                  {...switchProps}
                />
              </View>

              {/* Ana seviye */}
              <View style={[styles.row, rowBorder]}>
                <View style={[styles.rowIcon, { backgroundColor: theme.colors.inputBackground }]}>
                  <Ionicons name="megaphone-outline" size={17} color={theme.colors.primary} />
                </View>
                <View style={styles.rowBody}>
                  <AppText variant="bodyStrong">Ses seviyesi</AppText>
                  <AppText variant="caption" color="textSecondary">
                    Tüm konuşmacıların ortak yüksekliği
                  </AppText>
                </View>
                <View style={styles.stepper}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Sesi azalt"
                    disabled={volumePct <= 0}
                    hitSlop={6}
                    onPress={() => bumpVolume(-VOLUME_STEP)}
                    style={({ pressed }) => [{ opacity: volumePct <= 0 || pressed ? 0.4 : 1 }]}
                  >
                    <Ionicons name="remove-circle" size={26} color={theme.colors.primary} />
                  </Pressable>
                  <AppText variant="label" style={styles.stepperValue}>
                    %{volumePct}
                  </AppText>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Sesi artır"
                    disabled={volumePct >= 100}
                    hitSlop={6}
                    onPress={() => bumpVolume(VOLUME_STEP)}
                    style={({ pressed }) => [{ opacity: volumePct >= 100 || pressed ? 0.4 : 1 }]}
                  >
                    <Ionicons name="add-circle" size={26} color={theme.colors.primary} />
                  </Pressable>
                </View>
              </View>
            </View>

            <View style={styles.section}>
              <SectionTitle title="Konuşan önceliği" />

              {/* Ducking anahtarı */}
              <View style={[styles.row, rowBorder]}>
                <View style={[styles.rowIcon, { backgroundColor: theme.colors.inputBackground }]}>
                  <Ionicons name="ribbon-outline" size={17} color={theme.colors.primary} />
                </View>
                <View style={styles.rowBody}>
                  <AppText variant="bodyStrong">İlk söz alan yüksek duyulsun</AppText>
                  <AppText variant="caption" color="textSecondary">
                    İlk konuşan tam ses; aynı anda konuşanlar kısılır, ilk
                    konuşan bitirince seviyeleri geri gelir
                  </AppText>
                </View>
                <Switch
                  accessibilityLabel="Konuşan önceliği"
                  value={duckEnabled}
                  onValueChange={(value) => setKonseyAudioPrefs({ duckEnabled: value })}
                  {...switchProps}
                />
              </View>

              {/* Kısık ses düzeyi */}
              {duckEnabled ? (
                <View style={[styles.row, rowBorder]}>
                  <View style={[styles.rowIcon, { backgroundColor: theme.colors.inputBackground }]}>
                    <Ionicons name="trending-down-outline" size={17} color={theme.colors.primary} />
                  </View>
                  <View style={styles.rowBody}>
                    <AppText variant="bodyStrong">Diğer konuşanların seviyesi</AppText>
                    <View style={styles.chipRow}>
                      {DUCK_LEVELS.map((level) => {
                        const on = Math.abs(duckLevel - level) < 0.001;
                        return (
                          <Pressable
                            key={level}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on }}
                            accessibilityLabel={`Kısık seviye %${Math.round(level * 100)}`}
                            onPress={() => {
                              haptics.tap();
                              setKonseyAudioPrefs({ duckLevel: level });
                            }}
                            style={({ pressed }) => [
                              styles.chip,
                              {
                                backgroundColor: on
                                  ? theme.colors.primarySoft
                                  : theme.colors.inputBackground,
                                borderColor: on ? theme.colors.primary : theme.colors.border,
                                opacity: pressed ? 0.8 : 1,
                              },
                            ]}
                          >
                            <AppText variant="caption" color={on ? 'primary' : 'textSecondary'}>
                              %{Math.round(level * 100)}
                            </AppText>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                </View>
              ) : null}
            </View>

            <View style={styles.section}>
              <SectionTitle title="Ses çıkışı" />
              {outputs.length > 0 ? (
                outputs.map((output) => {
                  const on = outputId === output.id;
                  return (
                    <Pressable
                      key={output.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`${output.label} çıkışı`}
                      onPress={() => {
                        haptics.tap();
                        setKonseyOutput(output.id);
                      }}
                      style={({ pressed }) => [
                        styles.row,
                        rowBorder,
                        { opacity: pressed ? 0.7 : 1 },
                      ]}
                    >
                      <View style={[styles.rowIcon, { backgroundColor: theme.colors.inputBackground }]}>
                        <Ionicons
                          name={
                            output.id === 'speaker' || output.id === 'force_speaker'
                              ? 'volume-high-outline'
                              : output.id === 'bluetooth'
                                ? 'bluetooth-outline'
                                : output.id === 'headset'
                                  ? 'headset-outline'
                                  : 'phone-portrait-outline'
                          }
                          size={17}
                          color={theme.colors.primary}
                        />
                      </View>
                      <View style={styles.rowBody}>
                        <AppText variant="bodyStrong">{output.label}</AppText>
                      </View>
                      {on ? (
                        <Ionicons name="checkmark" size={18} color={theme.colors.primary} />
                      ) : null}
                    </Pressable>
                  );
                })
              ) : (
                <View style={[styles.row, rowBorder]}>
                  <View style={[styles.rowIcon, { backgroundColor: theme.colors.inputBackground }]}>
                    <Ionicons name="headset-outline" size={17} color={theme.colors.textTertiary} />
                  </View>
                  <View style={styles.rowBody}>
                    <AppText variant="bodyStrong" color="textSecondary">
                      {joined
                        ? 'Kullanılabilir çıkış bulunamadı'
                        : 'Çıkış seçimi için konseye katıl'}
                    </AppText>
                  </View>
                </View>
              )}

              {/* iOS: sistem rota seçici (AirPlay, kulaklık vb.) */}
              {Platform.OS === 'ios' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="AirPlay ve çıkış seçici"
                  onPress={() => {
                    haptics.tap();
                    void showKonseyRoutePicker();
                  }}
                  style={({ pressed }) => [styles.row, rowBorder, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <View style={[styles.rowIcon, { backgroundColor: theme.colors.inputBackground }]}>
                    <Ionicons name="tv-outline" size={17} color={theme.colors.primary} />
                  </View>
                  <View style={styles.rowBody}>
                    <AppText variant="bodyStrong">AirPlay ve çıkış seçici</AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
                </Pressable>
              ) : null}
            </View>

            {/* Mikrofon izni — söz alabilmek için gerekli */}
            {Platform.OS !== 'web' ? (
              <View style={styles.section}>
                <SectionTitle title="Mikrofon" />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Mikrofon iznini yönet"
                  onPress={() => void requestMic()}
                  style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <View style={[styles.rowIcon, { backgroundColor: theme.colors.inputBackground }]}>
                    <Ionicons
                      name={micGranted === false ? 'mic-off-outline' : 'mic-outline'}
                      size={17}
                      color={micGranted === false ? theme.colors.danger : theme.colors.primary}
                    />
                  </View>
                  <View style={styles.rowBody}>
                    <AppText variant="bodyStrong">Mikrofon izni</AppText>
                    <AppText variant="caption" color="textSecondary">
                      {micGranted === false
                        ? 'Verilmedi — konuşmak için izin gerekli'
                        : 'Söz almak için gerekli izin'}
                    </AppText>
                  </View>
                  <AppText
                    variant="caption"
                    color={micGranted === false ? 'danger' : 'success'}
                  >
                    {micGranted === null ? '—' : micGranted ? 'Verildi' : 'Verilmedi'}
                  </AppText>
                </Pressable>
              </View>
            ) : null}
          </ScrollView>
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
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingTop: 16,
    gap: 12,
    maxHeight: '82%',
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headText: { flex: 1, gap: 2 },
  scroll: { flexGrow: 0 },
  section: { gap: 4, marginTop: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepperValue: { minWidth: 44, textAlign: 'center' },
  chipRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
