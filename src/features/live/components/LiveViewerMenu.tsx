import { useRouter } from '@/utils/router';
import { useCallback, useState } from 'react';
import { Alert, Platform } from 'react-native';

import { ActionSheet, type ActionSheetItem } from '@/components/ui';
import { blockUser } from '@/features/profile/services/social-service';
import { unwrap } from '@/utils/result';
import { haptics } from '@/utils/haptics';

import type { LiveParticipant } from './live-media-types';
import { getLiveStreamHost } from '../services/live-stream-service';
import {
  moderateLiveStream,
  reportLiveStream,
  type LiveModAction,
} from '../services/live-mod-service';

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

/**
 * İzleyici yönetim menüsü: yayından çıkar, yayında engelle, yorum engelle,
 * kullanıcıyı engelle, moderatöre bildir, profil. Tüm işlemler sunucu
 * tarafında doğrulanır (`live-stream-mod` fn + RPC'ler).
 */
export function LiveViewerMenu({
  visible,
  streamId,
  participant,
  onClose,
}: {
  visible: boolean;
  streamId: string;
  participant: LiveParticipant | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const runModeration = useCallback(
    async (action: LiveModAction) => {
      if (!participant || busy) {
        return;
      }
      setBusy(true);
      try {
        const result = await moderateLiveStream({
          streamId,
          targetId: participant.identity,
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
    [busy, onClose, participant, streamId],
  );

  const openProfile = useCallback(async () => {
    if (!participant) {
      return;
    }
    onClose();
    try {
      const host = await unwrap(getLiveStreamHost(participant.identity));
      if (host?.username) {
        router.push(`/profile/${host.username}` as never);
      } else {
        Alert.alert('Profil', 'Kullanıcı profili bulunamadı.');
      }
    } catch {
      Alert.alert('Profil', 'Profil yüklenemedi.');
    }
  }, [onClose, participant, router]);

  const blockAndRemove = useCallback(async () => {
    if (!participant || busy) {
      return;
    }
    const approved = await confirm(
      `${participant.name} kullanıcısını tamamen engellemek ve yayından çıkarmak istiyor musun?`,
    );
    if (!approved) {
      return;
    }
    setBusy(true);
    try {
      await unwrap(blockUser(participant.identity));
      await unwrap(
        moderateLiveStream({
          streamId,
          targetId: participant.identity,
          action: 'kick',
        }),
      );
      haptics.success();
      onClose();
    } catch {
      Alert.alert('İşlem', 'Kullanıcı engellenemedi.');
    } finally {
      setBusy(false);
    }
  }, [busy, onClose, participant, streamId]);

  const reportUser = useCallback(async () => {
    if (!participant || busy) {
      return;
    }
    setBusy(true);
    try {
      const result = await reportLiveStream({
        streamId,
        category: 'other',
        subjectId: participant.identity,
        description: `@${participant.name} bu canlı yayında bildirildi.`,
      });
      if (result.ok) {
        haptics.success();
        onClose();
        Alert.alert('Bildirildi', 'Moderasyon ekibine iletildi. Teşekkürler.');
      } else {
        Alert.alert('Bildirim gönderilemedi', result.error.message);
      }
    } finally {
      setBusy(false);
    }
  }, [busy, onClose, participant, streamId]);

  const items: ActionSheetItem[] = [
    { key: 'profile', label: 'Profili görüntüle', icon: 'person-outline' },
    { key: 'report', label: 'Moderatöre bildir', icon: 'flag-outline' },
    { key: 'kick', label: 'Yayından çıkar', icon: 'exit-outline', destructive: true },
    { key: 'ban_stream', label: 'Bu yayında engelle', icon: 'ban-outline', destructive: true },
    { key: 'ban_comment', label: 'Yorum yapmasını engelle', icon: 'eye-off-outline', destructive: true },
    { key: 'block', label: 'Kullanıcıyı tamamen engelle', icon: 'hand-left-outline', destructive: true },
  ];

  const onSelect = useCallback(
    (key: string) => {
      if (busy) {
        return;
      }
      if (key === 'profile') {
        void openProfile();
        return;
      }
      if (key === 'report') {
        void reportUser();
        return;
      }
      if (key === 'block') {
        void blockAndRemove();
        return;
      }
      const action = key as LiveModAction;
      const messages: Partial<Record<LiveModAction, string>> = {
        kick: 'Kullanıcı yayından çıkarılacak ve yeniden katılamayacak.',
        ban_stream: 'Kullanıcı bu yayına yeniden katılamayacak.',
        ban_comment: 'Kullanıcının bu yayında yorum yapması engellenecek.',
      };
      void confirm(messages[action] ?? 'İşlem yapılsın mı?').then((approved) => {
        if (approved) {
          void runModeration(action);
        }
      });
    },
    [blockAndRemove, busy, openProfile, reportUser, runModeration],
  );

  return (
    <ActionSheet
      visible={visible && Boolean(participant)}
      title={participant?.name}
      message="İzleyici yönetimi"
      items={items}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}
