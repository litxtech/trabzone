import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { NewsDetail, NewsPublicList, NewsRelatedItem } from '../types';

/** Yayında olan AI haberlerinin herkese açık listesi (son dakika akışı). */
export async function fetchNewsPublicList(
  citySlug = 'trabzon',
  limit = 24,
): Promise<Result<NewsPublicList | null>> {
  const { data, error } = await supabase.rpc('ai_news_public_list', {
    p_limit: limit,
    p_offset: 0,
    p_category: null,
    p_city_slug: citySlug,
  });
  if (error) {
    return fail(appError('network'));
  }
  return ok((data as NewsPublicList | null) ?? null);
}

/** Tam haber metni (gövde, kaynaklar, medya ve etkileşim sayaçları). */
export async function fetchNewsDetail(postId: string): Promise<Result<NewsDetail | null>> {
  if (!postId) return ok(null);

  const { data, error } = await supabase.rpc('news_post_detail', { p_post_id: postId });
  if (error) {
    return fail(appError('network'));
  }

  return ok((data as NewsDetail | null) ?? null);
}

/** Aynı kategori/ilçedeki gerçekten ilgili haberler. */
export async function fetchNewsRelated(
  postId: string,
  limit = 6,
): Promise<Result<NewsRelatedItem[]>> {
  if (!postId) return ok([]);

  const { data, error } = await supabase.rpc('news_related_posts', {
    p_post_id: postId,
    p_limit: limit,
  });
  if (error) {
    return fail(appError('network'));
  }

  return ok(Array.isArray(data) ? (data as NewsRelatedItem[]) : []);
}

/** AI haber merkezinin yayıncı hesabı (kullanıcı adı + profil kimliği). */
export async function fetchNewsPublisher(): Promise<
  Result<{ username: string | null; user_id: string | null } | null>
> {
  const { data, error } = await supabase.rpc('app_news_publisher');
  if (error) {
    return fail(appError('network'));
  }
  const payload = data as { username?: string | null; user_id?: string | null } | null;
  if (!payload?.username) {
    return ok(null);
  }
  return ok({ username: payload.username, user_id: payload.user_id ?? null });
}

/** Kurumsal haber hesabı bildirim tercihi. */
export async function setNewsNotifications(enabled: boolean): Promise<Result<boolean>> {
  const { data, error } = await supabase.rpc('news_notifications_set', { p_enabled: enabled });
  if (error) {
    return fail(appError('network'));
  }

  const payload = data as { news_notifications?: boolean } | null;
  return ok(payload?.news_notifications !== false);
}
