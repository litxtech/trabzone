/** CAPS veri tipleri — `caps_post_json` / tablo şemasıyla birebir. */

export type CapsCategory = {
  key: string;
  label_tr: string;
  icon: string;
  position: number;
  is_active: boolean;
};

/** Şablon üzerindeki metin alanı; koordinatlar göreli (0..1). */
export type CapsZone = {
  key: 'top' | 'bottom';
  x: number;
  y: number;
  w: number;
  h: number;
};

export type CapsTemplateStyle = {
  fill?: string;
  stroke?: string;
  fontScale?: number;
  uppercase?: boolean;
};

export type CapsTemplate = {
  id: string;
  title: string;
  category_key: string;
  image_path: string;
  width: number | null;
  height: number | null;
  zones: CapsZone[];
  style: CapsTemplateStyle;
  is_active: boolean;
  is_featured: boolean;
  usage_count: number;
  created_at: string;
};

export type CapsPost = {
  id: string;
  author_id: string;
  author_username: string;
  author_first_name: string | null;
  author_last_name: string | null;
  author_avatar_path: string | null;
  author_is_verified: boolean;
  template_id: string | null;
  template_title: string | null;
  image_path: string;
  thumb_path: string;
  /** Video caps'lerde oynatılan mp4 yolu; görsel caps'lerde null. */
  video_path: string | null;
  media_type: 'image' | 'video';
  width: number | null;
  height: number | null;
  caption: string;
  top_text: string;
  bottom_text: string;
  category_key: string | null;
  like_count: number;
  comment_count: number;
  save_count: number;
  share_count: number;
  view_count: number;
  repost_count: number;
  status: 'active' | 'removed' | 'deleted';
  is_mine: boolean;
  liked: boolean;
  saved: boolean;
  repost_of: string | null;
  original_author_username: string | null;
  created_at: string;
};

export type CapsTopUsedPost = CapsPost & {
  /** Bu capsi repost ederek kullanan farklı kişi sayısı (her kullanıcı tek sayılır). */
  use_count: number;
  last_used_at: string;
};

export type CapsComment = {
  id: string;
  post_id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  like_count: number;
  is_mine: boolean;
  can_delete: boolean;
  reply_count: number;
  author_id: string;
  author_username: string;
  author_first_name: string | null;
  author_last_name: string | null;
  author_avatar_path: string | null;
  author_is_verified: boolean;
  replies: CapsComment[];
};

export type CapsCollection = {
  id: string;
  name: string;
  is_public: boolean;
  item_count: number;
  cover_path: string | null;
  created_at: string;
};

export type CapsFeedPage = {
  items: CapsPost[];
  next_cursor: string | null;
};

export type CapsCommentsPage = {
  items: CapsComment[];
  next_cursor: string | null;
};

export type CapsAdminStats = {
  total_posts: number;
  today_posts: number;
  active_creators: number;
  templates: number;
  active_templates: number;
  likes: number;
  comments: number;
  shares: number;
  views: number;
  top_templates: { id: string; title: string; usage_count: number }[];
};

export type CapsSort = 'explore' | 'new' | 'top';
