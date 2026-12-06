import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';
import type { UpdateCampaign, UpdateCampaignInput } from './types';
import { getCurrentAppVersion, isUpdateAvailable } from './version-utils';

const STORAGE_KEY_LAST_CAMPAIGN = 'trabzone.update.last_campaign.v1';
const STORAGE_KEY_LOCAL_DISMISS = 'trabzone.update.dismissed.';
const STORAGE_KEY_LOCAL_POSTPONE = 'trabzone.update.postponed.';

/**
 * Aktif güncelleme kampanyasını getirir.
 * Çevrimdışı durumda son geçerli ayarları yerel önbellekten okur.
 */
export async function fetchActiveUpdateCampaign(): Promise<Result<UpdateCampaign | null>> {
  const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'all';
  const currentVersion = getCurrentAppVersion();

  try {
    const { data, error } = await supabase.rpc('get_active_update_campaign', {
      p_platform: platform,
      p_current_version: currentVersion,
    });

    if (error) {
      // Çevrimdışı/ağ hatası: son önbelleğe alınmış kampanyayı dene
      return getCachedCampaign(currentVersion);
    }

    const campaign = (data as UpdateCampaign | null) ?? null;

    if (campaign) {
      // Sürüm kontrolü: eğer kullanıcı zaten target_version veya daha yenisinde ise gösterme!
      if (!isUpdateAvailable(currentVersion, campaign.target_version)) {
        return ok(null);
      }

      // Yerel misafir/çevrimdışı erteleme & gizleme kontrolü
      const isDismissedLocally = await checkLocalDismiss(campaign.id);
      if (isDismissedLocally && !campaign.is_forced) {
        return ok(null);
      }

      const isPostponedLocally = await checkLocalPostpone(campaign.id);
      if (isPostponedLocally && !campaign.is_forced) {
        return ok(null);
      }

      // Son geçerli kampanyayı önbelleğe yaz
      void AsyncStorage.setItem(STORAGE_KEY_LAST_CAMPAIGN, JSON.stringify(campaign)).catch(() => {});
    } else {
      void AsyncStorage.removeItem(STORAGE_KEY_LAST_CAMPAIGN).catch(() => {});
    }

    return ok(campaign);
  } catch {
    return getCachedCampaign(currentVersion);
  }
}

async function getCachedCampaign(currentVersion: string): Promise<Result<UpdateCampaign | null>> {
  try {
    const cached = await AsyncStorage.getItem(STORAGE_KEY_LAST_CAMPAIGN);
    if (!cached) return ok(null);
    const campaign = JSON.parse(cached) as UpdateCampaign;
    if (!isUpdateAvailable(currentVersion, campaign.target_version)) {
      return ok(null);
    }
    const isDismissed = await checkLocalDismiss(campaign.id);
    if (isDismissed && !campaign.is_forced) return ok(null);
    const isPostponed = await checkLocalPostpone(campaign.id);
    if (isPostponed && !campaign.is_forced) return ok(null);
    return ok(campaign);
  } catch {
    return ok(null);
  }
}

async function checkLocalDismiss(campaignId: string): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(`${STORAGE_KEY_LOCAL_DISMISS}${campaignId}`);
    return val === '1';
  } catch {
    return false;
  }
}

async function checkLocalPostpone(campaignId: string): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(`${STORAGE_KEY_LOCAL_POSTPONE}${campaignId}`);
    if (!val) return false;
    const until = parseInt(val, 10);
    return Date.now() < until;
  } catch {
    return false;
  }
}

/**
 * Kampanyayı kapat (bir daha gösterme).
 * Hem backend'de hesap bazında saklar, hem yerel depolamada tutar.
 */
export async function dismissUpdateCampaign(campaignId: string): Promise<Result<boolean>> {
  const currentVersion = getCurrentAppVersion();
  try {
    await AsyncStorage.setItem(`${STORAGE_KEY_LOCAL_DISMISS}${campaignId}`, '1');
    const { error } = await supabase.rpc('record_update_campaign_interaction', {
      p_campaign_id: campaignId,
      p_action: 'dismiss',
      p_app_version: currentVersion,
    });
    if (error) {
      // Çevrimdışı olsa bile yerelde saklandı
      return ok(true);
    }
    return ok(true);
  } catch {
    return ok(true);
  }
}

/**
 * Kampanyayı ertele ("Daha Sonra").
 */
export async function postponeUpdateCampaign(campaignId: string, postponeHours: number): Promise<Result<boolean>> {
  const currentVersion = getCurrentAppVersion();
  const until = Date.now() + postponeHours * 3600 * 1000;
  try {
    await AsyncStorage.setItem(`${STORAGE_KEY_LOCAL_POSTPONE}${campaignId}`, String(until));
    const { error } = await supabase.rpc('record_update_campaign_interaction', {
      p_campaign_id: campaignId,
      p_action: 'postpone',
      p_app_version: currentVersion,
    });
    if (error) {
      return ok(true);
    }
    return ok(true);
  } catch {
    return ok(true);
  }
}

// -----------------------------------------------------------------------------
// Admin İşlemleri
// -----------------------------------------------------------------------------

export async function adminFetchUpdateCampaigns(): Promise<Result<UpdateCampaign[]>> {
  const { data, error } = await supabase.rpc('admin_get_update_campaigns');
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as UpdateCampaign[]) ?? []);
}

export async function adminSaveUpdateCampaign(input: UpdateCampaignInput): Promise<Result<string>> {
  const { data, error } = await supabase.rpc('admin_save_update_campaign', {
    p_data: input,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as { id: string }).id);
}

export async function adminSetUpdateCampaignStatus(
  campaignId: string,
  status: 'draft' | 'published' | 'paused' | 'archived',
): Promise<Result<boolean>> {
  const { error } = await supabase.rpc('admin_set_update_campaign_status', {
    p_campaign_id: campaignId,
    p_status: status,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(true);
}

export async function adminDeleteUpdateCampaign(campaignId: string): Promise<Result<boolean>> {
  const { error } = await supabase.rpc('admin_delete_update_campaign', {
    p_campaign_id: campaignId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(true);
}

export type BulkNotifyResult = {
  notified: number;
  campaign_id: string;
  target_version: string;
  platform: string;
};

/**
 * Hedef sürüme geçmemiş hesaplara toplu bildirim gönderir.
 * Bildirim `notifications` tablosuna yazılır; push hattı cihazlara dağıtır.
 */
export async function adminNotifyOutdatedUsers(
  campaignId: string,
  title?: string,
  body?: string,
): Promise<Result<BulkNotifyResult>> {
  const { data, error } = await supabase.rpc('admin_notify_outdated_users', {
    p_campaign_id: campaignId,
    p_title: title ?? null,
    p_body: body ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as BulkNotifyResult);
}

export async function adminResetUpdateCampaignInteractions(campaignId: string): Promise<Result<boolean>> {
  const { error } = await supabase.rpc('admin_reset_update_campaign_interactions', {
    p_campaign_id: campaignId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(true);
}
