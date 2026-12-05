import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';
import { appError } from '@/services/errors';

export type DeletionRequestReceipt = {
  request_no: string;
  status: string;
  created_at: string;
  rate_limited: boolean;
};

export type DeletionRequestStatus = {
  request_no: string;
  status: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  identity_verified: boolean;
} | null;

export type AdminDeletionRequest = {
  id: string;
  request_no: string;
  email: string | null;
  user_id: string | null;
  account_found: boolean | null;
  status: string;
  identity_verified: boolean;
  reason: string | null;
  resolution_note: string | null;
  requested_at: string;
  updated_at: string;
  completed_at: string | null;
  assigned_name: string | null;
};

export type DeletionExecutionResult = {
  status: string;
  account_found?: boolean;
  reference_code: string;
  already_completed?: boolean;
};

function errorMessage(message: string | undefined, fallback: string) {
  if (message?.includes('invalid_email')) {
    return 'Geçerli bir e-posta adresi gir.';
  }
  return fallback;
}

/** Oturum açamayan kullanıcı için hesap silme talebi oluşturur. */
export async function createDeletionRequest(input: {
  email: string;
  reason?: string | null;
}): Promise<Result<DeletionRequestReceipt>> {
  const { data, error } = await supabase.rpc('deletion_request_create', {
    p_email: input.email.trim(),
    p_reason: input.reason?.trim() ? input.reason.trim() : null,
    p_source: 'web',
  });
  if (error) {
    return fail(
      appError('invalid_input', errorMessage(error.message, 'Talep oluşturulamadı. Lütfen tekrar dene.')),
    );
  }
  return ok(data as unknown as DeletionRequestReceipt);
}

/** Referans kodu + e-posta eşleşmesiyle talep durumunu sorgular. */
export async function fetchDeletionRequestStatus(input: {
  requestNo: string;
  email: string;
}): Promise<Result<DeletionRequestStatus>> {
  const { data, error } = await supabase.rpc('deletion_request_status', {
    p_request_no: input.requestNo.trim(),
    p_email: input.email.trim(),
  });
  if (error) {
    return fail(appError('unknown', 'Talep durumu sorgulanamadı. Lütfen bilgileri kontrol et.'));
  }
  return ok((data as unknown as DeletionRequestStatus) ?? null);
}

// -----------------------------------------------------------------------------
// Yönetici
// -----------------------------------------------------------------------------

export async function adminFetchDeletionRequests(input: {
  status?: string | null;
  search?: string | null;
}): Promise<Result<AdminDeletionRequest[]>> {
  const { data, error } = await supabase.rpc('admin_deletion_requests', {
    p_status: input.status ?? null,
    p_search: input.search?.trim() ? input.search.trim() : null,
    p_limit: 200,
  });
  if (error) {
    return fail(appError('unknown', 'Hesap silme talepleri yüklenemedi.'));
  }
  return ok((data as unknown as AdminDeletionRequest[]) ?? []);
}

export async function adminUpdateDeletionRequest(input: {
  id: string;
  status: 'received' | 'processing' | 'completed' | 'failed';
  note?: string | null;
  verifyIdentity?: boolean | null;
}): Promise<Result<{ id: string; status: string }>> {
  const { data, error } = await supabase.rpc('admin_deletion_request_update', {
    p_id: input.id,
    p_status: input.status,
    p_note: input.note ?? null,
    p_verify_identity: input.verifyIdentity ?? null,
  });
  if (error) {
    return fail(appError('unknown', 'Talep güncellenemedi.'));
  }
  return ok(data as unknown as { id: string; status: string });
}

/**
 * Kimliği doğrulanmış talebi gerçekten uygular: hedef kullanıcının medyası
 * (R2 + eski Storage nesneleri) temizlenir, ardından profil, içerik ve auth
 * hesabı kalıcı olarak silinir. Yalnızca `privacy.request.manage` yetkisi olan
 * personel çağırabilir.
 */
export { executeDeletionRequest } from './account-deletion-service';

export type DeletedAccountArchive = {
  user_id: string;
  email: string | null;
  username: string | null;
  display_name: string | null;
  avatar_path: string | null;
  registered_at: string | null;
  archived_at: string;
  restored_at: string | null;
  age_seconds: number | null;
  stats: DeletedAccountStats | null;
  auth_exists: boolean;
  profile_exists: boolean;
};

export type DeletedAccountStats = {
  posts?: number;
  reels?: number;
  stories?: number;
  marketplace_listings?: number;
  real_estate_listings?: number;
  messages?: number;
  conversations?: number;
  last_message?: { body: string | null; at: string; peer: string | null };
  recent_activity?: { type: string; category: string | null; at: string }[];
  earnings?: {
    orders_as_seller?: number;
    orders_total_cents?: number;
    refunded_cents?: number;
    premium_payments?: number;
    premium_total_cents?: number;
  };
};

export type DeletedAccountDetail = DeletedAccountArchive & {
  phone: string | null;
  bio: string | null;
  city: string | null;
  is_verified: boolean | null;
  followers_count: number | null;
  following_count: number | null;
  posts_count: number | null;
  last_sign_in_at: string | null;
  requests: {
    request_no: number | null;
    reference_code: string | null;
    status: string;
    requested_via: string | null;
    reason: string | null;
    requested_at: string;
    completed_at: string | null;
    auth_deleted_at: string | null;
    db_purged_at: string | null;
  }[];
  audit: { action: string; at: string; metadata: unknown }[];
};

export type UserIdentities = {
  user_id: string;
  email: string | null;
  email_confirmed_at: string | null;
  last_sign_in_at: string | null;
  identities: {
    id: string;
    provider: string;
    email: string | null;
    created_at: string;
    last_sign_in_at: string | null;
  }[];
};

export async function adminDeletedAccountsList(input: {
  search?: string | null;
  limit?: number;
}): Promise<Result<DeletedAccountArchive[]>> {
  const { data, error } = await supabase.rpc('admin_deleted_accounts_list', {
    p_search: input.search?.trim() || null,
    p_limit: input.limit ?? 100,
  });
  if (error) {
    return fail(appError('unknown', 'Silinen hesaplar yüklenemedi.'));
  }
  return ok((data as unknown as DeletedAccountArchive[]) ?? []);
}

export async function adminDeletedAccountDetail(userId: string): Promise<Result<DeletedAccountDetail>> {
  const { data, error } = await supabase.rpc('admin_deleted_account_detail', {
    p_user_id: userId,
  });
  if (error) {
    return fail(appError('unknown', 'Hesap dosyası yüklenemedi.'));
  }
  return ok(data as unknown as DeletedAccountDetail);
}

export async function adminAccountRestore(userId: string): Promise<Result<{ restored: boolean; reason?: string }>> {
  const { data, error } = await supabase.rpc('admin_account_restore', {
    p_user_id: userId,
  });
  if (error) {
    return fail(appError('unknown', error.message || 'Hesap geri yüklenemedi.'));
  }
  return ok(data as unknown as { restored: boolean; reason?: string });
}

export async function adminUserIdentities(userId: string): Promise<Result<UserIdentities>> {
  const { data, error } = await supabase.rpc('admin_user_identities', {
    p_user_id: userId,
  });
  if (error) {
    return fail(appError('unknown', 'Kimlik bilgileri yüklenemedi.'));
  }
  return ok(data as unknown as UserIdentities);
}

export async function adminUserEmailSet(input: {
  userId: string;
  email: string;
}): Promise<Result<{ email: string }>> {
  const { data, error } = await supabase.rpc('admin_user_email_set', {
    p_user_id: input.userId,
    p_email: input.email,
  });
  if (error) {
    return fail(appError('unknown', error.message || 'E-posta güncellenemedi.'));
  }
  return ok(data as unknown as { email: string });
}

export async function adminUserUnlinkIdentity(input: {
  userId: string;
  identityId: string;
}): Promise<Result<unknown>> {
  const { data, error } = await supabase.rpc('admin_user_unlink_identity', {
    p_user_id: input.userId,
    p_identity_id: input.identityId,
  });
  if (error) {
    return fail(appError('unknown', error.message || 'Kimlik kaldırılamadı.'));
  }
  return ok(data);
}
