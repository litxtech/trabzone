import type { RealEstateListing } from '@/features/explore/types';

/**
 * TEST — Örnek emlak ilanları.
 *
 * Keşfet ızgarasının tasarımını görmek için listeye karıştırılan sahte
 * ilanlar. Kapak görselleri uzaktan yüklenir (storage'da değil); tile
 * `cover_path` http ile başlıyorsa doğrudan AppImage kullanır.
 *
 * Test bitince kaldırmak için:
 *   1. Bu dosyayı sil.
 *   2. `src/app/(app)/marketplace/real-estate/index.tsx` içindeki
 *      SHOW_SAMPLE_LISTINGS import'unu ve birleştirmesini kaldır.
 *
 * Kartlara dokunulduğunda açılan ilan detayı sunucuda olmadığı için
 * "bulunamadı" durumuna düşer — beklenen davranış.
 */
export const SHOW_SAMPLE_LISTINGS = true;

const agoHours = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const img = (seed: string, w = 800, h = 1000) =>
  `https://picsum.photos/seed/trabzone-${seed}/${w}/${h}`;

function listing(partial: Partial<RealEstateListing> &
  Pick<RealEstateListing, 'id' | 'title' | 'price_cents' | 'listing_kind' | 'category_slug' | 'category_name'>): RealEstateListing {
  return {
    currency: 'TRY',
    price_period: null,
    owner_type: 'owner',
    status: 'published',
    verification_status: 'verified',
    lat: 41.0027,
    lng: 39.7168,
    gross_m2: null,
    net_m2: null,
    room_count: null,
    building_age: null,
    floor_no: null,
    district: 'Ortahisar',
    neighborhood: null,
    district_id: null,
    neighborhood_id: null,
    cover_path: null,
    photos: [],
    photo_count: 1,
    owner: null,
    is_favorite: false,
    is_mine: false,
    published_at: agoHours(6),
    created_at: agoHours(6),
    ...partial,
  };
}

export function sampleRealEstateListings(): RealEstateListing[] {
  return [
    listing({
      id: 'sample-re-1',
      title: 'Deniz manzaralı 3+1 daire',
      price_cents: 3_950_000_00,
      listing_kind: 'sale',
      category_slug: 'sale-apartment',
      category_name: 'Satılık Daire',
      gross_m2: 145,
      net_m2: 128,
      room_count: 3,
      building_age: 4,
      floor_no: 7,
      neighborhood: 'Yomra',
      district: 'Yomra',
      cover_path: img('deniz-manzara'),
      photo_count: 8,
    }),
    listing({
      id: 'sample-re-2',
      title: 'Meydan yakını eşyalı 2+1',
      price_cents: 22_500_00,
      price_period: 'month',
      listing_kind: 'rent',
      category_slug: 'rent-apartment',
      category_name: 'Kiralık Daire',
      gross_m2: 95,
      net_m2: 82,
      room_count: 2,
      building_age: 12,
      floor_no: 3,
      neighborhood: 'Gazipaşa',
      cover_path: img('meydan-esyali'),
      photo_count: 6,
    }),
    listing({
      id: 'sample-re-3',
      title: 'Bahçeli müstakil ev',
      price_cents: 7_800_000_00,
      listing_kind: 'sale',
      category_slug: 'sale-house',
      category_name: 'Satılık Müstakil',
      gross_m2: 220,
      net_m2: 190,
      room_count: 4,
      building_age: 8,
      district: 'Akçaabat',
      neighborhood: 'Söğütlü',
      cover_path: img('bahceli-ev'),
      photo_count: 12,
    }),
    listing({
      id: 'sample-re-4',
      title: 'KTÜ yakını öğrenciye 1+1',
      price_cents: 14_000_00,
      price_period: 'month',
      listing_kind: 'rent',
      category_slug: 'rent-apartment',
      category_name: 'Kiralık Daire',
      gross_m2: 60,
      net_m2: 52,
      room_count: 1,
      building_age: 6,
      floor_no: 2,
      neighborhood: 'Kanuni Kampüsü',
      cover_path: img('ktu-1p1'),
      photo_count: 5,
    }),
    listing({
      id: 'sample-re-5',
      title: 'Devren caf + mutfak ekipmanı',
      price_cents: 650_000_00,
      listing_kind: 'transfer',
      category_slug: 'transfer-business',
      category_name: 'Devren İşyeri',
      gross_m2: 85,
      district: 'Ortahisar',
      neighborhood: 'Uzun Sokak',
      cover_path: img('devren-cafe'),
      photo_count: 4,
    }),
    listing({
      id: 'sample-re-6',
      title: 'İmarlı köşe arsa 540 m²',
      price_cents: 2_400_000_00,
      listing_kind: 'sale',
      category_slug: 'sale-land',
      category_name: 'Satılık Arsa',
      gross_m2: 540,
      district: 'Vakfıkebir',
      cover_path: img('imarli-arsa'),
      photo_count: 3,
    }),
    listing({
      id: 'sample-re-7',
      title: 'Villa — havuzlu, denize yürüme',
      price_cents: 18_500_000_00,
      listing_kind: 'sale',
      category_slug: 'sale-villa',
      category_name: 'Satılık Villa',
      gross_m2: 310,
      net_m2: 270,
      room_count: 5,
      building_age: 2,
      district: 'Yomra',
      neighborhood: 'Kaşüstü',
      cover_path: img('havuzlu-villa'),
      photo_count: 15,
    }),
    listing({
      id: 'sample-re-8',
      title: 'Ofis katı — merkezi konum',
      price_cents: 45_000_00,
      price_period: 'month',
      listing_kind: 'rent',
      category_slug: 'rent-office',
      category_name: 'Kiralık Ofis',
      gross_m2: 140,
      net_m2: 120,
      room_count: 4,
      floor_no: 5,
      neighborhood: 'Çarşı',
      cover_path: img('ofis-kati'),
      photo_count: 7,
    }),
    listing({
      id: 'sample-re-9',
      title: 'Rezidans 2+1, kapalı otopark',
      price_cents: 5_200_000_00,
      listing_kind: 'sale',
      category_slug: 'sale-apartment',
      category_name: 'Satılık Daire',
      gross_m2: 105,
      net_m2: 92,
      room_count: 2,
      building_age: 1,
      floor_no: 12,
      district: 'Ortahisar',
      neighborhood: 'Boztepe',
      cover_path: img('rezidans-2p1'),
      photo_count: 9,
    }),
    listing({
      id: 'sample-re-10',
      title: 'Dükkan — ana cadde cepheli',
      price_cents: 9_750_000_00,
      listing_kind: 'sale',
      category_slug: 'sale-shop',
      category_name: 'Satılık Dükkan',
      gross_m2: 68,
      district: 'Ortahisar',
      neighborhood: 'Kahramanmaraş Cd.',
      cover_path: img('dukkan-cadde'),
      photo_count: 4,
    }),
  ];
}
