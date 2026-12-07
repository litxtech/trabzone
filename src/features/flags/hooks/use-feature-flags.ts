import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { postgresChannel } from '@/services/supabase/realtime';
import { unwrap } from '@/utils/result';

import { fetchFeatureFlags, fetchPublicSettings } from '../services/feature-flag-service';

export const featureFlagKeys = {
  all: ['feature-flags'] as const,
  publicSettings: ['app-public-settings'] as const,
};

type RealtimeEntry = {
  users: number;
  channel: ReturnType<typeof postgresChannel>;
};

/**
 * `useFeature` her PostCard/yorum gibi küçük bileşende çağrılabildiği için
 * realtime aboneliği bileşen başına açılırsa düzinelerce kanal oluşuyordu.
 * Abonelik QueryClient başına referans sayısıyla tekilleştirilir: son
 * tüketici ayrılınca kanal kapanır.
 */
function acquireRealtime(
  queryClient: QueryClient,
  store: WeakMap<QueryClient, RealtimeEntry>,
  topic: string,
  table: string,
  queryKey: readonly unknown[],
): () => void {
  let entry = store.get(queryClient);
  if (!entry) {
    const channel = postgresChannel(topic)
      .on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        void queryClient.invalidateQueries({ queryKey });
      })
      .subscribe();
    entry = { users: 0, channel };
    store.set(queryClient, entry);
  }
  entry.users += 1;

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    entry.users -= 1;
    if (entry.users === 0) {
      store.delete(queryClient);
      void entry.channel.unsubscribe();
    }
  };
}

const featureFlagRealtime = new WeakMap<QueryClient, RealtimeEntry>();
const appSettingsRealtime = new WeakMap<QueryClient, RealtimeEntry>();

/**
 * Tüm genel özellik bayraklarını { key: enabled } olarak döndürür.
 * `feature_flags` tablosu supabase_realtime yayınına dahil olduğu için
 * yönetici panelinden yapılan değişiklik postgres_changes ile anında
 * istemciye yansır — sayfa yenilemeye gerek yok.
 */
export function useFeatureFlags() {
  const queryClient = useQueryClient();

  useEffect(
    () =>
      acquireRealtime(
        queryClient,
        featureFlagRealtime,
        'feature-flags',
        'feature_flags',
        featureFlagKeys.all,
      ),
    [queryClient],
  );

  return useQuery<Record<string, boolean>, Error>({
    queryKey: featureFlagKeys.all,
    queryFn: async () => unwrap(await fetchFeatureFlags()),
    // Bayraklar yönetici tarafından anında değiştirilebilir; kısa taze
    // süre + realtime aboneliği ile eski değer ekranda kalmaz.
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

/**
 * Tek bir bayrağın açık/kapalı durumu. Bayrak yoksa veya henüz
 * yüklenmediyse `true` döner — bilinmeyen özellikler varsayılan olarak
 * açık sayılır (geriye dönük uyumluluk).
 */
export function useFeature(key: string): boolean {
  const { data } = useFeatureFlags();
  return data ? data[key] !== false : true;
}

/**
 * `is_public` uygulama ayarları. Yönetici paneli → Uygulama Ayarları
 * üzerinden değişen değerler postgres_changes ile anında istemciye
 * yansır (app_settings realtime yayınına dahildir); yansımayan
 * ortamlarda kısa taze süre + odak tazelemesi devreye girer.
 */
export function usePublicSettings() {
  const queryClient = useQueryClient();

  useEffect(
    () =>
      acquireRealtime(
        queryClient,
        appSettingsRealtime,
        'app-settings',
        'app_settings',
        featureFlagKeys.publicSettings,
      ),
    [queryClient],
  );

  return useQuery<Record<string, unknown>, Error>({
    queryKey: featureFlagKeys.publicSettings,
    queryFn: async () => unwrap(await fetchPublicSettings()),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}
