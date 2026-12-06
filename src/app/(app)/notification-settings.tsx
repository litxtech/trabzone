import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  View,
} from 'react-native';

import { AppText, Button, Card, Screen, ScreenHeader } from '@/components/ui';
import { useCommunityName } from '@/features/community/hooks/use-community-name';
import { useKonseyName } from '@/features/konsey/hooks/use-konsey-name';
import {
  useNotificationPrefs,
  useSaveNotificationPrefs,
} from '@/features/notifications/hooks/use-notification-prefs';
import {
  NOTIFICATION_CHANNEL_LINKS,
  NOTIFICATION_KIND_GROUPS,
  type NotificationKindRow,
} from '@/features/notifications/notification-kinds';
import {
  currentPermission,
  registerForPush,
} from '@/features/notifications/push/push-registration';
import type {
  NotificationPrefs,
  NotificationPrefsInput,
} from '@/features/notifications/services/notifications-service';
import { useWebMeta } from '@/features/web/use-web-meta';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

type Permission = Awaited<ReturnType<typeof currentPermission>>;

const PERMISSION_TEXT: Record<Permission, string> = {
  granted: 'Bu cihazda bildirim izni verildi.',
  denied:
    'Bildirim izni reddedildi. Cihaz ayarlarından Trabzone için bildirimlere izin verebilirsiniz.',
  undetermined: 'Bildirimleri açtığınızda bu cihaz için izin istenecek.',
  unsupported:
    Platform.OS === 'web'
      ? 'Web tarayıcısında anlık bildirim desteklenmiyor. Bildirimler uygulama içi listeye düşer.'
      : 'Bu uygulama sürümünde anlık bildirim modülü yok. Güncel sürümü yükleyin.',
};

function toInput(prefs: NotificationPrefs): NotificationPrefsInput {
  return {
    push_enabled: prefs.push_enabled,
    sound_enabled: prefs.sound_enabled,
    quiet_hours_enabled: prefs.quiet_hours_enabled,
    quiet_start_hour: prefs.quiet_start_hour,
    quiet_end_hour: prefs.quiet_end_hour,
    likes: prefs.likes,
    comments: prefs.comments,
    follows: prefs.follows,
    messages: prefs.messages,
    orders: prefs.orders,
    support: prefs.support,
    muted_kinds: prefs.muted_kinds ?? [],
  };
}

function rowEnabled(value: NotificationPrefsInput, row: NotificationKindRow): boolean {
  if (row.legacy && !value[row.legacy]) {
    return false;
  }
  const muted = new Set(value.muted_kinds ?? []);
  return !row.kinds.some((kind) => muted.has(kind));
}

function toggleRow(
  value: NotificationPrefsInput,
  row: NotificationKindRow,
  next: boolean,
): NotificationPrefsInput {
  const muted = new Set(value.muted_kinds ?? []);
  for (const kind of row.kinds) {
    if (next) {
      muted.delete(kind);
    } else {
      muted.add(kind);
    }
  }
  const patch: Partial<NotificationPrefsInput> = { muted_kinds: [...muted] };
  if (row.legacy) {
    patch[row.legacy] = next;
  }
  return { ...value, ...patch };
}

export default function NotificationSettingsAllScreen() {
  return (
    <FeatureGate feature="module.notifications" title="Bildirim ayarları">
      <NotificationSettingsAllScreenInner />
    </FeatureGate>
  );
}

function NotificationSettingsAllScreenInner() {
  const { theme } = useTheme();
  const communityName = useCommunityName();
  const konseyName = useKonseyName();
  const rowLabel = (row: NotificationKindRow) =>
    row.id === 'community' ? communityName : row.id === 'konsey' ? konseyName : row.label;
  const router = useRouter();

  useWebMeta({
    title: 'Bildirim ayarları | Trabzone',
    description: 'Hangi bildirimleri almak istediğini tek tek açıp kapat.',
    path: '/notification-settings',
    noIndex: true,
  });

  const prefs = useNotificationPrefs();
  const save = useSaveNotificationPrefs();

  const [local, setLocal] = useState<NotificationPrefsInput | null>(null);
  const [permission, setPermission] = useState<Permission>('undetermined');
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Aynı anda birden fazla anahtar değiştirilirse istekler sırayla gider;
  // böylece sunucudaki son tercih her zaman kullanıcının gördüğü son durum olur.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // Aynı karede art arda dokunulan anahtarlar birbirinin değişikliğini ezmesin.
  const latest = useRef<NotificationPrefsInput | null>(null);

  useEffect(() => {
    let alive = true;
    void currentPermission().then((value) => {
      if (alive) setPermission(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  const value = local ?? (prefs.data ? toInput(prefs.data) : null);

  useEffect(() => {
    latest.current = value;
  }, [value]);

  const enqueue = useCallback(
    (next: NotificationPrefsInput) => {
      setPending((count) => count + 1);
      queue.current = queue.current.then(async () => {
        try {
          await save.mutateAsync(next);
          setError(null);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Tercih kaydedilemedi.');
          setLocal(null);
          void prefs.refetch();
        } finally {
          setPending((count) => Math.max(count - 1, 0));
        }
      });
    },
    [prefs, save],
  );

  const update = useCallback(
    (next: NotificationPrefsInput) => {
      latest.current = next;
      setLocal(next);
      setError(null);
      enqueue(next);
    },
    [enqueue],
  );

  const askPermission = useCallback(async () => {
    const result = await registerForPush({ prompt: true });
    setPermission(await currentPermission());
    if (!result.ok && result.reason !== 'unsupported') {
      setError(
        result.reason === 'denied'
          ? 'Cihaz izni verilmedi. Bildirimler yalnızca uygulama içinde görünür.'
          : 'Bu cihaz kaydedilemedi. Daha sonra tekrar denenecek.',
      );
    }
  }, []);

  const onTogglePush = async (next: boolean) => {
    const current = latest.current;
    if (!current) return;
    haptics.selection();
    update({ ...current, push_enabled: next });
    if (next && permission !== 'granted') {
      await askPermission();
    }
  };

  const onToggleRow = (row: NotificationKindRow, next: boolean) => {
    const current = latest.current;
    if (!current || row.locked) return;
    haptics.selection();
    update(toggleRow(current, row, next));
  };

  if (prefs.isLoading || !value) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="Bildirim ayarları" onBack={() => router.back()} />
        <View style={styles.center}>
          {prefs.isError ? (
            <>
              <AppText variant="body" color="textSecondary" align="center">
                Bildirim tercihleri yüklenemedi.
              </AppText>
              <Button label="Tekrar dene" variant="outline" onPress={() => void prefs.refetch()} />
            </>
          ) : (
            <ActivityIndicator color={theme.colors.primary} />
          )}
        </View>
      </Screen>
    );
  }

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <ScreenHeader
        title="Bildirim ayarları"
        subtitle={pending > 0 ? 'Kaydediliyor…' : 'Hangi bildirimleri almak istediğini seç'}
        onBack={() => router.back()}
      />

      <Card style={styles.masterCard}>
        <View style={styles.row}>
          <View style={[styles.rowIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="notifications-outline" size={19} color={theme.colors.primaryDeep} />
          </View>
          <View style={styles.flex}>
            <AppText variant="bodyStrong">Anlık bildirimler</AppText>
            <AppText variant="caption" color="textSecondary">
              Kapalıyken hiçbir tür için bu cihaza push gönderilmez; uygulama içi liste çalışmaya
              devam eder.
            </AppText>
          </View>
          <Switch
            accessibilityLabel="Anlık bildirimler"
            value={value.push_enabled}
            onValueChange={(next) => void onTogglePush(next)}
            trackColor={{ true: theme.colors.primary, false: theme.colors.border }}
          />
        </View>
      </Card>

      <View style={[styles.permission, { borderColor: theme.colors.border }]}>
        <Ionicons
          name={permission === 'granted' ? 'checkmark-circle-outline' : 'alert-circle-outline'}
          size={17}
          color={permission === 'granted' ? theme.colors.success : theme.colors.warning}
        />
        <AppText variant="caption" color="textSecondary" style={styles.flex}>
          {PERMISSION_TEXT[permission]}
        </AppText>
        {permission === 'denied' && Platform.OS !== 'web' ? (
          <Button
            label="Ayarlar"
            variant="ghost"
            size="sm"
            onPress={() => void Linking.openSettings()}
          />
        ) : null}
      </View>

      {NOTIFICATION_KIND_GROUPS.map((group) => (
        <View key={group.title} style={styles.group}>
          <AppText variant="overline" color="textTertiary" style={styles.groupTitle}>
            {group.title}
          </AppText>
          <Card padding={0}>
            {group.rows.map((row, index) => (
              <View key={row.id}>
                {index > 0 ? (
                  <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
                ) : null}
                <View style={styles.row}>
                  <View style={[styles.rowIcon, { backgroundColor: theme.colors.surfaceMuted }]}>
                    <Ionicons name={row.icon} size={18} color={theme.colors.primaryDeep} />
                  </View>
                  <View style={styles.flex}>
                    <AppText variant="bodyStrong">
                      {rowLabel(row)}
                    </AppText>
                    <AppText variant="caption" color="textTertiary">
                      {row.description}
                    </AppText>
                  </View>
                  {row.locked ? (
                    <View style={styles.locked}>
                      <Ionicons
                        name="lock-closed-outline"
                        size={14}
                        color={theme.colors.textTertiary}
                      />
                      <AppText variant="caption" color="textTertiary">
                        Açık
                      </AppText>
                    </View>
                  ) : (
                    <Switch
                      accessibilityLabel={rowLabel(row)}
                      value={rowEnabled(value, row)}
                      onValueChange={(next) => onToggleRow(row, next)}
                      trackColor={{ true: theme.colors.primary, false: theme.colors.border }}
                    />
                  )}
                </View>
              </View>
            ))}
          </Card>
        </View>
      ))}

      <View style={styles.group}>
        <AppText variant="overline" color="textTertiary" style={styles.groupTitle}>
          ÖZEL KANALLAR
        </AppText>
        <AppText variant="caption" color="textTertiary" style={styles.groupNote}>
          Deprem, Trabzonspor, eczane ve anlık haber bildirimlerinin ayrıntılı anahtarları kendi
          ekranlarındadır.
        </AppText>
        <Card padding={0}>
          {NOTIFICATION_CHANNEL_LINKS.map((item, index) => (
            <View key={item.id}>
              {index > 0 ? (
                <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.label}
                onPress={() => {
                  haptics.tap();
                  router.push(item.href as never);
                }}
                style={({ pressed }) => [
                  styles.row,
                  { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
                ]}
              >
                <View style={[styles.rowIcon, { backgroundColor: theme.colors.surfaceMuted }]}>
                  <Ionicons name={item.icon} size={18} color={theme.colors.primaryDeep} />
                </View>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">{item.label}</AppText>
                  <AppText variant="caption" color="textTertiary">
                    {item.description}
                  </AppText>
                </View>
                <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
              </Pressable>
            </View>
          ))}
        </Card>
      </View>

      {error ? (
        <View style={[styles.error, { backgroundColor: theme.colors.dangerSoft }]}>
          <Ionicons name="alert-circle-outline" size={15} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={styles.flex}>
            {error}
          </AppText>
        </View>
      ) : null}

      <Button
        label="Ses ve sessiz saat ayarları"
        variant="outline"
        size="sm"
        onPress={() => router.push('/settings/notifications' as never)}
      />

      <AppText variant="caption" color="textTertiary" style={styles.note}>
        Kapattığın türler uygulamanın tamamında geçerlidir: yeni bildirim oluşturulmaz, push
        gönderilmez ve geçmiş kayıtlar listede görünmez. Aynı hesabı kullandığın tüm cihazlarda
        geçerli olur. Güvenlik uyarıları her zaman açıktır.
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { paddingVertical: 48, paddingHorizontal: 24, gap: 14, alignItems: 'center' },
  masterCard: { marginTop: 4 },
  permission: {
    marginTop: 12,
    padding: 11,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  group: { marginTop: 20, gap: 8 },
  groupTitle: { paddingHorizontal: 4 },
  groupNote: { paddingHorizontal: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 54,
  },
  rowIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 54 },
  locked: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  error: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    padding: 11,
    borderRadius: 12,
    marginTop: 14,
  },
  note: { marginTop: 14, paddingHorizontal: 4, lineHeight: 17 },
});
