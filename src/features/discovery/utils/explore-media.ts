import { publicMediaUrl } from '@/features/media/media-service';
import type { FeedPost, PostMedia } from '@/features/feed/services/feed-service';

/** Izgarada ve görüntüleyicide kullanılabilen medya türleri. */
export function isVisualMedia(item: PostMedia): boolean {
  return item.media_type === 'image' || item.media_type === 'video';
}

/**
 * Keşfet ızgarasına girebilecek gönderi: klasik akış gönderisi (haber, anlık
 * gelişme ve aktivite kartları kendi okuyucuları olduğu için hariç) ve en az
 * bir fotoğraf veya video taşıyan.
 */
export function isExplorePost(post: FeedPost): boolean {
  if (post.activity || post.live_news || post.news?.title || post.source?.title) {
    return false;
  }
  // Izgarada gösterilen ilk görsel medyanın adresi çözülemiyorsa gönderi
  // bozuk/boş hücre üretir — keşfete hiç alınmaz.
  const first = post.media.find(isVisualMedia);
  return Boolean(first && exploreMediaUrls(first).uri);
}

/** Medya öğesinin tam ve küçük önizleme adresleri. */
export function exploreMediaUrls(item: PostMedia): {
  uri: string | null;
  thumbUri: string | null;
} {
  return {
    uri: publicMediaUrl('posts', item.storage_path),
    thumbUri: item.thumbnail_path ? publicMediaUrl('posts', item.thumbnail_path) : null,
  };
}

/**
 * Izgara kutusunun en-boy oranı. Doğal oran korunur; yalnızca ekranı aşırı
 * uzatacak uç değerler kırpma payıyla sınırlandırılır. Tek sütunluk
 * (küçük) hücreler daha sıkı aralığa alınır — ~120px genişlikte uç
 * oranlar ince şeritler üretip ızgaranın görünümünü bozar; iki sütunluk
 * büyük kareler genişliği olduğu için serbest kalır.
 */
export function gridAspect(item: PostMedia | undefined, wide = false): number {
  const ratio =
    item?.width && item.height && item.height > 0 ? item.width / item.height : 1;
  const [min, max] = wide ? [0.62, 1.9] : [0.75, 1.35];
  return Math.min(Math.max(ratio, min), max);
}
