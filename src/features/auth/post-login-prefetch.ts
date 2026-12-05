import type { QueryClient } from '@tanstack/react-query';

import { fetchPendingAcceptances } from '@/features/legal/services/legal-service';
import type { PendingAcceptance } from '@/features/legal/types';
import { profileQueryKeys } from '@/features/profile/hooks/use-my-profile';
import { fetchMyProfile, fetchMyRoles, type Profile } from '@/features/profile/services/profile-service';
import type { Result } from '@/utils/result';

import { rememberAccount } from './saved-accounts';
import { finishSignUpFromMetadata } from './signup-completion';

export type PostLoginData = {
  profile: Result<Profile | null>;
  pending: Result<PendingAcceptance[]>;
};

/**
 * Giriş sonrası gereken verileri tek turda toplar.
 *
 * Üç istek paralel gider (toplam süre tek gidiş-dönüş kadar), sonuçlar
 * react-query önbelleğine yazılır: yönlendirilen ekran (feed, menü, sekme
 * çubuğu) aynı verileri yeniden istemez. Profil ve roller daha önce sırayla
 * çekildiği için giriş sonrası ekran geçişi gereksiz yere bekliyordu.
 */
export async function prefetchPostLoginData(queryClient: QueryClient): Promise<PostLoginData> {
  const [profile, pending, roles] = await Promise.all([
    fetchMyProfile(),
    fetchPendingAcceptances(),
    fetchMyRoles(),
  ]);

  if (profile.ok && profile.data) {
    queryClient.setQueryData(profileQueryKeys.me, profile.data);
  }
  queryClient.setQueryData(profileQueryKeys.roles, roles);

  return { profile, pending };
}

export type PostLoginOutcome =
  | { ok: true; destination: string }
  | { ok: false; reason: 'account_deleted' };

/**
 * Oturum açıldıktan sonraki ortak son akış: hesap kayıtlı listeye işlenir,
 * silme sürecindeki hesap elenir ve hedef ekran seçilir (eksikse profil
 * tamamlama, bekleyen sözleşme onayı, değilse akış).
 *
 * E-posta girişi ve şifre sıfırlama sonrası otomatik giriş aynı yolu
 * kullanır — kurtarma kodu doğrulanınca Supabase zaten oturum açar.
 */
export async function completePostLogin(
  queryClient: QueryClient,
  user: { id: string; email?: string | null },
  fallback = '/feed',
): Promise<PostLoginOutcome> {
  const { profile, pending } = await prefetchPostLoginData(queryClient);

  if (profile.ok && profile.data?.account_status === 'deleted') {
    // Silme talebi işlenen hesap: auth kaydı işleyici tarafından kaldırılana
    // dek giriş açık kalır; hesap siliniyor bilgisiyle geri çevrilir.
    return { ok: false, reason: 'account_deleted' };
  }

  rememberAccount({
    id: user.id,
    email: user.email,
    name: profile.ok
      ? `${profile.data?.first_name ?? ''} ${profile.data?.last_name ?? ''}`.trim() || undefined
      : undefined,
    username: profile.ok ? profile.data?.username : undefined,
    avatarPath: profile.ok ? profile.data?.avatar_path : undefined,
  });

  if (!(profile.ok && profile.data?.onboarding_completed)) {
    // Kayıt sırasında verilen bilgiler duruyorsa profil tamamlama ekranı
    // yeniden gösterilmez; profil doğrudan tamamlanır. Çekilen veriler
    // tekrar sorulmaz.
    const destination = await finishSignUpFromMetadata({ profile, pending });
    await queryClient.invalidateQueries({ queryKey: profileQueryKeys.me });
    return { ok: true, destination };
  }
  if (pending.ok && pending.data.length > 0) {
    return { ok: true, destination: '/legal/consent' };
  }
  return { ok: true, destination: fallback };
}
