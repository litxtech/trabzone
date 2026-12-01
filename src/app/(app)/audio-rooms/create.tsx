import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText, Button, Screen, ScreenHeader } from '@/components/ui';
import { createAudioRoom } from '@/features/audio-rooms/services/audio-room-service';
import { useRouter } from '@/utils/router';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

const TYPES = [
  {
    key: 'public',
    label: 'Herkese açık',
    hint: 'Herkes keşfedebilir ve katılabilir.',
    icon: 'globe-outline' as const,
  },
  {
    key: 'followers',
    label: 'Takipçilere açık',
    hint: 'Yalnızca takipçilerin katılabilir.',
    icon: 'people-outline' as const,
  },
  {
    key: 'private',
    label: 'Özel oda',
    hint: 'Yalnızca davet ettiğin kişiler katılabilir.',
    icon: 'lock-closed-outline' as const,
  },
] as const;

type RoomTypeKey = (typeof TYPES)[number]['key'];

/** Yeni ses odası oluşturma ekranı. */
export default function CreateAudioRoomScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [roomType, setRoomType] = useState<RoomTypeKey>('public');
  const [busy, setBusy] = useState(false);

  const canSubmit = title.trim().length >= 2 && !busy;

  const submit = async () => {
    if (!canSubmit) {
      return;
    }
    setBusy(true);
    const result = await createAudioRoom({
      title: title.trim(),
      roomType,
      description: description.trim() || undefined,
    });
    setBusy(false);
    if (result.ok) {
      router.replace(`/audio-room/${result.data.id}?joined=1` as never);
    } else {
      Alert.alert('Oda oluşturulamadı', result.error.message);
    }
  };

  return (
    <Screen>
      <ScreenHeader title="Oda oluştur" />
      <View style={styles.form}>
        {/* Hero: marka gradyanı üzerinde mikrofon rozeti */}
        <LinearGradient
          colors={[theme.colors.primary, theme.colors.accent]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.hero}
        >
          <View style={styles.heroIcon}>
            <Ionicons name="mic" size={26} color="#FFFFFF" />
          </View>
          <View style={styles.heroText}>
            <AppText variant="bodyStrong" color="#FFFFFF">
              Sesli sohbet başlat
            </AppText>
            <AppText variant="caption" color="rgba(255,255,255,0.85)">
              Dinleyiciler mikrofon istemeden katılır; sen sahneyi yönetirsin.
            </AppText>
          </View>
        </LinearGradient>

        <View style={styles.field}>
          <AppText variant="label" color="textSecondary">
            Oda adı
          </AppText>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Örn: Akşam sohbeti"
            placeholderTextColor={theme.colors.textTertiary}
            maxLength={60}
            style={[
              styles.input,
              {
                backgroundColor: theme.colors.inputBackground,
                borderColor: theme.colors.border,
                color: theme.colors.text,
              },
            ]}
          />
        </View>

        <View style={styles.field}>
          <AppText variant="label" color="textSecondary">
            Açıklama (opsiyonel)
          </AppText>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Bu odada ne konuşulacak?"
            placeholderTextColor={theme.colors.textTertiary}
            maxLength={200}
            multiline
            style={[
              styles.input,
              styles.textarea,
              {
                backgroundColor: theme.colors.inputBackground,
                borderColor: theme.colors.border,
                color: theme.colors.text,
              },
            ]}
          />
        </View>

        <View style={styles.field}>
          <AppText variant="label" color="textSecondary">
            Oda türü
          </AppText>
          <View style={styles.typeList}>
            {TYPES.map((type) => {
              const active = roomType === type.key;
              return (
                <Pressable
                  key={type.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    haptics.selection();
                    setRoomType(type.key);
                  }}
                  style={({ pressed }) => [
                    styles.typeCard,
                    {
                      backgroundColor: active
                        ? theme.colors.primarySoft
                        : theme.colors.surfaceMuted,
                      borderColor: active ? theme.colors.primary : theme.colors.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.typeIcon,
                      {
                        backgroundColor: active
                          ? theme.colors.primary
                          : theme.colors.surfaceElevated,
                      },
                    ]}
                  >
                    <Ionicons
                      name={type.icon}
                      size={17}
                      color={active ? '#FFFFFF' : theme.colors.textSecondary}
                    />
                  </View>
                  <View style={styles.typeText}>
                    <AppText variant="bodyStrong">{type.label}</AppText>
                    <AppText variant="caption" color="textSecondary">
                      {type.hint}
                    </AppText>
                  </View>
                  <View
                    style={[
                      styles.radio,
                      {
                        borderColor: active ? theme.colors.primary : theme.colors.borderStrong,
                      },
                      active && { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
                    ]}
                  >
                    {active ? <Ionicons name="checkmark" size={12} color="#FFFFFF" /> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        <Button
          label={busy ? 'Oda açılıyor...' : 'Odayı başlat'}
          onPress={() => void submit()}
          disabled={!canSubmit}
          loading={busy}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { paddingHorizontal: 16, paddingTop: 12, gap: 18 },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 20,
    padding: 18,
  },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  heroText: { flex: 1, gap: 3 },
  field: { gap: 8 },
  input: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  textarea: { minHeight: 90, textAlignVertical: 'top' },
  typeList: { gap: 10 },
  typeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
  },
  typeIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeText: { flex: 1, gap: 2 },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
