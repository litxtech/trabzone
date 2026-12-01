import Ionicons from '@expo/vector-icons/Ionicons';

export type LegacyFlag = 'likes' | 'comments' | 'follows' | 'messages' | 'orders' | 'support';

export type NotificationKindRow = {
  id: string;
  label: string;
  description: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  /** Sunucudaki `notifications.kind` değerleri. */
  kinds: string[];
  /** Eski altı kategori anahtarı; varsa bu satır onu da günceller. */
  legacy?: LegacyFlag;
  /** Kritik bildirimler kullanıcı tarafından kapatılamaz. */
  locked?: boolean;
};

/**
 * Bildirim ayarları ekranındaki tüm tür anahtarları.
 *
 * Sunucu `muted_kinds` dizisini `notifications_list`, `notifications_unread_count`,
 * `tz_notify` ve push kuyruğunda birlikte uygular; bu yüzden burada listelenen
 * her tür uygulamanın tamamında geçerli olur.
 */
export const NOTIFICATION_KIND_GROUPS: { title: string; rows: NotificationKindRow[] }[] = [
  {
    title: 'SOSYAL',
    rows: [
      {
        id: 'likes',
        label: 'Beğeniler',
        description: 'Gönderilerini beğenenler',
        icon: 'heart-outline',
        kinds: ['like'],
        legacy: 'likes',
      },
      {
        id: 'comments',
        label: 'Yorumlar ve bahsetmeler',
        description: 'Yorumlar ve @bahsetmeler',
        icon: 'chatbubble-outline',
        kinds: ['comment', 'mention'],
        legacy: 'comments',
      },
      {
        id: 'follows',
        label: 'Yeni bağlantılar',
        description: 'Sana bağlantı kuranlar',
        icon: 'person-add-outline',
        kinds: ['follow'],
        legacy: 'follows',
      },
      {
        id: 'group_invites',
        label: 'Grup davetleri',
        description: 'Sohbet grubu davetleri',
        icon: 'people-outline',
        kinds: ['group_invite'],
      },
    ],
  },
  {
    title: 'TOPLULUK',
    rows: [
      {
        id: 'new_members',
        label: 'Yeni üyeler',
        description: 'Aynı şehirdeki yeni üyelerin tanıtımı ve haftalık özetler',
        icon: 'sparkles-outline',
        kinds: ['new_member', 'new_member_digest'],
      },
    ],
  },
  {
    title: 'SES ODALARI',
    rows: [
      {
        id: 'room_started',
        label: 'Yeni ses odaları',
        description: 'Takip ettiğin kişiler oda açtığında',
        icon: 'mic-outline',
        kinds: ['room_started'],
      },
      {
        id: 'room_speaker',
        label: 'Konuşmacı bildirimleri',
        description: 'Takip ettiklerin konuşmacı olarak sahneye çıktığında',
        icon: 'mic-circle-outline',
        kinds: ['room_speaker'],
      },
      {
        id: 'room_invites',
        label: 'Oda davetleri',
        description: 'Oda davetleri, istekler ve yardımcı lider atamaları',
        icon: 'people-circle-outline',
        kinds: ['room_invite', 'room_request', 'room_accept', 'room_cohost'],
      },
    ],
  },
  {
    title: 'MESAJLAR',
    rows: [
      {
        id: 'messages',
        label: 'Sohbet mesajları',
        description: 'Birebir ve grup sohbetleri',
        icon: 'chatbubbles-outline',
        kinds: ['message'],
        legacy: 'messages',
      },
      {
        id: 'market_messages',
        label: 'Pazaryeri mesajları',
        description: 'Satıcı ve alıcı yazışmaları',
        icon: 'storefront-outline',
        kinds: ['market_message'],
      },
    ],
  },
  {
    title: 'İŞLEMLER',
    rows: [
      {
        id: 'orders',
        label: 'Siparişler',
        description: 'Sipariş ve ilan hareketleri',
        icon: 'bag-check-outline',
        kinds: ['order'],
        legacy: 'orders',
      },
      {
        id: 'support',
        label: 'Destek talepleri',
        description: 'Destek ekibinden yanıtlar',
        icon: 'headset-outline',
        kinds: ['support'],
        legacy: 'support',
      },
      {
        id: 'ride',
        label: 'Yolculuk bildirimleri',
        description: 'Sürücü ve yolcu güncellemeleri',
        icon: 'car-outline',
        kinds: ['ride'],
      },
    ],
  },
  {
    title: 'İÇERİK',
    rows: [
      {
        id: 'live_news',
        label: 'Anlık gelişmeler',
        description: 'Takip ettiğin kişiler ve seçtiğin ilçe',
        icon: 'flash-outline',
        kinds: ['live_news', 'live_news_verified'],
      },
      {
        id: 'news',
        label: 'Haber bildirimleri',
        description: 'Öne çıkan haber ve duyurular',
        icon: 'newspaper-outline',
        kinds: ['news'],
      },
      {
        id: 'system',
        label: 'Sistem duyuruları',
        description: 'Uygulama duyuruları ve bilgilendirmeler',
        icon: 'information-circle-outline',
        kinds: ['system'],
      },
      {
        id: 'security',
        label: 'Güvenlik uyarıları',
        description: 'Hesap güvenliği için her zaman açık',
        icon: 'shield-checkmark-outline',
        kinds: ['security'],
        locked: true,
      },
    ],
  },
];

/**
 * Eski altı kategori anahtarının yönettiği bildirim türleri.
 *
 * Sunucu `notification_prefs_set` içinde `muted_kinds` gönderilmediğinde bu
 * eşlemeyi kullanır; iki ekran da (bu panel ve klasik ayar ekranı) aynı
 * eşlemeyle `muted_kinds` dizisini günceller.
 */
export const LEGACY_KIND_MAP: Record<LegacyFlag, string[]> = {
  likes: ['like'],
  comments: ['comment', 'mention'],
  follows: ['follow', 'group_invite'],
  messages: ['message', 'market_message', 'group_invite'],
  orders: ['order'],
  support: ['support'],
};

/** Eski kategori anahtarını ve ona bağlı türleri birlikte açar/kapatır. */
export function toggleLegacyCategory(
  value: { muted_kinds?: string[] } & Partial<Record<LegacyFlag, boolean>>,
  legacy: LegacyFlag,
  next: boolean,
) {
  const muted = new Set(value.muted_kinds ?? []);
  for (const kind of LEGACY_KIND_MAP[legacy]) {
    if (next) {
      muted.delete(kind);
    } else {
      muted.add(kind);
    }
  }
  return { ...value, muted_kinds: [...muted], [legacy]: next };
}

/** Kendi ayrıntılı ayar ekranı olan kanallar. */
export const NOTIFICATION_CHANNEL_LINKS: {
  id: string;
  label: string;
  description: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  href: string;
}[] = [
  {
    id: 'earthquake',
    label: 'Deprem bildirimleri',
    description: 'Büyüklük eşiği, bölge ve sessiz saatler',
    icon: 'pulse-outline',
    href: '/deprem/bildirimler',
  },
  {
    id: 'sports',
    label: 'Trabzonspor maç bildirimleri',
    description: 'Gol, kadro, başlama ve maç sonucu',
    icon: 'football-outline',
    href: '/trabzonspor/bildirimler',
  },
  {
    id: 'pharmacy',
    label: 'Nöbetçi eczane bildirimleri',
    description: 'İlçe ve mahalle bazlı günlük nöbet',
    icon: 'medkit-outline',
    href: '/eczaneler',
  },
  {
    id: 'live_news_detail',
    label: 'Anlık haber ayrıntıları',
    description: 'Takip edilen kişiler, ilçe ve doğrulama',
    icon: 'options-outline',
    href: '/settings/live-news',
  },
];
