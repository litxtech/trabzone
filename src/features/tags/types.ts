/**
 * Merkezi etiket sistemi — istemci tipleri.
 * Sunucu karşılığı: supabase/migrations/0345-0347.
 */

export type TagSummary = {
  id: string;
  slug: string;
  display: string;
  usage_count: number;
  follower_count?: number;
};

export type TagSearchResult = {
  items: TagSummary[];
  /** Sunucunun ürettiği kanonik slug (yeni etiket önerisi için). */
  normalized: string | null;
};

export type RelatedTag = {
  slug: string;
  display: string;
  shared: number;
};

export type TagPage = {
  id: string;
  slug: string;
  display: string;
  usage_count: number;
  follower_count: number;
  post_count: number;
  is_following: boolean;
  notify: boolean;
  muted: boolean;
  related: RelatedTag[];
};

export type TagFeedTab = 'popular' | 'latest' | 'photos' | 'videos';

export type MentionUser = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_path: string | null;
  is_verified: boolean;
};

export type TagCategory = {
  id: string;
  slug: string;
  name: string;
  icon: string;
  tone: 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
  sort_order: number;
};

export type CategoryPage = {
  id: string;
  slug: string;
  name: string;
  icon: string;
  tone: TagCategory['tone'];
  post_count: number;
};

export type LocationKind = 'district' | 'neighborhood' | 'city' | 'place';

export type LocationRef = {
  kind: LocationKind;
  /** district/neighborhood: bigint id; city/place: uuid — text taşınır. */
  id: string;
  label: string;
};

export type LocationPage = {
  kind: LocationKind;
  id: string;
  name: string;
  post_count: number;
  is_following: boolean;
};

export type MediaTagPoint = {
  id: string;
  user_id: string;
  username: string;
  display_name: string | null;
  avatar_path: string | null;
  x: number;
  y: number;
};

export type FollowedTag = {
  id: string;
  slug: string;
  display: string;
  usage_count: number;
  notify: boolean;
  muted: boolean;
};

export type TrendingTag = {
  id: string;
  slug: string;
  display: string;
  post_count: number;
  author_count: number;
  score: number;
};

export type MyMention = {
  id: string;
  content_type: string;
  content_id: string;
  status: 'active' | 'removed';
  created_at: string;
  author_username: string;
  author_avatar_path: string | null;
  /** İçerik metninin ilk ~100 karakteri. */
  snippet: string | null;
  /** İçeriğe giden uygulama rotası (örn. '/post/…?comment=…'). */
  route: string | null;
};

export type MentionPolicy = 'everyone' | 'following' | 'nobody';
