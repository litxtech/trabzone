import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useSession } from '@/stores/auth-store';

import {
  changeUsername,
  fetchMyMatchPrefs,
  fetchMyPrivacySettings,
  fetchUsernameChangeStatus,
  updateMyGender,
  updateMyPrivacySettings,
  updateMyProfile,
  updateMySeekingGender,
  type PrivacySettings,
  type Profile,
  type ProfileGender,
  type ProfilePatch,
  type SeekingGender,
  type UsernameChangeStatus,
} from '../services/profile-service';
import { deleteProfileMedia, uploadProfileMedia, type MediaKind } from '../services/media-service';
import {
  blockUser,
  fetchBlockedUsers,
  fetchRestrictedUsers,
  restrictUser,
  unblockUser,
  unrestrictUser,
} from '../services/social-service';
import type { BlockedUser, RestrictedUser } from '../services/social-service';
import { profileQueryKeys } from './use-my-profile';

export function useMyPrivacySettings() {
  return useQuery<PrivacySettings | null>({
    queryKey: ['my-privacy-settings'],
    queryFn: async () => {
      const result = await fetchMyPrivacySettings();
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 60_000,
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation<Profile, Error, ProfilePatch>({
    mutationFn: async (patch) => {
      const result = await updateMyProfile(patch);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return result.data;
    },
    onSuccess: (profile) => {
      queryClient.setQueryData(profileQueryKeys.me, profile);
      void queryClient.invalidateQueries({ queryKey: profileQueryKeys.me });
      void queryClient.invalidateQueries({ queryKey: ['profile-view'] });
      void queryClient.invalidateQueries({ queryKey: ['social', 'suggested'] });
    },
  });
}

export function useUpdateGender() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, ProfileGender | null>({
    mutationFn: async (gender) => {
      const result = await updateMyGender(gender);
      if (!result.ok) {
        throw result.error;
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['my-gender'] });
      void queryClient.invalidateQueries({ queryKey: ['my-match-prefs'] });
    },
  });
}

/** Tanış sayfası tercihleri: kendi cinsiyeti + aradığı cinsiyet. */
export function useMyMatchPrefs() {
  return useQuery({
    queryKey: ['my-match-prefs'],
    queryFn: async () => {
      const result = await fetchMyMatchPrefs();
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 30_000,
  });
}

export function useUpdateSeekingGender() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, SeekingGender | null>({
    mutationFn: async (seekingGender) => {
      const result = await updateMySeekingGender(seekingGender);
      if (!result.ok) {
        throw result.error;
      }
    },
    onSuccess: () => {
      // Seçilen cinsiyet listeyi doğrudan belirler: ilgili sorgu anahtarı
      // değiştiği için tanis listesi kendiliğinden yeni filtreyle gelir.
      void queryClient.invalidateQueries({ queryKey: ['my-match-prefs'] });
      void queryClient.invalidateQueries({ queryKey: ['discover', 'tanis'] });
    },
  });
}

export function useUsernameChangeStatus() {
  return useQuery<UsernameChangeStatus>({
    queryKey: ['username-change-status'],
    queryFn: async () => {
      const result = await fetchUsernameChangeStatus();
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return result.data;
    },
    staleTime: 30_000,
  });
}

export function useChangeUsername() {
  const queryClient = useQueryClient();
  return useMutation<UsernameChangeStatus, Error, string>({
    mutationFn: async (username) => {
      const result = await changeUsername(username);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return result.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['username-change-status'] });
      void queryClient.invalidateQueries({ queryKey: profileQueryKeys.me });
      void queryClient.invalidateQueries({ queryKey: ['profile-view'] });
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
  });
}

export function useUpdatePrivacySettings() {
  const queryClient = useQueryClient();
  return useMutation<PrivacySettings, Error, Partial<PrivacySettings>>({
    mutationFn: async (patch) => {
      const result = await updateMyPrivacySettings(patch);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return result.data;
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(['my-privacy-settings'], settings);
      void queryClient.invalidateQueries({ queryKey: ['profile-view'] });
    },
  });
}

type UploadInput = { kind: MediaKind; uri: string; size?: number; mime?: string };

/**
 * Yukleme + profil guncellemesi tek adimda: yuklenen dosya veritabanina
 * yazilamazsa depodan da silinir, boylece sahipsiz dosya birikmez.
 */
export function useUploadProfileMedia() {
  const queryClient = useQueryClient();
  const session = useSession();

  return useMutation<{ path: string; url: string }, Error, UploadInput>({
    mutationFn: async (input) => {
      const userId = session?.user.id;
      if (!userId) {
        throw new Error('Oturum bulunamadı. Tekrar giriş yap.');
      }

      const uploaded = await uploadProfileMedia({ ...input, userId });
      if (!uploaded.ok) {
        throw new Error(uploaded.error.message);
      }

      const patch: ProfilePatch =
        input.kind === 'avatar'
          ? { avatarPath: uploaded.data.path }
          : { coverPath: uploaded.data.path };

      const saved = await updateMyProfile(patch);
      if (!saved.ok) {
        await deleteProfileMedia(input.kind, uploaded.data.path);
        throw new Error(saved.error.message);
      }

      return uploaded.data;
    },
    onSuccess: (result, variables) => {
      const previous = queryClient.getQueryData<Profile | null>(profileQueryKeys.me);
      if (previous) {
        queryClient.setQueryData<Profile>(profileQueryKeys.me, {
          ...previous,
          avatar_path: variables.kind === 'avatar' ? result.path : previous.avatar_path,
          cover_path: variables.kind === 'cover' ? result.path : previous.cover_path,
        });
      }
      void queryClient.invalidateQueries({ queryKey: profileQueryKeys.me });
      void queryClient.invalidateQueries({ queryKey: ['profile-view'] });
    },
  });
}

export function useRemoveProfileMedia() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, { kind: MediaKind; currentPath: string | null }>({
    mutationFn: async ({ kind, currentPath }) => {
      const patch: ProfilePatch =
        kind === 'avatar' ? { avatarPath: null } : { coverPath: null };
      const saved = await updateMyProfile(patch);
      if (!saved.ok) {
        throw new Error(saved.error.message);
      }
      await deleteProfileMedia(kind, currentPath);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: profileQueryKeys.me });
      void queryClient.invalidateQueries({ queryKey: ['profile-view'] });
    },
  });
}

/**
 * Engel listesi değiştiğinde kullanıcıya ait her yüzey tazelenir: akış, reels,
 * keşif, sohbet, bildirim, pazar yeri, emlak ve yolculuk aramaları. Aksi halde
 * engellenen kişinin içeriği önbellekten görünmeye devam ederdi.
 */
const BLOCK_AFFECTED_QUERY_ROOTS = [
  'feed',
  'reels',
  'stories',
  'explore',
  'discovery',
  'social',
  'profile-view',
  'my-profile',
  'chat',
  'comments',
  'notifications',
  'friends',
  'friend-requests',
  'blocked-users',
  'market',
  're',
  'ride',
  'map',
] as const;

function invalidateAfterBlockChange(queryClient: ReturnType<typeof useQueryClient>) {
  for (const root of BLOCK_AFFECTED_QUERY_ROOTS) {
    void queryClient.invalidateQueries({ queryKey: [root] });
  }
}

export function useBlockedUsers() {
  return useQuery<BlockedUser[]>({
    queryKey: ['blocked-users'],
    queryFn: async () => {
      const result = await fetchBlockedUsers();
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 30_000,
  });
}

export function useBlockUser() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (userId) => {
      const result = await blockUser(userId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: () => {
      invalidateAfterBlockChange(queryClient);
    },
  });
}

export function useUnblockUser() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (userId) => {
      const result = await unblockUser(userId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: () => {
      invalidateAfterBlockChange(queryClient);
      void queryClient.invalidateQueries({ queryKey: profileQueryKeys.me });
    },
  });
}

// -----------------------------------------------------------------------------
// Restrict (kısıtlama)
// -----------------------------------------------------------------------------

export function useRestrictedUsers() {
  return useQuery<RestrictedUser[]>({
    queryKey: ['restricted-users'],
    queryFn: async () => {
      const result = await fetchRestrictedUsers();
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 30_000,
  });
}

function invalidateAfterRestrictChange(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['restricted-users'] });
  void queryClient.invalidateQueries({ queryKey: ['friends'] });
  void queryClient.invalidateQueries({ queryKey: ['profile-connections'] });
  void queryClient.invalidateQueries({ queryKey: ['profile-view'] });
}

export function useRestrictUser() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (userId) => {
      const result = await restrictUser(userId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: () => invalidateAfterRestrictChange(queryClient),
  });
}

export function useUnrestrictUser() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (userId) => {
      const result = await unrestrictUser(userId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: () => invalidateAfterRestrictChange(queryClient),
  });
}
