import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type {
  AnnouncementDetail,
  AnnouncementListPage,
} from '../announcement-types';

export const announcementQueryKeys = {
  list: (tab: string) => ['announcements', 'list', tab] as const,
  unread: ['announcements', 'unread'] as const,
  detail: (id: string) => ['announcements', 'detail', id] as const,
};

export async function fetchAnnouncements(
  cursor: string | null,
  limit = 20,
  tab: 'all' | 'unread' | 'saved' = 'all',
): Promise<Result<AnnouncementListPage>> {
  const { data, error } = await supabase.rpc('announcements_list', {
    p_cursor: cursor,
    p_limit: limit,
    p_tab: tab,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data ?? { items: [], next_cursor: null, has_more: false }) as AnnouncementListPage);
}

export async function fetchAnnouncementDetail(id: string): Promise<Result<AnnouncementDetail>> {
  const { data, error } = await supabase.rpc('announcement_get', { p_id: id });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as AnnouncementDetail);
}

export type AnnouncementEvent =
  | 'read'
  | 'completed'
  | 'link_click'
  | 'shared'
  | 'feedback';

export async function trackAnnouncement(
  id: string,
  event: AnnouncementEvent,
  opts: { linkKey?: string; linkUrl?: string; meta?: Record<string, unknown> } = {},
): Promise<Result<{ recorded: boolean }>> {
  const { data, error } = await supabase.rpc('announcement_track', {
    p_id: id,
    p_event: event,
    p_link_key: opts.linkKey ?? null,
    p_link_url: opts.linkUrl ?? null,
    p_meta: opts.meta ?? {},
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data ?? { recorded: false }) as { recorded: boolean });
}

export async function setAnnouncementState(
  id: string,
  state: { favorite?: boolean; hidden?: boolean; unread?: boolean },
): Promise<Result<{ favorited: boolean; hidden: boolean; marked_unread: boolean }>> {
  const { data, error } = await supabase.rpc('announcement_set_state', {
    p_id: id,
    p_favorite: state.favorite ?? null,
    p_hidden: state.hidden ?? null,
    p_unread: state.unread ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(
    (data ?? { favorited: false, hidden: false, marked_unread: false }) as {
      favorited: boolean;
      hidden: boolean;
      marked_unread: boolean;
    },
  );
}

export async function fetchAnnouncementsUnreadCount(): Promise<Result<number>> {
  const { data, error } = await supabase.rpc('announcements_unread_count');
  if (error) {
    return fail(rpcError(error));
  }
  return ok(typeof data === 'number' ? data : 0);
}
