import { useRouter } from '@/utils/router';
import { useCallback, useState } from 'react';
import { Alert, Platform } from 'react-native';

import { ActionSheet, type ActionSheetItem } from '@/components/ui';
import { blockUser } from '@/features/profile/services/social-service';
import { unwrap } from '@/utils/result';
import { haptics } from '@/utils/haptics';

import type { LiveGuestEntry } from '../services/live-stream-service';
import {
  moderateLiveStream,
  type LiveModAction,
} from '../services/live-mod-service';
import { transferLiveHost } from '../services/live-stream-service';
import type { LiveParticipant } from './live-media-types';

function confirm(message: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    return Promise.resolve(window.confirm(message));
  }
  return new Promise((resolve) => {
    Alert.alert('Emin misin?', message, [
      { text: 'Vazgeç', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Onayla', style: 'destructive', onPress: () => resolve(true) },
    ]);
  });
}

function guestDisplayName(guest: LiveGuestEntry): string {
  const full = `${guest.first_name ?? ''} ${guest.last_name ?? ''}`.trim();
  return full || guest.username;
}

/**
 * Konuk (yayıncı) yönetim menüsü: susturma, kamerayı kapatma, yayından
 * çıkarma (ban'sız), yayın devri, profil, engelleme.
 * `mediaParticipant` LiveKit odasındaki anlık durumu (micMuted/camMuted)
 * taşır; yoksa düğmeler varsayılan durumu gösterir.
 */
export function LiveGuestMenu({
  visible,
  streamId,
  guest,
  mediaParticipant,
  onClose,
  onTransferred,
}: {
  visible: boolean;
  streamId: string;
  guest: LiveGuestEntry | null;
  mediaParticipant?: LiveParticipant | null;
  onClose: () => void;
  /** Yayın devri başarılı olduğunda çağrılır (yayıncı konuk olur). */
  onTransferred?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const name = guest ? guestDisplayName(guest) : '';
  const micMuted = mediaParticipant?.micMuted ?? false;
  const camMuted = mediaParticipant?.camMuted ?? false;

  const run = useCallback(
    async (action: LiveModAction) => {
      if (!guest || busy) {
        return;
      }
      setBusy(true);
      try {
        const result = await moderateLiveStream({
          streamId,
          targetId: guest.user_id,
          action,
        });
        if (result.ok) {
          haptics.success();
          onClose();
        } else {
          Alert.alert('İşlem yapılamadı', result.error.message);
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, guest, onClose, streamId],
  );

  const openProfile = useCallback(() => {
    if (!guest) {
      return;
    }
    onClose();
    const username = guest.username;
    if (username) {
      router.push(`/profile/${username}` as never);
    }
  }, [guest, onClose, router]);

  const removeGuest = useCallback(async () => {
    if (!guest || busy) {
      return;
    }
    const approved = await confirm(
      `${name} ortak yayından çıkarılacak. Tekrar davet edebilirsin.`,
    );
    if (!approved) {
      return;
    }
    await run('remove_guest');
  }, [busy, guest, name, run]);

  const transfer = useCallback(async () => {
    if (!guest || busy) {
      return;
    }
    const approved = await confirm(
      `Yayın yönetimi ${name} kullanıcısına devredilecek ve sen ortak yayına konuk olarak devam edeceksin. Devam edilsin mi?`,
    );
    if (!approved) {
      return;
    }
    setBusy(true);
    try {
      const result = await unwrap(transferLiveHost(streamId, guest.user_id));
      haptics.success();
      onClose();
      onTransferred?.();
      void result;
    } catch {
      Alert.alert('İşlem', 'Yayın yönetimi devredilemedi.');
    } finally {
      setBusy(false);
    }
  }, [busy, guest, name, onClose, onTransferred, streamId]);

  const blockGuest = useCallback(async () => {
    if (!guest || busy) {
      return;
    }
    const approved = await confirm(
      `${name} kullanıcısını tamamen engellemek ve yayından çıkarmak istiyor musun?`,
    );
    if (!approved) {
      return;
    }
    setBusy(true);
    try {
      await unwrap(blockUser(guest.user_id));
      await unwrap(
        moderateLiveStream({
          streamId,
          targetId: guest.user_id,
          action: 'remove_guest',
        }),
      );
      haptics.success();
      onClose();
    } catch {
      Alert.alert('İşlem', 'Kullanıcı engellenemedi.');
    } finally {
      setBusy(false);
    }
  }, [busy, guest, name, onClose, streamId]);

  const items: ActionSheetItem[] = [
    { key: 'profile', label: 'Profili görüntüle', icon: 'person-outline' },
    {
      key: micMuted ? 'unmute_mic' : 'mute_mic',
      label: micMuted ? 'Mikrofonunu aç' : 'Mikrofonunu sustur',
      icon: micMuted ? 'mic-outline' : 'mic-off-outline',
    },
    {
      key: camMuted ? 'unmute_cam' : 'mute_cam',
      label: camMuted ? 'Kamerasını aç' : 'Kamerasını kapat',
      icon: camMuted ? 'videocam-outline' : 'videocam-off-outline',
    },
    { key: 'transfer', label: 'Yayın yönetimini devret', icon: 'swap-horizontal-outline' },
    { key: 'remove', label: 'Ortak yayından çıkar', icon: 'exit-outline', destructive: true },
    { key: 'block', label: 'Kullanıcıyı tamamen engelle', icon: 'hand-left-outline', destructive: true },
  ];

  const onSelect = useCallback(
    (key: string) => {
      if (busy) {
        return;
      }
      if (key === 'profile') {
        openProfile();
        return;
      }
      if (key === 'transfer') {
        void transfer();
        return;
      }
      if (key === 'remove') {
        void removeGuest();
        return;
      }
      if (key === 'block') {
        void blockGuest();
        return;
      }
      const action = key as LiveModAction;
      const messages: Partial<Record<LiveModAction, string>> = {
        mute_mic: `${name} kullanıcısının mikrofonu susturulacak.`,
        unmute_mic: `${name} kullanıcısının mikrofonu açılacak.`,
        mute_cam: `${name} kullanıcısının kamerası kapatılacak.`,
        unmute_cam: `${name} kullanıcısının kamerası açılacak.`,
      };
      void confirm(messages[action] ?? 'İşlem yapılsın mı?').then((approved) => {
        if (approved) {
          void run(action);
        }
      });
    },
    [blockGuest, busy, name, openProfile, removeGuest, run, transfer],
  );

  return (
    <ActionSheet
      visible={visible && Boolean(guest)}
      title={name}
      message="Konuk yönetimi"
      items={items}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}
