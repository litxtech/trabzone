import { Alert } from 'react-native';

import { haptics } from '@/utils/haptics';

import {
  discardShare,
  requestCancel,
  requestEdit,
  retryShare,
} from './share-runner';
import {
  stageCommunityDraft,
  stagePostDraft,
  stageReelDraft,
  stageVideoDraft,
} from './share-drafts';
import type { ShareJob } from './share-types';
import { shareJobLabel } from './share-types';

/**
 * Paylaşım merkezi kartlarının kullanıcı eylemleri. Onay diyalogları ve
 * düzenleme ekranına geçiş burada toplanır; `shares.tsx` yalnızca bunları
 * çağırır.
 */

type RouterLike = {
  push: (href: never) => void;
};

/** İptal Et: gerçek yükleme isteği kesilir, yarım nesneler temizlenir. */
export function confirmCancelShare(job: ShareJob) {
  haptics.tap();
  Alert.alert(
    'Paylaşım iptal edilsin mi?',
    'Yükleme durdurulur ve yüklenen parçalar temizlenir. Yazdıkların ve medya seçimin taslak olarak korunur.',
    [
      { text: 'Devam etsin', style: 'cancel' },
      {
        text: 'İptal et',
        style: 'destructive',
        onPress: () => requestCancel(job.id),
      },
    ],
  );
}

/**
 * Düzenle: yüklemeyi durdurur, içeriği paylaşım ekranının taslağına yazar
 * ve kullanıcıyı oraya götürür. Tekrar paylaşınca yeni bir iş açılır.
 */
export async function editShare(job: ShareJob, router: RouterLike) {
  haptics.tap();
  const payload = requestEdit(job.id);
  if (!payload) {
    return;
  }
  try {
    if (payload.kind === 'post') {
      // Topluluk paylaşımı düzenlemesi masaya geri döner; normal gönderi
      // taslağına düşerse tekrar paylaşımda ana akışa kayardı.
      if (payload.surface === 'community') {
        await stageCommunityDraft(payload, job.ownerId);
        router.push('/topluluk-masasi?fromShare=1' as never);
        return;
      }
      await stagePostDraft(payload, job.ownerId);
      router.push('/compose/post?fromShare=1' as never);
    } else if (payload.kind === 'reel') {
      await stageReelDraft(payload);
      router.push('/compose/reel?fromShare=1' as never);
    } else {
      await stageVideoDraft(payload);
      router.push('/compose/video?fromShare=1' as never);
    }
  } catch {
    Alert.alert('Taslak açılamadı', 'Düzenleme ekranı hazırlanamadı. Tekrar dene.');
  }
}

/** Başarısız iş için Tekrar Dene (biten medya parçaları atlanır). */
export function retryShareWithTap(job: ShareJob) {
  haptics.tap();
  retryShare(job.id);
}

/** Tamamlanan paylaşımı görüntüle. */
export function viewShareResult(job: ShareJob, router: RouterLike) {
  haptics.tap();
  if (job.resultPostId) {
    router.push(`/post/${job.resultPostId}` as never);
  } else if (job.resultReelId) {
    router.push(`/reel/${job.resultReelId}` as never);
  } else if (job.resultVideoId) {
    router.push(`/video/${job.resultVideoId}` as never);
  }
}

/** İptal/düzenleme sonrası kalan taslak kartı: düzenle veya sil. */
export function confirmDiscardShare(job: ShareJob, communityName?: string) {
  haptics.tap();
  Alert.alert(
    'Taslak silinsin mi?',
    `${shareJobLabel(job, communityName)} taslağı ve paylaşım kaydı silinecek. Bu işlem geri alınamaz.`,
    [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Sil', style: 'destructive', onPress: () => discardShare(job.id) },
    ],
  );
}

// ---------------------------------------------------------------------------
// Biçimleme
// ---------------------------------------------------------------------------

export function formatBytes(bytes: number | null): string | null {
  if (bytes === null || bytes <= 0) {
    return null;
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatEta(ms: number | null): string | null {
  if (ms === null || ms <= 0) {
    return null;
  }
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) {
    return `~${seconds} sn kaldı`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `~${minutes} dk kaldı`;
  }
  return `~${Math.floor(minutes / 60)} sa ${minutes % 60} dk kaldı`;
}

export function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const today = new Date();
  const sameDay =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();
  if (sameDay) {
    return `${hh}:${mm}`;
  }
  const dd = String(date.getDate()).padStart(2, '0');
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mo} ${hh}:${mm}`;
}
