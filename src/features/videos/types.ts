/** Uzun video içerik türü tipleri (DB `video_card_json` ile birebir aynı). */

export type VideoVisibility = 'public' | 'followers' | 'private' | 'draft';
export type VideoStatus = 'uploading' | 'ready' | 'archived' | 'deleted';
export type VideoSort = 'new' | 'popular' | 'following' | 'recommended';
export type VideoSource = 'home' | 'discover' | 'search' | 'profile' | 'direct';

export type VideoProfile = {
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified?: boolean | null;
};

export type VideoCard = {
  id: string;
  author_id: string;
  title: string;
  description: string | null;
  video_path: string;
  cover_path: string | null;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  size_bytes: number | null;
  storage_bucket: string;
  visibility: VideoVisibility;
  category: string;
  tags: string[];
  status: VideoStatus;
  comments_locked: boolean;
  like_count: number;
  comment_count: number;
  save_count: number;
  share_count: number;
  view_count: number;
  published_at: string;
  created_at: string;
  is_mine: boolean;
  profile: VideoProfile | null;
};

export type VideoDetail = VideoCard & {
  liked: boolean;
  saved: boolean;
  /** Kaldığı yerden devam için milisaniye konum. */
  progress_ms: number;
  following_author: boolean;
};

export type VideoComment = {
  id: string;
  video_id: string;
  author_id: string;
  parent_id: string | null;
  body: string;
  like_count: number;
  is_edited: boolean;
  created_at: string;
  is_mine: boolean;
  profile: VideoProfile | null;
};

export type VideoStats = {
  view_count: number;
  unique_viewers: number;
  total_watch_seconds: number;
  avg_watch_seconds: number;
  avg_watch_pct: number;
  completion_pct: number;
  /** İlk 30 saniyeyi geçemeyen oturum oranı. */
  drop_30s_pct: number;
  /** 10 dilimlik elde tutma eğrisi (yüzde). */
  retention: number[] | null;
  views_today: number;
  views_week: number;
  views_month: number;
  /** Kaynak başına görüntülenme (home/discover/search/profile/direct). */
  sources: Record<string, number>;
  like_count: number;
  comment_count: number;
  save_count: number;
  share_count: number;
};

export type VideoListResult = {
  items: VideoCard[];
  next_cursor: number | null;
};
