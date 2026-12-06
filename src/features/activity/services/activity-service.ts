import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type {
  ActivityDuration,
  ActivityEntry,
  ActivityItem,
  ActivityJoinRequest,
  ActivityPlaceResult,
  ActivitySort,
  NearbyPlace,
  VenueActivePerson,
} from '../types';

export async function createActivity(input: {
  items: ActivityItem[];
  body?: string | null;
  media?: unknown[];
  visibility?: 'public' | 'followers';
  placeLabel?: string | null;
  placeLat?: number | null;
  placeLng?: number | null;
  shareLocation?: boolean;
  durationMinutes?: ActivityDuration | 0;
  placeId?: string | null;
  /** Check-in mekânda görünür kalır ama profil geçmişinde gösterilmez. */
  hideFromProfile?: boolean;
}): Promise<Result<{ id: string; expires_at: string }>> {
  const { data, error } = await supabase.rpc('activity_create', {
    p_items: input.items,
    p_body: input.body ?? null,
    p_media: input.media ?? [],
    p_visibility: input.visibility ?? 'public',
    p_place_label: input.placeLabel ?? null,
    p_place_lat: input.placeLat ?? null,
    p_place_lng: input.placeLng ?? null,
    p_share_location: input.shareLocation ?? false,
    p_duration_minutes: input.durationMinutes === 0 ? null : (input.durationMinutes ?? 180),
    p_place_id: input.placeId ?? null,
    p_hide_profile: input.hideFromProfile ?? false,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = data as { id?: string; expires_at?: string } | null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok({ id: row.id, expires_at: row.expires_at ?? '' });
}

export async function listActivities(input: {
  sort?: ActivitySort;
  limit?: number;
  cursor?: string | null;
  lat?: number | null;
  lng?: number | null;
}): Promise<Result<{ items: ActivityEntry[]; next_cursor: string | null }>> {
  const { data, error } = await supabase.rpc('activity_list', {
    p_sort: input.sort ?? 'new',
    p_limit: input.limit ?? 12,
    p_cursor: input.cursor ?? null,
    p_lat: input.lat ?? null,
    p_lng: input.lng ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data ?? {}) as { items?: ActivityEntry[]; next_cursor?: string | null };
  return ok({ items: row.items ?? [], next_cursor: row.next_cursor ?? null });
}

/** Composer'daki mekân seçici: yayınlanmış places kayıtlarında ad araması. */
export async function searchPlaces(query: string): Promise<Result<ActivityPlaceResult[]>> {
  const { data, error } = await supabase.rpc('place_search', {
    p_query: query,
    p_limit: 12,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: ActivityPlaceResult[] } | null)?.items ?? []));
}

/** Check-in ekranı: yarıçap içindeki yayınlanmış işletmeler, mesafe sıralı. */
export async function listNearbyPlaces(input: {
  lat: number;
  lng: number;
  radiusM: number;
  categories?: string[];
  limit?: number;
}): Promise<Result<NearbyPlace[]>> {
  const { data, error } = await supabase.rpc('place_nearby', {
    p_lat: input.lat,
    p_lng: input.lng,
    p_radius_m: input.radiusM,
    p_categories: input.categories && input.categories.length > 0 ? input.categories : null,
    p_limit: input.limit ?? 30,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: NearbyPlace[] } | null)?.items ?? []));
}

/** Mekân sayfasındaki "şu an burada" bölümü: görünür aktif check-in'ler. */
export async function listVenuePeople(
  placeId: string,
): Promise<Result<{ active_now: number; people: VenueActivePerson[] }>> {
  const { data, error } = await supabase.rpc('place_active_people', {
    p_place_id: placeId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data ?? {}) as { active_now?: number; people?: VenueActivePerson[] };
  return ok({ active_now: row.active_now ?? 0, people: row.people ?? [] });
}

/** Profil "Check-in" sekmesi: hesabın görünür check-in geçmişi (yeni→eski). */
export async function fetchUserCheckinHistory(
  username: string,
  limit = 24,
  offset = 0,
): Promise<Result<{ items: ActivityEntry[]; total: number }>> {
  const { data, error } = await supabase.rpc('user_checkin_history', {
    p_username: username,
    p_limit: limit,
    p_offset: offset,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data ?? {}) as { items?: ActivityEntry[]; total?: number };
  return ok({ items: row.items ?? [], total: row.total ?? 0 });
}

export async function listMyActivities(): Promise<Result<ActivityEntry[]>> {
  const { data, error } = await supabase.rpc('activity_mine');
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: ActivityEntry[] } | null)?.items ?? []) as ActivityEntry[]);
}

export async function endActivity(postId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('activity_end', { p_post_id: postId });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function joinActivity(
  postId: string,
): Promise<Result<{ status: 'pending' | 'accepted' }>> {
  const { data, error } = await supabase.rpc('activity_join', { p_post_id: postId });
  if (error) {
    return fail(rpcError(error));
  }
  const row = data as { status?: 'pending' | 'accepted' } | null;
  return ok({ status: row?.status ?? 'pending' });
}

export async function cancelJoin(postId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('activity_join_cancel', { p_post_id: postId });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function listJoinRequests(postId: string): Promise<Result<ActivityJoinRequest[]>> {
  const { data, error } = await supabase.rpc('activity_join_requests', { p_post_id: postId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: ActivityJoinRequest[] } | null)?.items ?? []) as ActivityJoinRequest[]);
}

export async function respondJoinRequest(
  requestId: string,
  action: 'accept' | 'decline',
): Promise<Result<{ requester_id: string; status: string }>> {
  const { data, error } = await supabase.rpc('activity_join_respond', {
    p_request_id: requestId,
    p_action: action,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = data as { requester_id?: string; status?: string } | null;
  return ok({ requester_id: row?.requester_id ?? '', status: row?.status ?? '' });
}
