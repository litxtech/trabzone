/** Mekân sosyal sayfası tipleri (0274 RPC'leri). */

export type VenueSocialDetail = {
  id: string;
  name: string;
  slug: string | null;
  category_slug: string | null;
  category_name: string | null;
  district: string | null;
  city: string | null;
  address: string | null;
  lat: number;
  lng: number;
  is_verified: boolean;
  rating: number | null;
  review_count: number;
  cover_path: string | null;
  active_now: number;
  checkins_today: number;
  checkins_7d: number;
  checkins_30d: number;
  checkins_total: number;
  last_checkin_at: string | null;
  photos_count: number;
  followers_count: number;
  viewer_follows: boolean;
};

export type VenueHourlyBucket = { bucket: string; count: number };
export type VenueDailyBucket = { day: number; count: number };

export type VenueStats = {
  place_id: string;
  sample_90d: number;
  hourly: VenueHourlyBucket[];
  weekly: VenueDailyBucket[];
};

export type VenueMediaItem = {
  id: string;
  post_id: string | null;
  storage_path: string;
  thumb_path: string | null;
  caption: string | null;
  width: number | null;
  height: number | null;
  kind: 'image' | 'video';
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  mine: boolean;
  like_count: number | null;
  comment_count: number | null;
  created_at: string;
};

export type DiscoverVenue = {
  id: string;
  name: string;
  category_slug: string | null;
  category_name: string | null;
  icon: string | null;
  district: string | null;
  lat: number;
  lng: number;
  distance_m: number | null;
  is_verified: boolean;
  rating: number | null;
  review_count: number;
  cover_path: string | null;
  checkins_total: number;
  active_now: number;
  friends_here: number;
  last_checkin_at: string | null;
};

export type VenueDiscoveryMode = 'near' | 'active' | 'new' | 'popular' | 'friends';
