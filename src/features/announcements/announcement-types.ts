/**
 * Duyuru blok şeması — `announcements.content` jsonb sütununun istemci
 * tarafındaki karşılığı. Sunucu `tz_announcement_content_error` ile aynı
 * kuralları doğrular; buradaki tipler ve yardımcılar editör ile mobil
 * renderer'ın ortak sözleşmesidir.
 */

export type AnnouncementBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; text: string; level?: 2 | 3 }
  | { type: 'quote'; text: string }
  | { type: 'list'; ordered?: boolean; items: { text: string }[] }
  | {
      type: 'image';
      src: string;
      alt?: string;
      caption?: string;
      size?: 'small' | 'medium' | 'large';
    }
  | { type: 'divider' }
  | { type: 'button'; label: string; url: string; style?: 'primary' | 'secondary' | 'outline' };

export type AnnouncementAudience = { type: string; value?: string };

export type AnnouncementType =
  | 'general'
  | 'app_update'
  | 'important'
  | 'maintenance'
  | 'event'
  | 'campaign'
  | 'feature'
  | 'personal';

export const ANNOUNCEMENT_TYPES: { key: AnnouncementType; label: string }[] = [
  { key: 'general', label: 'Genel duyuru' },
  { key: 'app_update', label: 'Uygulama güncellemesi' },
  { key: 'important', label: 'Önemli bilgilendirme' },
  { key: 'maintenance', label: 'Sistem bakımı' },
  { key: 'event', label: 'Etkinlik' },
  { key: 'campaign', label: 'Kampanya' },
  { key: 'feature', label: 'Yeni özellik' },
  { key: 'personal', label: 'Kişiye özel' },
];

export type AnnouncementListItem = {
  id: string;
  title: string;
  subtitle: string | null;
  type: AnnouncementType;
  excerpt: string | null;
  cover_image: string | null;
  author_name: string;
  published_at: string;
  pinned: boolean;
  viewed: boolean;
  read: boolean;
  completed: boolean;
  favorited: boolean;
  unread: boolean;
};

export type AnnouncementListPage = {
  items: AnnouncementListItem[];
  next_cursor: string | null;
  has_more: boolean;
};

export type AnnouncementState = {
  viewed: boolean;
  read: boolean;
  completed: boolean;
  favorited: boolean;
  hidden: boolean;
};

export type AnnouncementDetail = {
  id: string;
  title: string;
  subtitle: string | null;
  type: AnnouncementType;
  content: AnnouncementBlock[];
  cover_image: string | null;
  cover_alt: string | null;
  published_at: string;
  expires_at: string | null;
  author_name: string;
  pinned: boolean;
  state: AnnouncementState;
};
