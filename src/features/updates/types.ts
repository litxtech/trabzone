export type PlatformType = 'ios' | 'android' | 'web';
export type UserSegment = 'all' | 'staff' | 'founders' | 'supporters';
export type CampaignStatus = 'draft' | 'published' | 'paused' | 'archived';

export type UpdateCampaign = {
  id: string;
  title: string;
  description: string;
  image_url: string | null;
  target_version: string;
  min_version: string | null;
  platform: 'all' | 'ios' | 'android';
  user_segment?: UserSegment;
  is_forced: boolean;
  status?: CampaignStatus;
  action_label: string;
  postpone_hours: number;
  ios_url: string | null;
  android_url: string | null;
  starts_at: string | null;
  ends_at: string | null;
  created_at?: string;
  dismissed_count?: number;
  postponed_count?: number;
  /** Hedef sürüme geçmemiş hesap sayısı (cihaz kayıtlarından, canlı). */
  outdated_count?: number;
  /** Admin'in son toplu bildirim gönderim zamanı. */
  bulk_notified_at?: string | null;
  /** Şu ana kadar toplu bildirim gönderilen hesap sayısı (birikimli). */
  bulk_notified_count?: number;
};

export type UpdateCampaignInput = {
  id?: string;
  title: string;
  description: string;
  image_url?: string | null;
  target_version: string;
  min_version?: string | null;
  platform: 'all' | 'ios' | 'android';
  user_segment: UserSegment;
  is_forced: boolean;
  status: CampaignStatus;
  action_label: string;
  postpone_hours: number;
  ios_url?: string | null;
  android_url?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
};
