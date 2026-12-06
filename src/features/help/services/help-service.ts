import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type {
  HelpAdminNotice,
  HelpAdminOverview,
  HelpAdminRequest,
  HelpCreateInput,
  HelpDiscoverFilters,
  HelpDiscoverPage,
  HelpEvent,
  HelpNotice,
  HelpOffer,
  HelpRequest,
  HelpRequestDetail,
  HelpStats,
} from '../types';

type RpcArgs = Record<string, unknown>;

async function call<T>(fn: string, args: RpcArgs = {}): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as unknown as T);
}

export const helpQueryKeys = {
  stats: ['help', 'stats'] as const,
  discover: (filters: HelpDiscoverFilters) => ['help', 'discover', filters] as const,
  detail: (id: string) => ['help', 'request', id] as const,
  timeline: (id: string) => ['help', 'timeline', id] as const,
  myRequests: (scope: string) => ['help', 'mine', scope] as const,
  myOffers: (scope: string) => ['help', 'offers', scope] as const,
  notices: ['help', 'notices'] as const,
  admin: ['help', 'admin'] as const,
};

/** Oturumdaki kullanıcı kimliği (yerel oturum önbelleği önce). */
export async function currentHelpUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  const cached = data.session?.user?.id;
  if (cached) {
    return cached;
  }
  const { data: remote } = await supabase.auth.getUser();
  return remote.user?.id ?? null;
}

// ---------------------------------------------------------------------------
// Çağrı oluşturma ve keşif
// ---------------------------------------------------------------------------

export const createHelpRequest = (input: HelpCreateInput) =>
  call<{ id: string; recipients?: number; idempotent?: boolean; duplicate?: boolean }>(
    'help_create_request',
    {
      p_payload: {
        client_key: input.client_key,
        category: input.category,
        sub_kind: input.sub_kind ?? null,
        title: input.title,
        description: input.description ?? null,
        details: input.details ?? {},
        urgency: input.urgency,
        share_mode: input.share_mode,
        audience: input.audience,
        contact_pref: input.contact_pref,
        city: input.city ?? null,
        district: input.district ?? null,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        meetup_point: input.meetup_point ?? null,
        photo_paths: input.photo_paths ?? [],
        video_paths: input.video_paths ?? [],
        ttl_hours: input.ttl_hours ?? 24,
      },
    },
  );

export const discoverHelpRequests = (
  filters: HelpDiscoverFilters,
  cursor?: { at: string; id: string } | null,
) =>
  call<HelpDiscoverPage>('help_discover', {
    p_category: filters.category ?? null,
    p_district: filters.district ?? null,
    p_city: filters.city ?? null,
    p_limit: 20,
    p_cursor: cursor?.at ?? null,
    p_cursor_id: cursor?.id ?? null,
  });

export const getHelpRequest = (id: string) =>
  call<HelpRequestDetail>('help_request_detail', { p_request_id: id });

export const getHelpTimeline = (id: string) =>
  call<{ items: HelpEvent[] }>('help_timeline', { p_request_id: id }).then((result) =>
    result.ok ? ok(result.data.items) : result,
  );

// ---------------------------------------------------------------------------
// Kişisel listeler
// ---------------------------------------------------------------------------

export const getMyHelpRequests = (scope: 'active' | 'done' | 'cancelled' | 'all' = 'active') =>
  call<{ items: HelpRequest[] }>('help_my_requests', { p_scope: scope }).then((result) =>
    result.ok ? ok(result.data.items) : result,
  );

export const getMyHelpOffers = (scope: 'active' | 'done' | 'all' = 'all') =>
  call<{ items: HelpOffer[] }>('help_my_offers', { p_scope: scope }).then((result) =>
    result.ok ? ok(result.data.items) : result,
  );

// ---------------------------------------------------------------------------
// Teklif akışı
// ---------------------------------------------------------------------------

export const createHelpOffer = (
  requestId: string,
  input: { kind: string; message?: string; eta_minutes?: number | null; contact_pref?: string },
) =>
  call<{ id: string; status: string }>('help_offer_create', {
    p_request_id: requestId,
    p_payload: {
      kind: input.kind,
      message: input.message ?? null,
      eta_minutes: input.eta_minutes ?? null,
      contact_pref: input.contact_pref ?? 'chat',
    },
  });

export const respondHelpOffer = (offerId: string, action: 'accept' | 'decline') =>
  call<{ ok: boolean; status: string; helper_id?: string; request_id?: string; idempotent?: boolean }>(
    'help_offer_respond',
    { p_offer_id: offerId, p_action: action },
  );

export const withdrawHelpOffer = (offerId: string) =>
  call<{ ok: boolean }>('help_offer_withdraw', { p_offer_id: offerId });

// ---------------------------------------------------------------------------
// Yaşam döngüsü ve çözüm teyidi
// ---------------------------------------------------------------------------

export const cancelHelpRequest = (requestId: string) =>
  call<{ ok: boolean; status: string }>('help_request_cancel', { p_request_id: requestId });

export const reopenHelpRequest = (requestId: string, ttlHours = 24) =>
  call<{ ok: boolean; status: string }>('help_request_reopen', {
    p_request_id: requestId,
    p_ttl_hours: ttlHours,
  });

/** Sahip düzenleme — yalnızca açık/incelemedeki çağrı; whitelist patch. */
export const updateHelpRequest = (
  requestId: string,
  patch: {
    title?: string;
    description?: string | null;
    sub_kind?: string | null;
    urgency?: 'low' | 'normal' | 'high' | 'critical';
    meetup_point?: string | null;
    contact_pref?: 'chat' | 'any';
  },
) =>
  call<HelpRequestDetail>('help_request_update', {
    p_request_id: requestId,
    p_patch: patch,
  });

/** Sahip kalıcı silme — çözülen çağrılar silinemez. */
export const deleteHelpRequest = (requestId: string) =>
  call<{ ok: boolean; deleted: string }>('help_request_delete', {
    p_request_id: requestId,
  });

/** Admin kalıcı silme — help.moderate; audit + sahip bildirimi backend'de. */
export const helpAdminRequestDelete = (requestId: string, reason?: string) =>
  call<{ ok: boolean }>('help_admin_request_delete', {
    p_request_id: requestId,
    p_reason: reason ?? null,
  });

/**
 * Oturumdaki kullanıcının admin izinleri — `admin_me` RPC'si anonim olmayan
 * her kullanıcı için güvenli çalışır; admin değilse `permissions` boş döner.
 * (features/admin modülü app ekranlarına import edilemez; bu RPC çağrısı
 * aynı bilgiyi doğrudan verir.)
 */
export const helpMyAdminPermissions = () =>
  call<{ is_admin?: boolean; permissions?: string[] }>('admin_me').then((result) =>
    result.ok ? ok(result.data.permissions ?? []) : ok([] as string[]),
  );

/**
 * Kullanıcı yaptırımı — mevcut admin_user_action RPC'sine ince sarmalayıcı.
 * Backend `user.action` yetkisini denetler, audit log'a yazar.
 */
export const helpAdminUserAction = (
  userId: string,
  action: 'warn' | 'suspend' | 'ban' | 'restrict',
  reason: string,
  days?: number | null,
) =>
  call<Record<string, unknown>>('admin_user_action', {
    p_user_id: userId,
    p_action: action,
    p_reason: reason,
    p_days: days ?? null,
  });

/** role: 'requester' → Sorunum Çözüldü / hâlâ gerekli; 'helper' → Yardım Tamamlandı. */
export const confirmHelpRequest = (
  requestId: string,
  role: 'requester' | 'helper',
  outcome: 'resolved' | 'still_needed' = 'resolved',
) =>
  call<{ ok: boolean; status: string; idempotent?: boolean }>('help_confirm', {
    p_request_id: requestId,
    p_role: role,
    p_outcome: outcome,
  });

export const submitHelpReview = (
  requestId: string,
  input: { helped: boolean; rating?: number | null; comment?: string | null },
) =>
  call<{ ok: boolean }>('help_review_submit', {
    p_request_id: requestId,
    p_helped: input.helped,
    p_rating: input.rating ?? null,
    p_comment: input.comment ?? null,
  });

// ---------------------------------------------------------------------------
// İstatistik ve topluluk duyuruları
// ---------------------------------------------------------------------------

export const getHelpStats = () => call<HelpStats>('help_stats');

export const getHelpNotices = (limit = 30, offset = 0) =>
  call<{ items: HelpNotice[] }>('help_notices_public', { p_limit: limit, p_offset: offset }).then(
    (result) => (result.ok ? ok(result.data.items) : result),
  );

// ---------------------------------------------------------------------------
// Yönetim
// ---------------------------------------------------------------------------

export const helpAdminOverview = () => call<HelpAdminOverview>('help_admin_overview');

export const helpAdminRequests = (input: {
  status?: string | null;
  category?: string | null;
  district?: string | null;
  query?: string | null;
  limit?: number;
  offset?: number;
}) =>
  call<{ items: HelpAdminRequest[]; total: number }>('help_admin_requests', {
    p_status: input.status ?? null,
    p_category: input.category ?? null,
    p_district: input.district ?? null,
    p_query: input.query ?? null,
    p_limit: input.limit ?? 30,
    p_offset: input.offset ?? 0,
  });

export const helpAdminRequestAction = (
  requestId: string,
  action: 'close' | 'review' | 'reopen' | 'resolve' | 'suppress_notice' | 'send_notice',
  reason?: string,
) =>
  call<{ ok: boolean }>('help_admin_request_action', {
    p_request_id: requestId,
    p_action: action,
    p_reason: reason ?? null,
  });

export const helpAdminNotices = (input: { status?: string | null; limit?: number; offset?: number }) =>
  call<{ items: HelpAdminNotice[] }>('help_admin_notices', {
    p_status: input.status ?? null,
    p_limit: input.limit ?? 30,
    p_offset: input.offset ?? 0,
  });

export const helpDispatchPendingNotices = () =>
  call<{ sent: number; failed: number }>('help_dispatch_pending_notices', { p_limit: 20 });
