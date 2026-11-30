import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type {
  DiscoverVenue,
  VenueDiscoveryMode,
  VenueMediaItem,
  VenueSocialDetail,
  VenueStats,
} from '../types';

/** Mekân sosyal sayfası detayı + sayaçlar. */
export async function fetchVenueDetail(placeId: string): Promise<Result<VenueSocialDetail>> {
  const { data, error } = await supabase.rpc('place_social_detail', {
    p_place_id: placeId,
  });
  if (error || !data) return fail(rpcError(error));
  return ok(data as VenueSocialDetail);
}

/** Saatlik + günlük hareketlilik (son 90 gün, gerçek check-in kayıtları). */
export async function fetchVenueStats(placeId: string): Promise<Result<VenueStats>> {
  const { data, error } = await supabase.rpc('place_activity_stats', {
    p_place_id: placeId,
  });
  if (error || !data) return fail(rpcError(error));
  const row = data as VenueStats;
  return ok({
    place_id: row.place_id,
    sample_90d: row.sample_90d ?? 0,
    hourly: Array.isArray(row.hourly) ? row.hourly : [],
    weekly: Array.isArray(row.weekly) ? row.weekly : [],
  });
}

/** Mekân fotoğraf galerisi (imleçli). */
export async function fetchVenueMedia(
  placeId: string,
  cursor: string | null = null,
  limit = 30,
): Promise<Result<{ items: VenueMediaItem[]; next_cursor: string | null }>> {
  const { data, error } = await supabase.rpc('place_media_list', {
    p_place_id: placeId,
    p_cursor: cursor,
    p_limit: limit,
  });
  if (error || !data) return fail(rpcError(error));
  const row = data as { items?: VenueMediaItem[]; next_cursor?: string | null };
  return ok({ items: row.items ?? [], next_cursor: row.next_cursor ?? null });
}

/** Mekân fotoğrafı paylaş — post + place_media bağları (0274). */
export async function addVenueMedia(input: {
  placeId: string;
  caption?: string | null;
  media: unknown[];
}): Promise<Result<{ post_id: string; photos: number }>> {
  const { data, error } = await supabase.rpc('place_media_add', {
    p_place_id: input.placeId,
    p_caption: input.caption ?? null,
    p_media: input.media,
  });
  if (error || !data) return fail(rpcError(error));
  return ok(data as { post_id: string; photos: number });
}

/** Mekândaki paylaşımlar (check-in + fotoğraf gönderileri, tz_post_json). */
export async function fetchVenuePosts(
  placeId: string,
  cursor: string | null = null,
  limit = 12,
): Promise<Result<{ items: unknown[]; next_cursor: string | null }>> {
  const { data, error } = await supabase.rpc('place_posts', {
    p_place_id: placeId,
    p_cursor: cursor,
    p_limit: limit,
  });
  if (error || !data) return fail(rpcError(error));
  const row = data as { items?: unknown[]; next_cursor?: string | null };
  return ok({ items: row.items ?? [], next_cursor: row.next_cursor ?? null });
}

/** Mekân takibi aç/kapat. */
export async function toggleVenueFollow(
  placeId: string,
): Promise<Result<{ following: boolean; followers_count: number }>> {
  const { data, error } = await supabase.rpc('place_follow_toggle', {
    p_place_id: placeId,
  });
  if (error || !data) return fail(rpcError(error));
  return ok(data as { following: boolean; followers_count: number });
}

/** Mekân keşfi: near | active | new | popular | friends. */
export async function discoverVenues(input: {
  lat?: number | null;
  lng?: number | null;
  mode?: VenueDiscoveryMode;
  radiusM?: number;
  limit?: number;
}): Promise<Result<DiscoverVenue[]>> {
  const { data, error } = await supabase.rpc('place_discovery', {
    p_lat: input.lat ?? null,
    p_lng: input.lng ?? null,
    p_mode: input.mode ?? 'near',
    p_radius_m: input.radiusM ?? 10000,
    p_limit: input.limit ?? 30,
  });
  if (error || !data) return fail(rpcError(error));
  const row = data as { items?: DiscoverVenue[] };
  return ok(row.items ?? []);
}
