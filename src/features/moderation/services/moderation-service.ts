import type { PostgrestError } from '@supabase/supabase-js';

import { appError, type AppError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

/**
 * Uygulama içi moderasyon RPC istemcisi.
 *
 * Yetki her çağrıda sunucuda yeniden denetlenir (SECURITY DEFINER); buradaki
 * yardımcılar yalnızca hata metnini Türkçeleştirir ve dönüşleri `Result` olarak
 * sarar. İstemci tarafındaki buton gizleme hiçbir zaman güvenlik sınırı değildir.
 */

export type ModerationContentKind = 'post' | 'reel' | 'story' | 'comment';
export type ModerationContentAction =
  | 'hide'
  | 'restore'
  | 'remove'
  | 'lock_comments'
  | 'unlock_comments';

const MOD_TOKENS: Record<string, { code: Parameters<typeof appError>[0]; message: string }> = {
  invalid_days: { code: 'invalid_input', message: 'Süre seçimi geçersiz.' },
  invalid_hours: { code: 'invalid_input', message: 'Süre seçimi geçersiz.' },
  cannot_action_self: { code: 'forbidden', message: 'Kendine yaptırım uygulayamazsın.' },
  offer_not_found: { code: 'not_found', message: 'Yolculuk ilanı bulunamadı.' },
  listing_not_found: { code: 'not_found', message: 'İlan bulunamadı.' },
  stream_not_found: { code: 'not_found', message: 'Yayın bulunamadı veya sona erdi.' },
  invalid_admin_action: { code: 'invalid_input', message: 'Geçersiz moderasyon işlemi.' },
  invalid_kind: { code: 'invalid_input', message: 'Geçersiz içerik türü.' },
  invalid_id: { code: 'invalid_input', message: 'Kayıt adresi geçersiz.' },
  not_allowed: { code: 'forbidden', message: 'Bu işlem için yetkin yok.' },
  account_restricted: { code: 'forbidden', message: 'Hesabın bu işlem için uygun değil.' },
  verification_required: {
    code: 'invalid_input',
    message: 'Bu ilan doğrulanmadan yayına alınamaz.',
  },
  session_revoked: { code: 'forbidden', message: 'Oturumun sonlandırıldı. Tekrar giriş yap.' },
  mfa_required: {
    code: 'forbidden',
    message: 'Bu işlem iki aşamalı doğrulama gerektiriyor (web panelinde tamamla).',
  },
};

function mapModError(error: PostgrestError | Error | null | undefined): AppError {
  if (!error) {
    return appError('unknown');
  }
  const raw = 'message' in error ? (error.message ?? '').trim() : '';
  const token = raw.split(/\s/)[0] ?? '';
  const known = MOD_TOKENS[token];
  if (known) {
    return appError(known.code, known.message);
  }
  return rpcError(error as PostgrestError);
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) {
    return fail(mapModError(error));
  }
  return ok(data as unknown as T);
}

/** Gönderi / Reels / hikâye / yorum: kaldır, gizle, geri yükle, yorum kilidi. */
export const modContentAction = (
  kind: ModerationContentKind,
  id: string,
  action: ModerationContentAction,
  reason: string | null,
) =>
  rpc<Record<string, unknown>>('admin_content_action', {
    p_kind: kind,
    p_id: id,
    p_action: action,
    p_reason: reason,
  });

export type ModUserAction =
  | 'warn'
  | 'suspend'
  | 'ban'
  | 'restrict'
  | 'reactivate'
  | 'remove_avatar';

/** Kullanıcı yaptırımı. Süreli askıya alma için `days` veya `hours` verilir. */
export const modUserAction = (
  userId: string,
  action: ModUserAction,
  reason: string | null,
  duration: { days?: number | null; hours?: number | null } = {},
) =>
  rpc<Record<string, unknown>>('admin_user_action', {
    p_user_id: userId,
    p_action: action,
    p_reason: reason,
    p_days: duration.days ?? null,
    p_hours: duration.hours ?? null,
  });

/** Yolculuk ilanı: 'cancel' ilanı kaldırır, 'suspend_driver' sürücüyü askıya alır. */
export const modRideOfferAction = (
  offerId: string,
  action: 'cancel' | 'suspend_driver',
  reason: string | null,
) =>
  rpc<Record<string, unknown>>('ride_admin_offer_action', {
    p_offer_id: offerId,
    p_action: action,
    p_reason: reason,
  });

/** Yolcu talebi moderasyonu. */
export const modRideRequestAction = (requestId: string, action: string, reason: string | null) =>
  rpc<Record<string, unknown>>('ride_admin_request_action', {
    p_request_id: requestId,
    p_action: action,
    p_reason: reason,
  });

/** Marketplace ilanı: kaldır / geri yükle / süresini bitir. */
export const modMarketListingAction = (
  listingId: string,
  action: 'remove' | 'restore' | 'expire' | 'reject',
  reason: string | null,
) =>
  rpc<Record<string, unknown>>('market_admin_moderate_listing', {
    p_listing_id: listingId,
    p_action: action,
    p_reason: reason,
  });

/** Emlak ilanı: realestate.manage yetkilisi kalıcı kaldırır (satır korunur). */
export const modRealEstateDelete = (listingId: string) =>
  rpc<Record<string, unknown>>('re_delete', { p_listing_id: listingId });

/** Canlı yayını sonlandırır (host veya live.moderate yetkilisi). */
export const modLiveStreamEnd = (streamId: string) =>
  rpc<Record<string, unknown>>('live_stream_end', { p_stream_id: streamId });
