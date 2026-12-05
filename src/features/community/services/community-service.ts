import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { currentUserId } from '@/services/supabase/session-user';
import { fail, ok, type Result } from '@/utils/result';

import type { FeedPage, PostMediaInput } from '@/features/feed/services/feed-service';

/**
 * Topluluk Masası: tek ve ortak paylaşım alanı.
 *
 * Paylaşımlar `posts` kaydının `surface='community'` hâlidir; yorum, beğeni,
 * bildirim, düzenleme/silme ve moderasyon mevcut gönderi altyapısıyla aynen
 * çalışır. Liste anahtarı `['feed','list']` önekiyle başlar: beğeni, yorum
 * sayacı ve silme yamaları (patchPostEverywhere) topluluk akışına da uygulanır.
 */
export const communityQueryKeys = {
  feed: ['feed', 'list', 'community', null] as const,
  intro: ['community', 'intro'] as const,
  notify: ['community', 'notify'] as const,
};

export async function fetchCommunityFeed(params: {
  cursor?: string | null;
  limit?: number;
}): Promise<Result<FeedPage>> {
  const { data, error } = await supabase.rpc('community_feed_list', {
    p_cursor: params.cursor ?? null,
    p_limit: params.limit ?? 16,
  });

  if (error) {
    return fail(rpcError(error));
  }

  const page = (data ?? {}) as FeedPage;
  return ok({
    items: page.items ?? [],
    next_cursor: page.next_cursor ?? null,
    has_more: Boolean(page.has_more),
  });
}

export async function createCommunityPost(input: {
  body: string | null;
  media: PostMediaInput[];
}): Promise<Result<string>> {
  const { data, error } = await supabase.rpc('community_post_create', {
    p_body: input.body,
    p_media: input.media,
  });

  if (error) {
    return fail(rpcError(error));
  }

  const id = (data as { id?: string } | null)?.id;
  if (!id) {
    return fail(appError('unknown'));
  }
  return ok(id);
}

/**
 * Bilgilendirme kartı hesaba bağlı tutulur (`user_preferences` satırı RLS ile
 * yalnızca sahibine açıktır): uygulama silinse/başka cihazdan girilse bile
 * kart yalnızca bir kez gösterilir.
 */
export async function fetchCommunityIntroSeen(): Promise<Result<boolean>> {
  const userId = await currentUserId();
  if (!userId) {
    return ok(true);
  }

  const { data, error } = await supabase
    .from('user_preferences')
    .select('community_intro_seen_at')
    .eq('user_id', userId)
    .maybeSingle<{ community_intro_seen_at: string | null }>();

  if (error) {
    return fail(appError('network'));
  }
  return ok(Boolean(data?.community_intro_seen_at));
}

/**
 * Masa bildirim anahtarı: kapalıysa `muted_kinds` içinde 'community' ve
 * 'community_post' bulunur (tz_notify, push kuyruğu ve bildirim listesi
 * zaten bu diziyi uygular). Varsayılan AÇIK.
 */
export async function fetchCommunityNotifyEnabled(): Promise<Result<boolean>> {
  const { data, error } = await supabase.rpc('notification_prefs_get');
  if (error) {
    return fail(rpcError(error));
  }
  const muted = (data as { muted_kinds?: string[] } | null)?.muted_kinds ?? [];
  return ok(!muted.includes('community'));
}

export async function setCommunityNotify(enabled: boolean): Promise<Result<null>> {
  const { error } = await supabase.rpc('community_notify_set', { p_enabled: enabled });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function ackCommunityIntro(): Promise<Result<null>> {
  const userId = await currentUserId();
  if (!userId) {
    return fail(appError('session_missing'));
  }

  const { error } = await supabase
    .from('user_preferences')
    .update({ community_intro_seen_at: new Date().toISOString() })
    .eq('user_id', userId);

  if (error) {
    return fail(appError('network'));
  }
  return ok(null);
}
