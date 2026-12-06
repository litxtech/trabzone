import type Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

import type {
  HelpAudience,
  HelpCategory,
  HelpRequestStatus,
  HelpShareMode,
  HelpUrgency,
} from './types';

type IconName = ComponentProps<typeof Ionicons>['name'];

export type HelpCategoryMeta = {
  key: HelpCategory;
  label: string;
  description: string;
  icon: IconName;
  /** Kategoriye özel alt ihtiyaç türleri (sub_kind). */
  subKinds: { key: string; label: string }[];
  /** Acil tıbbi/şiddet riski uyarısı gösterilsin mi. */
  emergencyHint?: boolean;
};

export const HELP_CATEGORIES: HelpCategoryMeta[] = [
  {
    key: 'vehicle',
    label: 'Araç ve Yol Yardımı',
    description: 'Arıza, akü, lastik, yakıt, çekici',
    icon: 'car-sport-outline',
    subKinds: [
      { key: 'breakdown', label: 'Araç arızası' },
      { key: 'battery', label: 'Akü takviyesi' },
      { key: 'tire', label: 'Lastik problemi' },
      { key: 'fuel', label: 'Yakıt ihtiyacı' },
      { key: 'tow', label: 'Çekici desteği' },
      { key: 'ride', label: 'Ulaşım desteği' },
      { key: 'other', label: 'Diğer araç sorunu' },
    ],
  },
  {
    key: 'shelter',
    label: 'Barınma ve Güvenli Yer',
    description: 'Konaklama, güvenli nokta, gece kalacak yer',
    icon: 'home-outline',
    subKinds: [
      { key: 'street', label: 'Sokakta kaldım' },
      { key: 'lodging', label: 'Geçici konaklama' },
      { key: 'safe_place', label: 'Güvenli bir yere ulaşmak istiyorum' },
      { key: 'travel_stay', label: 'Yolculukta konaklama sorunu' },
      { key: 'other', label: 'Diğer barınma ihtiyacı' },
    ],
  },
  {
    key: 'transport',
    label: 'Ulaşım ve Yolculuk',
    description: 'Eve ulaşım, yolunu kaybetme, araçsız kalma',
    icon: 'navigate-outline',
    subKinds: [
      { key: 'home', label: 'Eve ulaşmam gerekiyor' },
      { key: 'ride_needed', label: 'Ulaşım arıyorum' },
      { key: 'lost', label: 'Yolumu kaybettim' },
      { key: 'no_vehicle', label: 'Aracım yok' },
      { key: 'other', label: 'Diğer ulaşım ihtiyacı' },
    ],
  },
  {
    key: 'essentials',
    label: 'Temel İhtiyaçlar',
    description: 'Yiyecek, su, giysi, bebek/çocuk ihtiyacı',
    icon: 'basket-outline',
    subKinds: [
      { key: 'food', label: 'Yiyecek' },
      { key: 'water', label: 'Su' },
      { key: 'clothing', label: 'Giysi' },
      { key: 'child', label: 'Bebek / çocuk ihtiyacı' },
      { key: 'basic', label: 'Temel ihtiyaç desteği' },
    ],
  },
  {
    key: 'health',
    label: 'Sağlık ve İlaç Erişimi',
    description: 'Eczane / sağlık kuruluşuna ulaşım, ilaç temini',
    icon: 'medkit-outline',
    emergencyHint: true,
    subKinds: [
      { key: 'pharmacy', label: 'Eczaneye ulaşım' },
      { key: 'medicine', label: 'İlaç temin desteği' },
      { key: 'hospital_ride', label: 'Sağlık kuruluşuna ulaşım' },
      { key: 'other', label: 'Diğer sağlık erişimi' },
    ],
  },
  {
    key: 'safety',
    label: 'Güvenlik ve Diğer',
    description: 'Güvenli noktaya ulaşma, kayıp eşya, günlük destek',
    icon: 'shield-half-outline',
    emergencyHint: true,
    subKinds: [
      { key: 'safe_point', label: 'Güvenli bir noktaya ulaşma' },
      { key: 'situation', label: 'Yardıma ihtiyaç duyduğum bir durum' },
      { key: 'lost_item', label: 'Kayıp eşya' },
      { key: 'daily', label: 'Günlük yaşam desteği' },
      { key: 'other', label: 'Diğer' },
    ],
  },
];

export const HELP_CATEGORY_MAP: Record<HelpCategory, HelpCategoryMeta> = Object.fromEntries(
  HELP_CATEGORIES.map((c) => [c.key, c]),
) as Record<HelpCategory, HelpCategoryMeta>;

export const URGENCY_META: Record<
  HelpUrgency,
  { label: string; tone: 'muted' | 'info' | 'warning' | 'danger' }
> = {
  low: { label: 'Acil değil', tone: 'muted' },
  normal: { label: 'Normal', tone: 'info' },
  high: { label: 'Acil', tone: 'warning' },
  critical: { label: 'Çok acil', tone: 'danger' },
};

export const STATUS_META: Record<
  HelpRequestStatus,
  { label: string; tone: 'muted' | 'info' | 'success' | 'warning' | 'danger' }
> = {
  draft: { label: 'Taslak', tone: 'muted' },
  open: { label: 'Yayında', tone: 'info' },
  in_progress: { label: 'Yardım sürüyor', tone: 'warning' },
  resolved: { label: 'Çözüldü', tone: 'success' },
  closed: { label: 'Kapatıldı', tone: 'muted' },
  cancelled: { label: 'İptal edildi', tone: 'muted' },
  expired: { label: 'Süresi doldu', tone: 'muted' },
  review: { label: 'İncelemede', tone: 'warning' },
  admin_closed: { label: 'Yönetici kapattı', tone: 'danger' },
};

export const SHARE_MODE_META: Record<HelpShareMode, { label: string; hint: string }> = {
  district: { label: 'Yalnızca ilçe', hint: 'Konumun hiç gösterilmez' },
  approx: { label: 'Yaklaşık konum', hint: '~1 km alan olarak görünür' },
  accepted: { label: 'Kabul ettiğim kişiyle', hint: 'Konumun yalnızca yardımcına açılır' },
  meetup: { label: 'Buluşma noktası', hint: 'Güvenli bir nokta belirt' },
};

export const AUDIENCE_META: Record<HelpAudience, { label: string; hint: string }> = {
  nearby: { label: 'Yakınımdakiler', hint: 'İlçendeki üyeler' },
  district: { label: 'İlçe', hint: 'Aynı ilçedeki üyeler' },
  city: { label: 'Şehir', hint: 'Trabzon geneli' },
  community: { label: 'Trabzone topluluğu', hint: 'En geniş erişim' },
};

/** Trabzon ilçeleri — konum izni yokken manuel seçim. */
export const TRABZON_DISTRICTS = [
  'Akçaabat',
  'Araklı',
  'Arsin',
  'Beşikdüzü',
  'Çarşıbaşı',
  'Çaykara',
  'Dernekpazarı',
  'Düzköy',
  'Hayrat',
  'Köprübaşı',
  'Maçka',
  'Of',
  'Ortahisar',
  'Sürmene',
  'Şalpazarı',
  'Tonya',
  'Vakfıkebir',
  'Yomra',
];

export const DEFAULT_CITY = 'Trabzon';

/** Zaman çizelgesi olay etiketleri. */
export const EVENT_LABELS: Record<string, string> = {
  created: 'Çağrı oluşturuldu',
  published: 'Çağrı topluluğa iletildi',
  offer_received: 'Yardım teklifi geldi',
  offer_accepted: 'Yardım teklifi kabul edildi',
  offer_declined: 'Bir teklif reddedildi',
  offer_withdrawn: 'Bir teklif geri çekildi',
  contacted: 'İletişim kuruldu',
  started: 'Yardım süreci başladı',
  awaiting_confirm: 'Çözüm teyidi bekleniyor',
  requester_confirmed: 'Talep sahibi çözümü teyit etti',
  helper_confirmed: 'Yardım eden kişi çözümü teyit etti',
  still_needed: 'Talep sahibi hâlâ destek bekliyor',
  confirm_conflict: 'Çelişkili teyit — incelemede',
  resolved: 'Çağrı çözüldü',
  closed: 'Çağrı kapatıldı',
  cancelled: 'Talep sahibi iptal etti',
  expired: 'Çağrının süresi doldu',
  reopened: 'Çağrı yeniden yayınlandı',
  review_submitted: 'Değerlendirme gönderildi',
  admin_action: 'Yönetici işlemi',
  notice_sent: 'Topluluk teşekkür duyurusu gönderildi',
  notice_failed: 'Teşekkür duyurusu gönderilemedi',
};
