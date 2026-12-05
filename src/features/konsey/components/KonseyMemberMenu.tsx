import { useRouter } from '@/utils/router';
import { useCallback, useState } from 'react';
import { Alert, Platform } from 'react-native';

import { ActionSheet, type ActionSheetItem } from '@/components/ui';
import { useCanModerate } from '@/features/moderation/hooks/use-moderation';
import { blockUser } from '@/features/profile/services/social-service';
import { haptics } from '@/utils/haptics';
import { unwrap } from '@/utils/result';

import { useKonseySession } from '../konsey-store';
import { moderateKonsey } from '../services/konsey-mod-service';
import { konseyDisplayName, type KonseyMember, type KonseyModAction } from '../types';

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

const ACTION_CONFIRM: Partial<Record<KonseyModAction, string>> = {
  ban_speak: 'Kullanıcının Konseyde konuşması engellenecek; dinlemeye devam edebilir.',
  kick: 'Kullanıcı Konseyden çıkarılacak; dilersen tekrar katılabilir.',
  ban_join: 'Kullanıcı Konseye yeniden katılamayacak.',
};

const ACTION_NOTICE: Partial<Record<KonseyModAction, string>> = {
  cut_speech: 'Konuşma kesildi.',
  ban_speak: 'Kullanıcının konuşması engellendi.',
  unban_speak: 'Konuşma engeli kaldırıldı.',
  kick: 'Kullanıcı Konseyden çıkarıldı.',
  ban_join: 'Kullanıcı Konseyden engellendi.',
  unban_join: 'Katılım engeli kaldırıldı.',
};

/**
 * KONSEY üye menüsü: herkes için profil / bildir / engelle; yetkili hesaplara
 * ek olarak anlık susturma (sözü kes), konuşma engeli, topluluktan çıkarma,
 * katılım engeli ve kaldırma işlemleri. Yetki `konsey-mod` edge
 * function'ında sunucuda doğrulanır.
 */
export function KonseyMemberMenu({
  visible,
  member,
  selfId,
  onReport,
  onClose,
}: {
  visible: boolean;
  member: KonseyMember | null;
  selfId: string | undefined;
  onReport: (member: KonseyMember) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const canModerate = useCanModerate();
  const [busy, setBusy] = useState(false);
  const isSelf = Boolean(member && selfId && member.user_id === selfId);

  const runModeration = useCallback(
    async (action: KonseyModAction) => {
      if (!member || busy) {
        return;
      }
      setBusy(true);
      try {
        const result = await moderateKonsey({ targetId: member.user_id, action });
        if (result.ok) {
          haptics.success();
          useKonseySession
            .getState()
            .showNotice(ACTION_NOTICE[action] ?? 'İşlem uygulandı.', 'success');
          onClose();
        } else {
          Alert.alert('İşlem yapılamadı', result.error.message);
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, member, onClose],
  );

  const openProfile = useCallback(() => {
    if (!member) {
      return;
    }
    onClose();
    router.push(`/profile/${member.username}` as never);
  }, [member, onClose, router]);

  const blockAndRemove = useCallback(async () => {
    if (!member || busy) {
      return;
    }
    const approved = await confirm(
      `${konseyDisplayName(member)} kullanıcısını tamamen engellemek ve Konseyden çıkarmak istiyor musun?`,
    );
    if (!approved) {
      return;
    }
    setBusy(true);
    try {
      await unwrap(blockUser(member.user_id));
      // Engelleme kişiseldir; topluluktan çıkarma ayrıca yetki ister —
      // yetkisiz kullanıcıda sessizce başarısız olur, engelleme yine de kalır.
      await moderateKonsey({ targetId: member.user_id, action: 'kick' }).catch(() => undefined);
      haptics.success();
      onClose();
    } catch {
      Alert.alert('İşlem', 'Kullanıcı engellenemedi.');
    } finally {
      setBusy(false);
    }
  }, [busy, member, onClose]);

  const items: ActionSheetItem[] = [];
  if (!isSelf) {
    items.push(
      { key: 'profile', label: 'Profili görüntüle', icon: 'person-outline' },
      { key: 'report', label: 'Sesini bildir', icon: 'flag-outline' },
      { key: 'block', label: 'Kullanıcıyı engelle', icon: 'hand-left-outline', destructive: true },
    );
  }
  if (canModerate && !isSelf) {
    if (member?.speaking) {
      items.push({
        key: 'cut_speech',
        label: 'Konuşmasını kes',
        icon: 'mic-off-outline',
        description: 'Söz hakkı anında geri alınır',
        destructive: true,
      });
    }
    items.push(
      {
        key: 'ban_speak',
        label: 'Konuşmasını engelle',
        icon: 'volume-mute-outline',
        description: 'Dinleyebilir, konuşamaz',
        destructive: true,
      },
      {
        key: 'unban_speak',
        label: 'Konuşma engelini kaldır',
        icon: 'volume-high-outline',
      },
      {
        key: 'kick',
        label: 'Konseyden çıkar',
        icon: 'exit-outline',
        destructive: true,
      },
      {
        key: 'ban_join',
        label: 'Konseyden engelle',
        icon: 'ban-outline',
        description: 'Yeniden katılamaz',
        destructive: true,
      },
      {
        key: 'unban_join',
        label: 'Katılım engelini kaldır',
        icon: 'checkmark-circle-outline',
      },
    );
  }

  const onSelect = useCallback(
    (key: string) => {
      if (!member || busy) {
        return;
      }
      if (key === 'profile') {
        openProfile();
        return;
      }
      if (key === 'report') {
        onReport(member);
        return;
      }
      if (key === 'block') {
        void blockAndRemove();
        return;
      }
      const action = key as KonseyModAction;
      const message = ACTION_CONFIRM[action];
      if (!message) {
        void runModeration(action);
        return;
      }
      void confirm(message).then((approved) => {
        if (approved) {
          void runModeration(action);
        }
      });
    },
    [blockAndRemove, busy, member, onReport, openProfile, runModeration],
  );

  return (
    <ActionSheet
      visible={visible && Boolean(member) && items.length > 0}
      title={member ? konseyDisplayName(member) : undefined}
      message={member ? `@${member.username} · Konsey üyesi` : undefined}
      items={items}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}
