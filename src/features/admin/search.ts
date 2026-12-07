import type Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

import { FEED_RAIL_CATALOG } from '@/features/feed/layout';

/**
 * Yönetim paneli arama indeksi.
 *
 * AdminShell'deki hızlı arama yalnızca sayfa adı/açıklamasında değil bu
 * ek anahtar kelimelerde ve sayfa içi bölüm/sekme kayıtlarında da arar —
 * böylece "nöbet" yazınca Eczane Yönetimi'nin "Nöbet yönetimi" sekmesi,
 * "akış" yazınca Akış Düzeni'nin rayları öneri olarak çıkar.
 *
 * `section.href` boşsa sayfa `?tab=<key>` parametresiyle açılır (sekme
 * parametresi okuyan sayfalar: pharmacy, earthquake, security, users,
 * reports→?queue=, settings→?group=, features→?q=). Parametre
 * desteklemeyen sayfalarda `param` alanıyla farklı anahtar kullanılır;
 * hiçbiri yoksa sayfa kendisi açılır ve ipucu satırı yol gösterir.
 */

export type AdminSearchSection = {
  key: string;
  label: string;
  hint?: string;
  keywords?: string[];
  /** Varsayılan 'tab'; sayfanın okuduğu query parametresi adı. */
  param?: 'tab' | 'queue' | 'group' | 'q';
  /** Verilirse doğrudan bu rota açılır. */
  href?: string;
};

export type AdminSearchExtra = {
  /** Sayfa için ek eş anlamlı/ilgili terimler. */
  keywords?: string[];
  sections?: AdminSearchSection[];
};

export const ADMIN_SEARCH_EXTRAS: Record<string, AdminSearchExtra> = {
  dashboard: { keywords: ['ana sayfa', 'özet', 'panel', 'istatistik', 'genel bakis'] },
  analytics: { keywords: ['istatistik', 'grafik', 'rapor', 'ölçüm', 'metrik'] },
  'view-analytics': { keywords: ['görüntülenme', 'izlenme', 'view', 'okunma'] },
  users: {
    keywords: ['üye', 'hesap', 'kullanici', 'ban', 'engel', 'profil', 'oturum'],
    sections: [
      { key: 'general', label: 'Kullanıcı listesi', keywords: ['liste', 'ara', 'üye ara'] },
      {
        key: 'sessions',
        label: 'Oturumlar',
        hint: 'Aktif cihaz ve oturumlar',
        keywords: ['oturum', 'cihaz', 'session', 'giriş'],
      },
    ],
  },
  founders: { keywords: ['kurucu', 'founder', 'rozet'] },
  posts: {
    keywords: ['gönderi', 'post', 'içerik moderasyonu', 'akış içeriği', 'gizle', 'kaldır'],
  },
  reels: { keywords: ['video', 'reel', 'medya moderasyonu'] },
  caps: { keywords: ['caps', 'çıkartma', 'sticker', 'siparis', 'sıralama'] },
  stories: { keywords: ['hikaye', 'story', 'hikâye moderasyonu'] },
  tags: { keywords: ['etiket', 'hashtag', 'konu'] },
  messaging: { keywords: ['mesaj', 'sohbet', 'chat', 'mesajlaşma'] },
  news: { keywords: ['haber', 'ai', 'yapay zeka', 'bot', 'ajans'] },
  'live-news': { keywords: ['anlık', 'gelişme', 'muhabir', 'canlı haber', 'son dakika'] },
  'news-api': { keywords: ['api', 'kaynak', 'rss', 'haber kaynağı', 'anahtar'] },
  marketplace: { keywords: ['market', 'ilan', 'satış', 'pazar', 'mağaza'] },
  finance: {
    keywords: ['gelir', 'ödeme', 'finans', 'para', 'cüzdan', 'wallet', 'abonelik geliri'],
  },
  ads: { keywords: ['reklam', 'sponsor', 'kampanya', 'ad'] },
  ride: {
    keywords: ['yolculuk', 'araç', 'sürüş', 'ride', 'transfer'],
    sections: [
      { key: 'verifications', label: 'Doğrulamalar', keywords: ['ehliyet', 'belge', 'onay'] },
    ],
  },
  'ride-verifications': { keywords: ['doğrulama', 'ehliyet', 'belge', 'onay'] },
  help: {
    keywords: ['dost zorda', 'yardım', 'acil', 'çağrı', 'destek talebi'],
  },
  map: { keywords: ['harita', 'etkileşim', 'konum', 'pin'] },
  explore: {
    keywords: ['keşfet', 'işletme', 'mekan', 'mekân', 'yer', 'harita'],
    sections: [
      {
        key: 'suggestions',
        label: 'Yer önerileri',
        param: 'tab',
        keywords: ['öneri', 'mekan önerisi', 'yer önerisi', 'mekan ekle', 'mekân ekle'],
      },
      {
        key: 'claims',
        label: 'İşletme sahiplenme',
        param: 'tab',
        keywords: ['sahiplenme', 'claim', 'işletme sahibi', 'sahip'],
      },
      {
        key: 'contrib',
        label: 'Katkılar · puanlar · rozetler',
        param: 'tab',
        keywords: ['katkı', 'puan', 'rozet', 'contrib', 'point', 'ödül'],
      },
      {
        key: 'media',
        label: 'Mekân medyası',
        param: 'tab',
        keywords: ['fotoğraf', 'medya', 'görsel'],
      },
    ],
  },
  'real-estate': { keywords: ['emlak', 'ev', 'konut', 'kira', 'satılık'] },
  'explore-health': { keywords: ['veri sağlığı', 'harita verisi', 'eksik veri'] },
  pharmacy: {
    keywords: ['eczane', 'nöbet', 'ilaç', 'sağlık', 'pharmacy', 'nobet'],
    sections: [
      {
        key: 'inventory',
        label: 'Eczane envanteri',
        hint: 'Kayıtlı eczanelerin listesi',
        keywords: ['liste', 'envanter', 'eczaneler'],
      },
      {
        key: 'duty',
        label: 'Nöbet yönetimi',
        hint: 'Günlük nöbet kayıtları ve eşleşmeler',
        keywords: ['nöbet', 'nobet', 'nöbetçi', 'nöbet listesi', 'duty'],
      },
      {
        key: 'sources',
        label: 'API ve kaynaklar',
        hint: 'Nöbet verisi çekilen kaynaklar',
        keywords: ['kaynak', 'api', 'veri kaynağı'],
      },
      {
        key: 'reviews',
        label: 'Yorumlar',
        hint: 'Eczane değerlendirmeleri',
        keywords: ['yorum', 'değerlendirme', 'puan'],
      },
      {
        key: 'notifications',
        label: 'Bildirimler',
        hint: 'Eczane bildirim tercihleri',
        keywords: ['bildirim', 'abonelik'],
      },
    ],
  },
  earthquake: {
    keywords: ['deprem', 'sarsıntı', 'afad', 'earthquake', 'zelzele'],
    sections: [
      {
        key: 'notifications',
        label: 'Bildirimler',
        hint: 'Deprem bildirim kural ve hedefleri',
        keywords: ['bildirim', 'uyarı'],
      },
      {
        key: 'sources',
        label: 'Kaynaklar',
        hint: 'Deprem veri kaynakları',
        keywords: ['kaynak', 'afad', 'kandilli'],
      },
      { key: 'events', label: 'Olay inceleme', keywords: ['olay', 'inceleme', 'deprem kaydı'] },
      { key: 'analytics', label: 'Analitik', keywords: ['grafik', 'istatistik'] },
      { key: 'audit', label: 'Denetim kaydı', keywords: ['log', 'kayıt', 'denetim'] },
    ],
  },
  reports: {
    keywords: ['şikayet', 'şikâyet', 'bildirim', 'moderasyon', 'rapor', 'ihbar'],
    sections: [
      { key: 'new', label: 'Yeni bildirimler', param: 'queue', keywords: ['yeni', 'bekleyen'] },
      {
        key: 'critical',
        label: 'Kritik kuyruk',
        param: 'queue',
        keywords: ['kritik', 'acil', 'öncelikli'],
      },
      {
        key: 'child',
        label: 'Çocuk güvenliği kuyruğu',
        param: 'queue',
        keywords: ['çocuk', 'çocuk güvenliği', 'cocuk'],
      },
      {
        key: 'resolved',
        label: 'Sonuçlanan bildirimler',
        param: 'queue',
        keywords: ['çözülen', 'kapanan', 'sonuç'],
      },
    ],
  },
  support: { keywords: ['destek', 'talep', 'ticket', 'başvuru', 'yardım masası'] },
  'live-support': { keywords: ['canlı destek', 'canlı yardım', 'sohbet'] },
  'support-templates': { keywords: ['şablon', 'hazır yanıt', 'yanıt'] },
  campaigns: {
    keywords: ['bildirim', 'push', 'kampanya', 'duyuru', 'topluluk mesajı'],
  },
  announcements: {
    keywords: [
      'duyuru',
      'announcement',
      'zengin içerik',
      'blok editör',
      'okunma takibi',
      'görüntülenme',
      'hedef kitle',
      'alıcı listesi',
      'sürüm geçmişi',
    ],
    sections: [
      {
        key: 'recipients',
        label: 'Alıcılar ve analitik',
        hint: 'Kullanıcı bazında görüntüleme, okuma ve tıklama takibi',
        keywords: ['alıcı', 'okuyan', 'görüntüleyen', 'tamamlayan', 'analitik', 'link tıklama'],
      },
      {
        key: 'history',
        label: 'Sürüm geçmişi',
        hint: 'Yayınlanmış duyurudaki değişikliklerin önceki hâli',
        keywords: ['versiyon', 'revizyon', 'değişiklik', 'snapshot'],
      },
    ],
  },
  content: { keywords: ['içerik', 'cms', 'sayfa içeriği', 'duyuru metni'] },
  blog: { keywords: ['blog', 'yazı', 'makale', 'seo içeriği'] },
  website: { keywords: ['site', 'web', 'seo', 'landing'] },
  legal: { keywords: ['hukuk', 'politika', 'kvkk', 'sözleşme', 'gizlilik', 'şartlar'] },
  'data-requests': { keywords: ['veri', 'talep', 'kvkk', 'gdpr', 'veri indirme'] },
  contact: { keywords: ['iletişim', 'mesaj', 'form'] },
  'deletion-requests': { keywords: ['silme', 'hesap silme', 'kapatma', 'veri silme'] },
  demo: { keywords: ['örnek veri', 'demo', 'test verisi', 'örnek'] },
  settings: {
    keywords: [
      'ayar',
      'konfigürasyon',
      'yapılandırma',
      'settings',
      'feed.layout',
      'drawer.menu',
      'konsey.name',
    ],
    sections: [
      { key: 'app', label: 'Uygulama ayarları', param: 'group', keywords: ['uygulama', 'genel'] },
      {
        key: 'feed',
        label: 'Akış ayarları (feed.*)',
        param: 'group',
        keywords: ['akış', 'feed', 'feed.layout'],
      },
      {
        key: 'konsey',
        label: 'Konsey ayarları',
        param: 'group',
        keywords: ['konsey', 'topluluk adı'],
      },
      {
        key: 'stories',
        label: 'Hikâye ayarları',
        param: 'group',
        keywords: ['hikaye', 'retention', 'saklama'],
      },
      {
        key: 'messaging',
        label: 'Mesajlaşma ayarları',
        param: 'group',
        keywords: ['mesaj', 'medya boyutu'],
      },
      {
        key: 'subscription',
        label: 'Abonelik ayarları',
        param: 'group',
        keywords: ['abonelik', 'destekçi', 'fiyat'],
      },
      {
        key: 'safety',
        label: 'Güvenlik ayarları',
        param: 'group',
        keywords: ['güvenlik', 'mfa'],
      },
    ],
  },
  subscription: {
    keywords: ['abonelik', 'destekçi', 'premium', 'fiyat', 'ücret', 'paket'],
  },
  'drawer-menu': {
    keywords: ['menü', 'hamburger', 'drawer', 'yan menü', 'menü sıralama'],
  },
  'feed-layout': {
    keywords: [
      'akış',
      'feed',
      'ray',
      'pencere',
      'düzen',
      'sıralama',
      'ray sıralama',
      'feed.layout',
      'akış düzeni',
    ],
    sections: FEED_RAIL_CATALOG.map((rail) => ({
      key: rail.id,
      label: `${rail.title} rayı`,
      hint: rail.description,
      keywords: [rail.id, rail.title.toLocaleLowerCase('tr-TR')],
      href: '/admin/feed-layout',
    })),
  },
  splash: { keywords: ['açılış', 'splash', 'animasyon', 'lottie'] },
  updates: { keywords: ['güncelleme', 'sürüm', 'version', 'zorunlu güncelleme'] },
  features: {
    keywords: [
      'bayrak',
      'flag',
      'özellik',
      'aç kapa',
      'feature',
      'feed.checkins',
      'feed.live',
      'feed.help',
      'module.checkin',
      'module.pharmacy',
      'social.post_create',
    ],
    sections: [
      {
        key: 'feed.',
        label: 'Akış bölümü bayrakları (feed.*)',
        param: 'q',
        hint: 'feed.checkins, feed.live, feed.help…',
        keywords: ['akış', 'feed', 'ray bayrağı'],
      },
      {
        key: 'module.',
        label: 'Modül bayrakları (module.*)',
        param: 'q',
        hint: 'module.checkin, module.pharmacy, module.live…',
        keywords: ['modül', 'module', 'ekran bayrağı'],
      },
      {
        key: 'tab.',
        label: 'Alt sekme bayrakları (tab.*)',
        param: 'q',
        keywords: ['sekme', 'tab bar'],
      },
      {
        key: 'share.',
        label: 'Paylaş menüsü bayrakları (share.*)',
        param: 'q',
        keywords: ['paylaş', 'plus', '+'],
      },
      {
        key: 'social.',
        label: 'Sosyal özellik bayrakları (social.*)',
        param: 'q',
        keywords: ['gönderi', 'yorum', 'post_create'],
      },
    ],
  },
  security: {
    keywords: ['güvenlik', 'mfa', 'oturum', 'session', 'saldırı', 'iplog'],
    sections: [
      { key: 'sessions', label: 'Oturumlar', keywords: ['oturum', 'cihaz'] },
      { key: 'signals', label: 'Güvenlik sinyalleri', keywords: ['sinyal', 'anomali'] },
      { key: 'events', label: 'Güvenlik olayları', keywords: ['olay', 'log'] },
    ],
  },
  'child-safety': { keywords: ['çocuk', 'çocuk güvenliği', 'aile', 'yaş'] },
  age: { keywords: ['yaş', 'doğrulama', 'yaş sınırı'] },
};

/** Arama sonucu satırı — sayfa ya da sayfa içi bölüm. */
export type AdminSearchResult = {
  key: string;
  title: string;
  /** Bölüm sonuçlarında "Sayfa adı", sayfada açıklama. */
  hint: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  href: string;
  /** true → sayfa içi bölüm (breadcrumb'li gösterilir). */
  isSection: boolean;
  /** Gösterimdeki üst grup etiketi (örn. "Operasyon"). */
  groupLabel: string;
};

function normalize(term: string): string {
  return term
    .toLocaleLowerCase('tr-TR')
    .replace(/[ı]/g, 'i')
    .replace(/[ğ]/g, 'g')
    .replace(/[ü]/g, 'u')
    .replace(/[ş]/g, 's')
    .replace(/[ö]/g, 'o')
    .replace(/[ç]/g, 'c');
}

function score(term: string, ...fields: (string | null | undefined)[]): number {
  let best = 0;
  for (const field of fields) {
    if (!field) continue;
    const value = normalize(field);
    if (value === term) best = Math.max(best, 12);
    else if (value.startsWith(term)) best = Math.max(best, 9);
    else if (value.split(/[\s.·/]+/).some((word) => word.startsWith(term))) {
      best = Math.max(best, 7);
    } else if (value.includes(term)) best = Math.max(best, 4);
  }
  return best;
}

export function searchAdminIndex(
  groups: {
    label: string;
    items: {
      key: string;
      label: string;
      description: string;
      href: string;
      icon: ComponentProps<typeof Ionicons>['name'];
    }[];
  }[],
  term: string,
  limit = 14,
): AdminSearchResult[] {
  const query = normalize(term.trim());
  const flat = groups.flatMap((group) =>
    group.items.map((item) => ({ ...item, groupLabel: group.label })),
  );
  if (!query) {
    return flat.slice(0, 8).map((item) => ({
      key: item.key,
      title: item.label,
      hint: item.description,
      icon: item.icon,
      href: item.href,
      isSection: false,
      groupLabel: item.groupLabel,
    }));
  }

  const results: { result: AdminSearchResult; score: number }[] = [];
  for (const item of flat) {
    const extra = ADMIN_SEARCH_EXTRAS[item.key];
    const pageScore = score(query, item.label, ...(extra?.keywords ?? []), item.description);
    if (pageScore > 0) {
      results.push({
        score: pageScore,
        result: {
          key: item.key,
          title: item.label,
          hint: item.description,
          icon: item.icon,
          href: item.href,
          isSection: false,
          groupLabel: item.groupLabel,
        },
      });
    }
    for (const section of extra?.sections ?? []) {
      const sectionScore =
        score(query, section.label, ...(section.keywords ?? [])) ||
        // Sayfa adıyla birlikte aranınca da bölüm bulunsun ("eczane nöbet").
        (pageScore > 0 && score(query, section.label, ...(section.keywords ?? [])) > 0 ? 5 : 0);
      if (sectionScore <= 0) continue;
      const base = item.href.split('?')[0];
      const href =
        section.href ?? `${base}?${section.param ?? 'tab'}=${encodeURIComponent(section.key)}`;
      results.push({
        score: sectionScore,
        result: {
          key: `${item.key}::${section.key}`,
          title: `${item.label} · ${section.label}`,
          hint: section.hint ?? `${item.groupLabel} bölümü`,
          icon: item.icon,
          href,
          isSection: true,
          groupLabel: item.groupLabel,
        },
      });
    }
  }

  return results
    .sort((a, b) => b.score - a.score || (a.result.isSection ? 1 : -1))
    .slice(0, limit)
    .map((entry) => entry.result);
}
