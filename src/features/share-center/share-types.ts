import type { ExploreSearchItem } from '@/features/explore/types';
import type { UploadedMedia } from '@/features/media/media-service';
import type { PostVisibility } from '@/features/feed/services/feed-service';
import type { VideoVisibility } from '@/features/videos/types';

/**
 * Merkezi paylaşım takibi — durum ve veri tipleri.
 *
 * Bütün paylaşım türleri (gönderi, reels) tek `ShareJob` kaydıyla izlenir.
 * Kayıtlar `share-store` içinde AsyncStorage'a kalıcı yazılır; uygulama
 * kapanıp açılsa bile işlerin son durumu korunur.
 */

export type ShareKind = 'post' | 'reel' | 'video';

/**
 * Durum makinesi. Geçişler `share-runner` tarafından kontrollü yapılır:
 *
 *   queued → preparing → uploading → publishing → published
 *      ↓         ↓           ↓           ↓
 *   (her aşamada) failed — Tekrar Dene → queued
 *   (her aşamada) cancelRequested → cancelled
 *   editing: yükleme durdurulup taslak düzenlemeye açıldı; asla otomatik
 *   devam etmez ve yayınlanmaz.
 */
export type ShareStatus =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'processing'
  | 'publishing'
  | 'published'
  | 'failed'
  | 'cancelRequested'
  | 'cancelled'
  | 'editing';

/** Şu an ağ/disk işi süren durumlar; header rozeti bunları sayar. */
export const ACTIVE_STATUSES: ReadonlySet<ShareStatus> = new Set<ShareStatus>([
  'queued',
  'preparing',
  'uploading',
  'processing',
  'publishing',
  'cancelRequested',
]);

/**
 * Motorun ilerlemeyi yazabildiği durumlar. `cancelRequested`/`editing`
 * burada YOKTUR: iptal edilen iş asla ilerleyen duruma geri dönmez.
 */
export const IN_FLIGHT_STATUSES: ReadonlySet<ShareStatus> = new Set<ShareStatus>([
  'preparing',
  'uploading',
  'processing',
  'publishing',
]);

export type ShareAssetRef = {
  key: string;
  uri: string;
  mediaType: 'image' | 'video';
  mimeType: string | null;
  fileName: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  fileSize: number | null;
};

export type SharePostPayload = {
  kind: 'post';
  /**
   * 'community' → Topluluk Masası (community_post_create; görünürlük daima
   * herkese açık, konu/konum etiketi yok). Belirtilmezse ana akış.
   */
  surface?: 'feed' | 'community';
  body: string;
  visibility: PostVisibility;
  city: string | null;
  assets: ShareAssetRef[];
  placeTag: ExploreSearchItem | null;
  /** Konu kategorisi id'leri (en fazla 3). */
  topics?: string[] | null;
  /** İlçe/mahalle/şehir konum etiketi; mekân için placeTag kullanılır. */
  locationTag?: { kind: string; id: string } | null;
  /**
   * "Mevcut konumum" seçimi: yayın sonrası `map_pin_set` ile gönderiye
   * yazılır; haritada tam nokta olarak görünür.
   */
  mapPin?: { lat: number; lng: number; label: string | null } | null;
  /** true ise gönderi yorumlara kapalı paylaşılır. */
  commentsLocked?: boolean;
  /**
   * AI Haber Editörü'nden gelen taslaksa makale kimliği; yayın
   * tamamlanınca makale `mark_published` ile ilişkilendirilir.
   */
  aiArticleId?: string | null;
};

export type ShareReelPayload = {
  kind: 'reel';
  caption: string;
  audioTitle: string;
  video: ShareAssetRef;
  cover: { uri: string; mime: string | null } | null;
  placeTag: ExploreSearchItem | null;
  /** İlçe/mahalle/şehir konum etiketi; mekân için placeTag kullanılır. */
  locationTag?: { kind: string; id: string } | null;
  /** "Mevcut konumum" seçimi: yayın sonrası `map_pin_set` ile yazılır. */
  mapPin?: { lat: number; lng: number; label: string | null } | null;
};

export type ShareVideoPayload = {
  kind: 'video';
  title: string;
  description: string;
  category: string;
  tags: string[];
  tagsText: string;
  visibility: VideoVisibility;
  commentsLocked: boolean;
  video: ShareAssetRef;
  cover: { uri: string; mime: string | null } | null;
};

export type SharePayload = SharePostPayload | ShareReelPayload | ShareVideoPayload;

export type ShareProgress = {
  /** 0..1 birleşik ilerleme. */
  ratio: number;
  /** Aşama etiketi ("Video yükleniyor 2/4" gibi). */
  label: string | null;
  uploadedBytes: number | null;
  totalBytes: number | null;
  /** Güvenilir ölçüm varsa tahmini kalan süre. */
  etaMs: number | null;
};

export type ShareJob = {
  id: string;
  ownerId: string;
  /** Mükerrer yayın kontrolünde kullanılan profil kullanıcı adı. */
  ownerUsername: string;
  status: ShareStatus;
  payload: SharePayload;
  /** Kartta gösterilen kısa özet (açıklamanın ilk satırı vb.). */
  title: string;
  /** Liste küçük resmi: yerel dosya yolu (uygulama kapanınca geçersiz
   *  olabilir — o durumda ikon gösterilir). */
  thumbnailUri: string | null;
  createdAt: number;
  startedAt: number | null;
  updatedAt: number;
  finishedAt: number | null;
  progress: ShareProgress;
  /** Kullanıcıya gösterilecek anlaşılır hata metni. */
  error: string | null;
  attempts: number;
  /**
   * Yayın RPC'si en az bir kez çağrıldı. Tekrar denemede aynı gönderinin
   * iki kez oluşmasını engellemek için medya yolu eşleşmesi yapılır.
   */
  publishReached: boolean;
  /**
   * Gönderi işlerinde varlık bazında tamamlanan yüklemeler. Tekrar denemede
   * biten dosyalar yeniden yüklenmez (kaldığı yerden devam).
   */
  uploadedMedia: (UploadedMedia | null)[] | null;
  /** Reels/uzun video işlerinde yüklenen ana medya ve kapak yolları. */
  mediaPath: string | null;
  coverPath: string | null;
  /** Uzun video multipart oturum anahtarı; tekrar denemede kaldığı yerden sürer. */
  sessionKey: string | null;
  /** Yüklenen videonun bayt boyutu (kayıt RPC'sine taşınır). */
  uploadedSize: number | null;
  resultPostId: string | null;
  resultReelId: string | null;
  resultVideoId: string | null;
};

/** Ekran üstünde kısa süre görünen bildirim. */
export type ShareNotice = {
  id: number;
  text: string;
  tone: 'success' | 'info' | 'error';
};

export const SHARE_KIND_LABEL: Record<ShareKind, string> = {
  post: 'Gönderi',
  reel: 'Reels videosu',
  video: 'Uzun video',
};

/** Kart/bildirim etiketi: Topluluk Masası işleri ayrı adlandırılır. */
export function shareJobLabel(job: ShareJob, communityName = 'Topluluk'): string {
  if (job.payload.kind === 'post' && job.payload.surface === 'community') {
    return `${communityName} paylaşımı`;
  }
  return SHARE_KIND_LABEL[job.payload.kind];
}

export const SHARE_STATUS_LABEL: Record<ShareStatus, string> = {
  queued: 'Kuyrukta bekliyor',
  preparing: 'Hazırlanıyor',
  uploading: 'Yükleniyor',
  processing: 'Medya işleniyor',
  publishing: 'Yayınlanıyor',
  published: 'Yayınlandı',
  failed: 'Başarısız',
  cancelRequested: 'İptal ediliyor',
  cancelled: 'İptal edildi',
  editing: 'Düzenleniyor',
};

export function isActiveStatus(status: ShareStatus): boolean {
  return ACTIVE_STATUSES.has(status);
}

export function isInFlightStatus(status: ShareStatus): boolean {
  return IN_FLIGHT_STATUSES.has(status);
}
