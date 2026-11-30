import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Card } from '@/components/ui';
import { useRouter } from '@/utils/router';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import type { WelcomeSteps } from '../services/welcome-service';
import { useWelcomeStatus } from '../hooks/use-welcome';

type StepKey = keyof WelcomeSteps;

const STEPS: {
  key: StepKey;
  label: string;
  hint: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  route: string;
}[] = [
  {
    key: 'avatar',
    label: 'Profil fotoğrafı ekle',
    hint: 'İnsanlar seni tanısın',
    icon: 'camera-outline',
    route: '/settings/edit-profile',
  },
  {
    key: 'bio',
    label: 'Kendini tanıt',
    hint: 'Kısa bir bio yaz',
    icon: 'document-text-outline',
    route: '/settings/edit-profile',
  },
  {
    key: 'city',
    label: 'Şehrini belirt',
    hint: 'Yakınındaki topluluğu bul',
    icon: 'location-outline',
    route: '/settings/edit-profile',
  },
  {
    key: 'post',
    label: 'İlk gönderini paylaş',
    hint: 'Kendini anlat veya soru sor',
    icon: 'create-outline',
    route: '/compose/post',
  },
  {
    key: 'follow',
    label: 'Birini takip et',
    hint: 'İlgi alanından biri bul',
    icon: 'people-outline',
    route: '/discover',
  },
];

/**
 * Yeni üyeye akışın üstünde gösterilen karşılama kartı.
 * Sunucu `welcome_my_status` bayrakları kapalıyken `visible:false` döner;
 * tüm adımlar tamamlanınca veya 14 gün geçince kendini gizler.
 */
export function WelcomeCard() {
  const { theme } = useTheme();
  const router = useRouter();
  const status = useWelcomeStatus();
  const [dismissed, setDismissed] = useState(false);

  const data = status.data;
  if (dismissed || !data?.visible || !data.is_new || data.completed || !data.steps) {
    return null;
  }

  const doneCount = STEPS.filter((step) => data.steps?.[step.key]).length;

  return (
    <Card padding={14} style={styles.card}>
      <View style={styles.header}>
        <View style={[styles.headerIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="hand-left-outline" size={20} color={theme.colors.primaryDeep} />
        </View>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">Hoş geldin!</AppText>
          <AppText variant="caption" color="textSecondary">
            Profili tamamla, topluluğa katıl — {doneCount}/{STEPS.length} adım
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kapat"
          hitSlop={8}
          onPress={() => {
            haptics.tap();
            setDismissed(true);
          }}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
        >
          <Ionicons name="close" size={18} color={theme.colors.textTertiary} />
        </Pressable>
      </View>

      <View style={styles.steps}>
        {STEPS.map((step) => {
          const done = Boolean(data.steps?.[step.key]);
          return (
            <Pressable
              key={step.key}
              accessibilityRole="button"
              accessibilityLabel={step.label}
              onPress={() => {
                haptics.tap();
                router.push(step.route as never);
              }}
              style={({ pressed }) => [
                styles.step,
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <View
                style={[
                  styles.stepIcon,
                  {
                    backgroundColor: done
                      ? theme.colors.successSoft
                      : theme.colors.surfaceMuted,
                  },
                ]}
              >
                <Ionicons
                  name={done ? 'checkmark' : step.icon}
                  size={15}
                  color={done ? theme.colors.success : theme.colors.textSecondary}
                />
              </View>
              <View style={styles.flex}>
                <AppText
                  variant="body"
                  color={done ? 'textTertiary' : 'text'}
                  style={done ? styles.stepDone : undefined}
                >
                  {step.label}
                </AppText>
                {!done ? (
                  <AppText variant="caption" color="textTertiary">
                    {step.hint}
                  </AppText>
                ) : null}
              </View>
              {!done ? (
                <Ionicons name="chevron-forward" size={15} color={theme.colors.textTertiary} />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 20, marginBottom: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  headerIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1 },
  steps: { marginTop: 12, gap: 4 },
  step: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 12,
  },
  stepIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDone: { textDecorationLine: 'line-through' },
});
