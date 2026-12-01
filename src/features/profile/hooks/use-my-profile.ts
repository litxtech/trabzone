import { useQuery } from '@tanstack/react-query';

import { cachedAccountProfile, saveAccountProfile } from '@/features/accounts/account-profile-cache';
import { rememberAccountFromProfile } from '@/features/auth/saved-accounts';
import { useAuthStore } from '@/stores/auth-store';

import {
  fetchMyGender,
  fetchMyProfile,
  fetchMyRoles,
  type Profile,
} from '../services/profile-service';

export const profileQueryKeys = {
  me: ['my-profile'] as const,
  roles: ['my-roles'] as const,
};

export function useMyProfile() {
  return useQuery<Profile | null>({
    queryKey: profileQueryKeys.me,
    queryFn: async () => {
      const result = await fetchMyProfile();
      if (!result.ok) {
        throw result.error;
      }
      // Giriş ekranındaki hesap seçici avatarı buradan öğrenir; ek istek yok.
      rememberAccountFromProfile(result.data, useAuthStore.getState().session?.user.email);
      // Hesap geçişinde profilin boş beklememesi için hesaba özel sakla.
      saveAccountProfile(result.data);
      return result.data;
    },
    // Hesap değişiminde sorgu sıfırlanır; aynı hesabın son profili anında
    // gösterilip arka planda tazelenir.
    placeholderData: () => {
      const userId = useAuthStore.getState().session?.user?.id;
      return userId ? cachedAccountProfile(userId) : undefined;
    },
    staleTime: 30_000,
  });
}

export function useMyGender() {
  return useQuery({
    queryKey: ['my-gender'],
    queryFn: async () => {
      const result = await fetchMyGender();
      if (!result.ok) {
        throw result.error;
      }
      return result.data.gender;
    },
    staleTime: 30_000,
  });
}

export function useMyRoles() {
  return useQuery<string[]>({
    queryKey: profileQueryKeys.roles,
    queryFn: fetchMyRoles,
    staleTime: 5 * 60_000,
  });
}

const ADMIN_ROLES = ['admin', 'super_admin'];

/**
 * `is_admin()` RPC'siyle aynı kural: yalnızca admin/super_admin.
 * Moderasyon veya destek rolleri yönetici içeriği SAYILMAZ.
 */
export function useIsAdmin() {
  const roles = useMyRoles();
  return (roles.data ?? []).some((role) => ADMIN_ROLES.includes(role));
}
