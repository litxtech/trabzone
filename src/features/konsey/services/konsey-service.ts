import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { postgresChannel } from '@/services/supabase/realtime';
import { fail, ok, type Result } from '@/utils/result';

import type { KonseyMember, KonseyReportCategory } from '../types';

/**
 * KONSEY RPC istemcisi. Yetki kontrolleri sunucudadır (security definer);
 * buradaki yardımcılar hata metnini Türkçeleştirir ve `Result` sarar.
 */

const RPC_MESSAGES: Record<string, string> = {
  konsey_banned: 'Konseye katılman engellendi.',
  speak_banned: 'Konseyde konuşman engellendi; dinlemeye devam edebilirsin.',
  not_a_member: 'Önce Konseye katılmalısın.',
  invalid_category: 'Bildirim nedeni geçersiz.',
  invalid_description: 'Açıklama çok uzun.',
  rate_limited: 'Çok sık bildirim gönderdin. Biraz sonra tekrar dene.',
};

function mapError(error: { message?: string } | null): ReturnType<typeof appError> {
  const token = (error?.message ?? '').trim().split(/\s/)[0] ?? '';
  const known = RPC_MESSAGES[token];
  if (known) {
    return appError('forbidden', known);
  }
  return rpcError(error as never);
}

/** Topluluğa katılır. 'join' banı varsa sunucu reddeder. */
export async function joinKonsey(): Promise<Result<null>> {
  const { error } = await supabase.rpc('konsey_join');
  if (error) {
    return fail(mapError(error));
  }
  return ok(null);
}

/** Topluluktan ayrılır: üyelik ve söz hakkı birlikte kapanır. */
export async function leaveKonsey(): Promise<Result<null>> {
  const { error } = await supabase.rpc('konsey_leave');
  if (error) {
    return fail(mapError(error));
  }
  return ok(null);
}

/**
 * Üyeyi canlı tutar; söz hakkı varsa süresini de uzatır.
 * Oturum açıkken periyodik çağrılır (30 sn), yalnızca uygulama ön plandayken.
 */
export async function konseyHeartbeat(): Promise<void> {
  await supabase.rpc('konsey_heartbeat').then(undefined, () => undefined);
}

/**
 * Uygulama arka plana geçti: üyeyi ANINDA baygın işaretle (üyelik satırı
 * kalır, last_seen eskiye çekilir). UPDATE realtime olayı izleyicilerde
 * listeyi tazeler — avatar ~90 sn beklemeden soluklaşır; söz/kuyruk da
 * iade edilir. Ulaşamazsa 90 sn'lik eşik yedek olarak devreye girer.
 */
export async function konseyAway(): Promise<void> {
  await supabase.rpc('konsey_away').then(undefined, () => undefined);
}

/**
 * Üye listesi + konuşma durumu. Üyelik kalıcıdır: kalp atışı kesilen üye
 * listede `active=false` (baygın) kalır, manuel çıkış/kick ile silinir.
 */
export async function fetchKonseyMembers(): Promise<Result<KonseyMember[]>> {
  const { data, error } = await supabase.rpc('konsey_members');
  if (error) {
    return fail(appError('unknown'));
  }
  return ok((data as KonseyMember[] | null) ?? []);
}

/**
 * Kullanıcının üyelik satırı duruyor mu? Tek indeksli okuma — uygulama
 * açılışı/öne gelişte "sessiz yeniden bağlan" kararı için kullanılır.
 */
export async function fetchKonseyMembership(userId: string): Promise<boolean> {
  const { data } = await supabase
    .from('konsey_members')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();
  return Boolean(data);
}

/**
 * Basılı tut & konuş: söz hakkı ister. 'granted' mikrofon açılabilir,
 * 'queued' sıra dolu — istemci boşalan slotta yeniden dener.
 */
export async function acquireKonseyFloor(): Promise<Result<'granted' | 'queued'>> {
  const { data, error } = await supabase.rpc('konsey_floor_acquire');
  if (error) {
    return fail(mapError(error));
  }
  const status = (data as { status?: string } | null)?.status;
  return ok(status === 'granted' ? 'granted' : 'queued');
}

/** Parmak bırakıldığında söz hakkını geri verir. */
export async function releaseKonseyFloor(): Promise<void> {
  await supabase.rpc('konsey_floor_release').then(undefined, () => undefined);
}

/** Üyelik ve söz tablosundaki değişimleri dinler (liste + konuşan animasyonu). */
export function subscribeKonsey(onChange: () => void): () => void {
  const channel = postgresChannel('konsey');
  channel
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'konsey_members' },
      onChange,
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'konsey_floor' },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * Söz tablosunun satır-ölçekli realtime akışı (ducking için):
 *  - INSERT/UPDATE → (user_id, granted_at) taşıyan `new` satırı
 *  - DELETE → yalnızca PK döner (replica identity); `user_id` PK'dir
 *
 * `subscribeKonsey`'den farkı: debounce'suzdur ve satır verisini taşır —
 * konuşan önceliği üye listesinin ~1.2 sn'lik tazelemesini beklemeden
 * saniyenin altında uygulanır.
 */
export function subscribeKonseyFloor(handlers: {
  onUpsert: (userId: string, grantedAt: string) => void;
  onRemove: (userId: string) => void;
}): () => void {
  const channel = postgresChannel('konsey-floor');
  const upsert = (payload: { new: Record<string, unknown> }) => {
    const row = payload.new as { user_id?: string; granted_at?: string };
    if (row.user_id && row.granted_at) {
      handlers.onUpsert(row.user_id, row.granted_at);
    }
  };
  channel
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'konsey_floor' }, upsert)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'konsey_floor' }, upsert)
    .on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'konsey_floor' },
      (payload) => {
        const userId = (payload.old as { user_id?: string }).user_id;
        if (userId) {
          handlers.onRemove(userId);
        }
      },
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * Kendi üye/söz satırlarının realtime akışı:
 *  - üye DELETE  → kick / join banı (service role siler)
 *  - floor INSERT → kuyruktan otomatik terfi (sunucu tetikleyicisi ekler)
 *  - floor DELETE → konuşma kesildi (cut_speech/ban_speech veya süre)
 */
export function subscribeOwnKonseyRows(
  userId: string,
  handlers: {
    onMemberRemoved: () => void;
    onFloorGranted: () => void;
    onFloorRemoved: () => void;
  },
): () => void {
  const channel = postgresChannel('konsey-own');
  channel
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'konsey_members',
        filter: `user_id=eq.${userId}`,
      },
      handlers.onMemberRemoved,
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'konsey_floor',
        filter: `user_id=eq.${userId}`,
      },
      handlers.onFloorGranted,
    )
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'konsey_floor',
        filter: `user_id=eq.${userId}`,
      },
      handlers.onFloorRemoved,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** KONSEY / ses bildirimi. Hız sınırı ve kategori kontrolü sunucudadır. */
export async function reportKonsey(input: {
  category: KonseyReportCategory;
  description?: string;
  subjectId?: string | null;
}): Promise<Result<{ id: string }>> {
  const { data, error } = await supabase.rpc('konsey_report_add', {
    p_category: input.category,
    p_description: input.description?.trim() || null,
    p_subject_id: input.subjectId ?? null,
  });
  if (error) {
    return fail(mapError(error));
  }
  const row = (data as { id?: string } | null) ?? null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok({ id: row.id });
}
