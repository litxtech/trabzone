import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

import { useModerationAction, type ModerationCall } from '../hooks/use-moderation';
import type { ModerationTarget } from '../types';

type Pending = {
  label: string;
  call: ModerationCall;
  /** Gerekçe zorunluysa reason adımına geçer; değilse onay diyaloğu sorar. */
  needsReason: boolean;
  destructive?: boolean;
  skipConfirm?: boolean;
};

type IconName = React.ComponentProps<typeof Ionicons>['name'];

type Item = Pending & { icon: IconName };

const SUSPEND_DURATIONS: { label: string; days: number | null; hours: number | null }[] = [
  { label: '1 saat', days: null, hours: 1 },
  { label: '24 saat', days: null, hours: 24 },
  { label: '7 gün', days: 7, hours: null },
  { label: '30 gün', days: 30, hours: null },
];

const KIND_LABEL: Record<ModerationTarget['kind'], string> = {
  post: 'Gönderi',
  reel: 'Reels',
  story: 'Hikâye',
  comment: 'Yorum',
  listing: 'İlan',
  real_estate: 'Emlak ilanı',
  ride_offer: 'Yolculuk ilanı',
  live_stream: 'Canlı yayın',
  user: 'Kullanıcı',
};

function contentItems(kind: ModerationTarget['kind']): Item[] {
  if (kind === 'post' || kind === 'reel') {
    const targetKind = kind;
    return [
      {
        label: `${KIND_LABEL[kind]}ı kaldır`,
        icon: 'trash-outline',
        destructive: true,
        needsReason: true,
        call: { kind: 'content', targetKind, action: 'remove' },
      },
      {
        label: 'İçeriği gizle',
        icon: 'eye-off-outline',
        destructive: true,
        needsReason: true,
        call: { kind: 'content', targetKind, action: 'hide' },
      },
      {
        label: 'Yeniden yayınla',
        icon: 'refresh-outline',
        needsReason: false,
        skipConfirm: true,
        call: { kind: 'content', targetKind, action: 'restore' },
      },
      {
        label: 'Yorumları kapat',
        icon: 'chatbubbles-outline',
        needsReason: false,
        skipConfirm: true,
        call: { kind: 'content', targetKind, action: 'lock_comments' },
      },
      {
        label: 'Yorumları aç',
        icon: 'chatbubble-ellipses-outline',
        needsReason: false,
        skipConfirm: true,
        call: { kind: 'content', targetKind, action: 'unlock_comments' },
      },
    ];
  }
  if (kind === 'story' || kind === 'comment') {
    const targetKind = kind;
    return [
      {
        label: `${KIND_LABEL[kind]}ı kaldır`,
        icon: 'trash-outline',
        destructive: true,
        needsReason: true,
        call: { kind: 'content', targetKind, action: 'remove' },
      },
      {
        label: 'İçeriği gizle',
        icon: 'eye-off-outline',
        destructive: true,
        needsReason: true,
        call: { kind: 'content', targetKind, action: 'hide' },
      },
      {
        label: 'Yeniden yayınla',
        icon: 'refresh-outline',
        needsReason: false,
        skipConfirm: true,
        call: { kind: 'content', targetKind, action: 'restore' },
      },
    ];
  }
  if (kind === 'listing') {
    return [
      {
        label: 'İlanı yayından kaldır',
        icon: 'trash-outline',
        destructive: true,
        needsReason: true,
        call: { kind: 'listing', action: 'remove' },
      },
      {
        label: 'İlanı geri yükle',
        icon: 'refresh-outline',
        needsReason: false,
        skipConfirm: true,
        call: { kind: 'listing', action: 'restore' },
      },
    ];
  }
  if (kind === 'real_estate') {
    return [
      {
        label: 'İlanı kaldır',
        icon: 'trash-outline',
        destructive: true,
        needsReason: false,
        call: { kind: 'real_estate' },
      },
    ];
  }
  if (kind === 'ride_offer') {
    return [
      {
        label: 'Yolculuk ilanını iptal et',
        icon: 'close-circle-outline',
        destructive: true,
        needsReason: true,
        call: { kind: 'ride_offer', action: 'cancel' },
      },
      {
        label: 'Sürücüyü askıya al',
        icon: 'car-outline',
        destructive: true,
        needsReason: true,
        call: { kind: 'ride_offer', action: 'suspend_driver' },
      },
    ];
  }
  if (kind === 'live_stream') {
    return [
      {
        label: 'Yayını sonlandır',
        icon: 'radio-outline',
        destructive: true,
        needsReason: false,
        call: { kind: 'live_stream' },
      },
    ];
  }
  return [];
}

function userItems(): Item[] {
  return [
    {
      label: 'Uyarı gönder',
      icon: 'alert-circle-outline',
      needsReason: true,
      call: { kind: 'user', action: 'warn' },
    },
    {
      label: 'Süreli askıya al',
      icon: 'time-outline',
      needsReason: true,
      call: { kind: 'user', action: 'suspend' },
    },
    {
      label: 'Kalıcı yasakla',
      icon: 'ban-outline',
      destructive: true,
      needsReason: true,
      call: { kind: 'user', action: 'ban' },
    },
    {
      label: 'Hesabı kısıtla',
      icon: 'lock-closed-outline',
      destructive: true,
      needsReason: true,
      call: { kind: 'user', action: 'restrict' },
    },
    {
      label: 'Yaptırımı kaldır',
      icon: 'checkmark-circle-outline',
      needsReason: false,
      skipConfirm: true,
      call: { kind: 'user', action: 'reactivate' },
    },
    {
      label: 'Profil fotoğrafını kaldır',
      icon: 'image-outline',
      needsReason: true,
      call: { kind: 'user', action: 'remove_avatar' },
    },
  ];
}

/**
 * Yetkili hesaplar için tek noktadan içerik + hesap moderasyonu.
 * Yönetim paneline gitmeden gönderi/Reels/hikâye/yorum, ilan, yolculuk
 * ilanı ve canlı yayın üzerinde işlem yapar; sahibine uyarı, saatlik /
 * günlük / haftalık / kalıcı yaptırım ve yaptırım kaldırma uygular.
 */
export function ModerationSheet({
  target,
  onClose,
}: {
  target: ModerationTarget | null;
  onClose: () => void;
}) {
  const { theme } = useTheme();

  return (
    <Modal visible={Boolean(target)} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.fill}
      >
        <Pressable
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]}
          accessibilityRole="button"
          accessibilityLabel="Kapat"
        />
        {target ? (
          <SheetBody key={`${target.kind}:${target.id}`} target={target} onClose={onClose} />
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SheetBody({ target, onClose }: { target: ModerationTarget; onClose: () => void }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const action = useModerationAction();

  const [step, setStep] = useState<'main' | 'durations' | 'reason'>('main');
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');

  const items = useMemo(() => contentItems(target.kind), [target.kind]);
  const showUserSection = Boolean(target.ownerId) || target.kind === 'user';
  const owner = target.ownerName?.trim() || 'kullanıcı';

  const run = (call: ModerationCall, reasonText: string | null) => {
    action.mutate(
      { target, call, reason: reasonText },
      {
        onSuccess: () => {
          Alert.alert('İşlem tamam', 'Moderasyon işlemi uygulandı ve denetim kaydına işlendi.');
          onClose();
        },
        onError: (error) => {
          Alert.alert('İşlem uygulanamadı', error.message);
          setStep('main');
          setPending(null);
        },
      },
    );
  };

  const pick = (item: Pending) => {
    if (item.needsReason) {
      setPending(item);
      setReason('');
      setStep('reason');
      return;
    }
    if (item.destructive && !item.skipConfirm) {
      Alert.alert(item.label, 'Bu işlem geri alınamaz. Emin misin?', [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Uygula', style: 'destructive', onPress: () => run(item.call, null) },
      ]);
      return;
    }
    run(item.call, null);
  };

  const pickSuspend = () => {
    setPending({
      label: 'Süreli askıya al',
      needsReason: true,
      call: { kind: 'user', action: 'suspend' },
    });
    setStep('durations');
  };

  const renderItem = (item: Item, onPress?: () => void) => (
    <Pressable
      key={item.label}
      accessibilityRole="button"
      accessibilityLabel={item.label}
      onPress={onPress ?? (() => pick(item))}
      disabled={action.isPending}
      style={({ pressed }) => [
        styles.item,
        { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
      ]}
    >
      <Ionicons
        name={item.icon}
        size={19}
        color={item.destructive ? theme.colors.danger : theme.colors.text}
      />
      <AppText
        variant="body"
        color={item.destructive ? 'danger' : 'text'}
        style={styles.itemLabel}
      >
        {item.label}
      </AppText>
    </Pressable>
  );

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          paddingBottom: Math.max(insets.bottom, 10),
        },
      ]}
    >
      <View style={[styles.handle, { backgroundColor: theme.colors.borderStrong }]} />
      <AppText variant="caption" color="textTertiary" numberOfLines={1} style={styles.preview}>
        Moderasyon · {KIND_LABEL[target.kind]}
        {target.label ? ` — ${target.label}` : ''}
      </AppText>

          {step === 'main' ? (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={styles.scroll}
              showsVerticalScrollIndicator={false}
            >
              {items.length ? (
                <>
                  <AppText variant="caption" color="textTertiary" style={styles.sectionTitle}>
                    İçerik işlemleri
                  </AppText>
                  {items.map((item) => renderItem(item))}
                </>
              ) : null}
              {showUserSection ? (
                <>
                  <AppText variant="caption" color="textTertiary" style={styles.sectionTitle}>
                    Hesap işlemleri{owner !== 'kullanıcı' ? ` — ${owner}` : ''}
                  </AppText>
                  {userItems().map((item) =>
                    item.call.kind === 'user' && item.call.action === 'suspend'
                      ? renderItem(item, pickSuspend)
                      : renderItem(item),
                  )}
                </>
              ) : null}
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Vazgeç"
                style={({ pressed }) => [
                  styles.cancel,
                  { borderTopColor: theme.colors.border, opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <AppText variant="bodyStrong" color="textSecondary">
                  Vazgeç
                </AppText>
              </Pressable>
            </ScrollView>
          ) : null}

          {step === 'durations' ? (
            <View>
              <AppText variant="caption" color="textTertiary" style={styles.sectionTitle}>
                Askıya alma süresi
              </AppText>
              {SUSPEND_DURATIONS.map((duration) => (
                <Pressable
                  key={duration.label}
                  accessibilityRole="button"
                  onPress={() => {
                    setPending((current) =>
                      current
                        ? {
                            ...current,
                            label: `Askıya al (${duration.label})`,
                            call: {
                              kind: 'user',
                              action: 'suspend',
                              days: duration.days,
                              hours: duration.hours,
                            },
                          }
                        : current,
                    );
                    setReason('');
                    setStep('reason');
                  }}
                  style={({ pressed }) => [
                    styles.item,
                    { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
                  ]}
                >
                  <Ionicons name="time-outline" size={19} color={theme.colors.text} />
                  <AppText variant="body" style={styles.itemLabel}>
                    {duration.label}
                  </AppText>
                </Pressable>
              ))}
              <Button label="Geri" variant="secondary" onPress={() => setStep('main')} />
            </View>
          ) : null}

          {step === 'reason' && pending ? (
            <View style={styles.reasonStep}>
              <AppText variant="bodyStrong">{pending.label}</AppText>
              <TextInput
                value={reason}
                onChangeText={setReason}
                placeholder="İşlem gerekçesi (en az 3 karakter)"
                placeholderTextColor={theme.colors.textTertiary}
                multiline
                autoFocus
                style={[
                  styles.reasonInput,
                  theme.typography.body,
                  {
                    color: theme.colors.text,
                    backgroundColor: theme.colors.surfaceMuted,
                    borderColor: theme.colors.border,
                  },
                ]}
              />
              <View style={styles.reasonActions}>
                <Button
                  label="Geri"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => setStep('main')}
                />
                <Button
                  label={action.isPending ? 'Uygulanıyor…' : 'Uygula'}
                  variant={pending.destructive ? 'danger' : 'primary'}
                  fullWidth={false}
                  disabled={reason.trim().length < 3 || action.isPending}
                  onPress={() => run(pending.call, reason.trim())}
                />
              </View>
              {action.isPending ? (
                <ActivityIndicator color={theme.colors.primary} style={styles.spinner} />
              ) : null}
            </View>
          ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  card: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    paddingHorizontal: 10,
    maxHeight: '82%',
  },
  scroll: { flexGrow: 0 },
  handle: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, opacity: 0.5 },
  preview: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4 },
  sectionTitle: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 4 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 13,
    borderRadius: 12,
  },
  itemLabel: { flex: 1 },
  cancel: {
    alignItems: 'center',
    paddingVertical: 15,
    marginTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  reasonStep: { paddingHorizontal: 12, paddingTop: 10, gap: 10 },
  reasonInput: {
    minHeight: 74,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: 'top',
  },
  reasonActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingBottom: 6 },
  spinner: { alignSelf: 'center', paddingBottom: 6 },
});
