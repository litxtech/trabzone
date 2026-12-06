import type { FeedPost } from '@/features/feed/services/feed-service';

/** Kullanıcının seçtiği tek bir aktivite etiketi. */
export type ActivityItem = {
  code?: string | null;
  label: string;
  emoji?: string | null;
};

export type ActivityDuration = 60 | 180 | 360 | 720 | 1440;

export type ActivityJoinStatus = 'pending' | 'accepted';

export type Activity = {
  /** Aktivitenin bağlı olduğu gönderi kimliği (= activities.post_id). */
  id: string;
  user_id: string;
  items: ActivityItem[];
  place_label: string | null;
  /** Bağlı işletme kaydı (check-in); serbest metin etiketi place_label'da kalır. */
  place_id?: string | null;
  place_name?: string | null;
  /** Mekânın bağlı olduğu ilçe/şehir — check-in gruplaması için. */
  place_district?: string | null;
  place_city?: string | null;
  place_cover_path?: string | null;
  place_category?: string | null;
  share_location: boolean;
  /** null = süresiz aktivite (expires_at uzak-gelecek sentinel taşır). */
  duration_minutes: ActivityDuration | null;
  expires_at: string;
  ended_at: string | null;
  is_active: boolean;
  join_count: number;
  /** Check-in yapılan mekânda şu an aktif görünür kişi sayısı. */
  place_active_now?: number | null;
  created_at: string;
  /** Koordinatlar yalnızca aktivite sahibine döner. */
  place_lat?: number | null;
  place_lng?: number | null;
  viewer_join_status?: ActivityJoinStatus | null;
  /** Yalnızca sahibine dönen bekleyen istek sayısı. */
  pending_requests?: number | null;
};

export type ActivityEntry = {
  post: FeedPost;
  activity: Activity;
};

/** "Kadıköy, İstanbul" — ilçe/şehir etiketi; mekân bağlı değilse null. */
export function activityPlaceRegion(activity: Activity): string | null {
  const parts = [activity.place_district, activity.place_city]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  return parts.length > 0 ? parts.join(', ') : null;
}

export type ActivityJoinRequest = {
  id: string;
  requester_id: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  created_at: string;
  profile: {
    username: string | null;
    first_name: string | null;
    last_name: string | null;
    avatar_path: string | null;
  } | null;
};

export type ActivitySort = 'new' | 'friends' | 'nearby';

/** Composer'daki mekân seçici sonucu (places kaydı). */
export type ActivityPlaceResult = {
  id: string;
  name: string;
  district: string | null;
  is_verified: boolean;
};

/** place_nearby: Trabzone'da kayıtlı, check-in yapılabilir yakın işletme. */
export type NearbyPlace = {
  id: string;
  name: string;
  category_slug: string | null;
  category_name: string | null;
  icon: string | null;
  tone: string | null;
  district: string | null;
  address: string | null;
  lat: number;
  lng: number;
  distance_m: number;
  is_verified: boolean;
  rating: number | null;
  review_count: number;
  cover_path: string | null;
  checkins_total: number;
  active_now: number;
};

/**
 * Check-in listesindeki tek satır: Trabzone kaydı veya yalnızca harita
 * sağlayıcısında bulunan işletme. `external` doluysa check-in'den önce
 * place_import_external ile iç kayda dönüştürülür.
 */
export type NearbyVenue = {
  key: string;
  name: string;
  categoryLabel: string | null;
  icon: string | null;
  lat: number;
  lng: number;
  distanceM: number;
  district: string | null;
  isVerified: boolean;
  rating: number | null;
  reviewCount: number;
  coverPath: string | null;
  checkinsTotal: number;
  activeNow: number;
  /** 'trabzone' = places kaydı; diğerleri sağlayıcı adı. */
  source: 'trabzone' | 'google' | 'apple' | 'osm';
  placeId: string | null;
  needsImport: boolean;
  external: import('@/features/explore/types').ExternalPlaceSuggestion | null;
};

/** place_active_people: mekândaki görünür aktif check-in. */
export type VenueActivePerson = {
  post_id: string;
  user_id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  items: ActivityItem[];
  expires_at: string;
  created_at: string;
  mine: boolean;
  join_status: 'pending' | 'accepted' | 'declined' | 'cancelled' | null;
};
