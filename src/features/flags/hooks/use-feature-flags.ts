import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { postgresChannel } from '@/services/supabase/realtime';
import { unwrap } from '@/utils/result';

import { fetchFeatureFlags, fetchPublicSettings } from '../services/feature-flag-service';

export const featureFlagKeys = {
  all: ['feature-flags'] as const,
  publicSettings: ['app-public-settings'] as const,
};

/**
 * Tüm genel özellik bayraklarını { key: enabled } olarak döndürür.
 * `feature_flags` tablosu supabase_realtime yayınına dahil olduğu için
 * yönetici panelinden yapılan değişiklik postgres_changes ile anında
 * istemciye yansır — sayfa yenilemeye gerek yok.
 */
export function useFeatureFlags() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const channel = postgresChannel('feature-flags')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'feature_flags' }, () => {
        void queryClient.invalidateQueries({ queryKey: featureFlagKeys.all });
      })
      .subscribe();
    return () => {
      void channel.unsubscribe();
    };
  }, [queryClient]);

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

  useEffect(() => {
    const channel = postgresChannel('app-settings')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, () => {
        void queryClient.invalidateQueries({ queryKey: featureFlagKeys.publicSettings });
      })
      .subscribe();
    return () => {
      void channel.unsubscribe();
    };
  }, [queryClient]);

  return useQuery<Record<string, unknown>, Error>({
    queryKey: featureFlagKeys.publicSettings,
    queryFn: async () => unwrap(await fetchPublicSettings()),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}
