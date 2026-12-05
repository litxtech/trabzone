import type { ActivityItem } from './services/account-activity-service';

/** Hesap verisi PDF'inin girdi modeli (temiz Türkçe metinler sunucudan gelir). */
export type AccountActivityPdfInput = {
  displayName: string;
  period: { from: string; to: string } | null;
  timezone: string;
  total: number;
  items: ActivityItem[];
  usage: { today: number; week: number; total: number } | null;
};
