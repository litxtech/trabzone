import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

/** Sürüklenebilir metin katmanı; x/y medya kutusuna göre 0..1 normalize. */
export type StoryOverlay = {
  text: string;
  x: number;
  y: number;
};

export type StoryItem = {
  id: string;
  media_path: string;
  /** Medyanın storage bucket'ı; yoksa 'stories' (kendi yüklemeleri). */
  media_bucket?: string | null;
  media_type: 'image' | 'video';
  caption: string | null;
  overlay: StoryOverlay | null;
  kind: 'story';
  /** Paylaşılan içerik bağlantısı (Reels/gönderi kartı); yoksa null. */
  link_kind?: 'reel' | 'post' | null;
  link_id?: string | null;
  created_at: string;
  expires_at: string;
  viewed: boolean;
  view_count: number | null;
  /** İzleyenin kendi beğenisi; `like_count` yalnızca yazar için dolar. */
  liked?: boolean | null;
  like_count?: number | null;
};

export type StoryGroup = {
  author_id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified: boolean;
  is_me: boolean;
  has_unseen: boolean;
  latest_at: string;
  items: StoryItem[];
};

export type StoryViewer = {
  user_id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  viewed_at: string;
  /** Bu hikâyeyi beğenmiş mi (yalnızca yazarın listesinde dolar). */
  liked?: boolean | null;
  /** Bu hikâyeye yanıt mesajı atmış mı. */
  replied?: boolean | null;
};

export async function fetchStoryFeed(): Promise<Result<StoryGroup[]>> {
  const { data, error } = await supabase.rpc('story_list');
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: StoryGroup[] } | null)?.items ?? []) as StoryGroup[]);
}

export async function fetchStoriesForUser(userId: string): Promise<Result<StoryGroup | null>> {
  const { data, error } = await supabase.rpc('story_list_for_user', { p_user_id: userId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as StoryGroup | null) ?? null);
}

export async function createStory(input: {
  mediaPath: string;
  mediaType: 'image' | 'video';
  /** Medyanın bucket'ı; paylaşım referanslarında 'posts'/'reels' olabilir. */
  mediaBucket?: string | null;
  caption: string | null;
  overlay?: StoryOverlay | null;
  /** Mahalle/ilçe/şehir geo-etiketi — haritada merkez koordinatta görünür. */
  location?: { cityId?: string; districtId?: number; neighborhoodId?: number } | null;
  /** Açık harita pini — kullanıcının seçtiği nokta. */
  mapPin?: { lat: number; lng: number; label?: string | null } | null;
  /** Hikâyeye eklenen etkileşimli içerik bağlantısı. */
  link?: { kind: 'reel' | 'post'; id: string } | null;
}): Promise<Result<string>> {
  const { data, error } = await supabase.rpc('story_create', {
    p_media_path: input.mediaPath,
    p_media_bucket: input.mediaBucket ?? 'stories',
    p_media_type: input.mediaType,
    p_caption: input.caption,
    p_overlay: input.overlay ?? null,
    p_kind: 'story',
    p_location: input.location
      ? {
          city_id: input.location.cityId ?? null,
          district_id: input.location.districtId ?? null,
          neighborhood_id: input.location.neighborhoodId ?? null,
        }
      : null,
    p_map: input.mapPin
      ? { lat: input.mapPin.lat, lng: input.mapPin.lng, label: input.mapPin.label ?? null }
      : null,
    p_link: input.link ?? null,
  });

  if (error) {
    return fail(rpcError(error));
  }

  const id = (data as { id?: string } | null)?.id;
  return id ? ok(id) : fail(appError('unknown'));
}

export async function markStoryViewed(storyId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('story_mark_viewed', { p_story_id: storyId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function deleteStory(storyId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('story_delete', { p_story_id: storyId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function toggleStoryLike(
  storyId: string,
): Promise<Result<{ liked: boolean; likeCount: number }>> {
  const { data, error } = await supabase.rpc('story_toggle_like', { p_story_id: storyId });
  if (error) {
    return fail(rpcError(error));
  }
  const row = data as { liked?: boolean; like_count?: number } | null;
  return ok({ liked: Boolean(row?.liked), likeCount: row?.like_count ?? 0 });
}

export async function fetchStoryViewers(storyId: string): Promise<Result<StoryViewer[]>> {
  const { data, error } = await supabase.rpc('story_viewers', { p_story_id: storyId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: StoryViewer[] } | null)?.items ?? []) as StoryViewer[]);
}
