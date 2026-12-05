import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

/**
 * Genel özellik bayrakları. `app_feature_flags()` RPC'si yalnızca
 * `is_public` işaretli bayrakları { key: enabled } biçiminde döndürür;
 * kayıt/oturumdan bağımsız okunabilir.
 */
export async function fetchFeatureFlags(): Promise<Result<Record<string, boolean>>> {
  const { data, error } = await supabase.rpc('app_feature_flags');
  if (error) {
    return fail(appError('network', error.message));
  }
  return ok((data ?? {}) as Record<string, boolean>);
}

/**
 * `is_public` işaretli uygulama ayarları { key: value } biçiminde
 * döner; kayıt/oturumdan bağımsız okunabilir. Görünen adlar ve
 * genel yapılandırma metinleri buradan beslenir.
 */
export async function fetchPublicSettings(): Promise<Result<Record<string, unknown>>> {
  const { data, error } = await supabase.rpc('app_public_settings');
  if (error) {
    return fail(appError('network', error.message));
  }
  return ok((data ?? {}) as Record<string, unknown>);
}
