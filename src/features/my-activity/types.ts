export type ActivityKind = 'post' | 'reel' | 'video';

export type ActivityTab = 'comments' | 'likes' | 'saved' | 'views' | 'reposts';

/**
 * `my_activity_*` RPC'lerinin döndürdüğü tek tip liste öğesi. `ref_id`
 * yalnızca yorum listesinde dolu; diğer sekmelerde seçim anahtarı
 * `kind + content_id` çiftidir.
 */
export type ActivityItem = {
  kind: ActivityKind;
  content_id: string;
  ref_id?: string | null;
  body?: string | null;
  reply_to?: string | null;
  at: string;
  edited?: boolean;
  owner_username?: string | null;
  owner_name?: string | null;
  owner_avatar_path?: string | null;
  thumb_bucket?: 'posts' | 'reels' | 'videos' | null;
  thumb_path?: string | null;
  media_kind?: 'image' | 'video' | 'audio' | null;
};

export type ActivityPage = {
  items: ActivityItem[];
  total: number;
};

/** Toplu işlem yükü: seçim anahtarı kind + içerik/yorum id'si. */
export type ActivityRef = { kind: ActivityKind; id: string };

export type ActivityItemKey = string; // `${kind}:${ref_id ?? content_id}`

export function activityItemKey(item: Pick<ActivityItem, 'kind' | 'content_id' | 'ref_id'>): string {
  return `${item.kind}:${item.ref_id ?? item.content_id}`;
}

export function activityItemRoute(item: Pick<ActivityItem, 'kind' | 'content_id'>): string {
  switch (item.kind) {
    case 'reel':
      return `/reel/${item.content_id}`;
    case 'video':
      return `/video/${item.content_id}`;
    default:
      return `/post/${item.content_id}`;
  }
}
