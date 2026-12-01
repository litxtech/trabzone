import type { ComponentProps } from 'react';
import type Ionicons from '@expo/vector-icons/Ionicons';

export type WeatherIconName = ComponentProps<typeof Ionicons>['name'];

export type DistrictWeather = {
  name: string;
  temp: number;
  code: number;
  tMin?: number;
  tMax?: number;
  wind?: number;
};

type OpenMeteoLocation = {
  current?: {
    temperature_2m?: number;
    weather_code?: number;
    wind_speed_10m?: number;
  };
  daily?: {
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
  };
};

/**
 * 18 resmi ilcenin merkez koordinatlari. Open-Meteo geocoding ve
 * OSM/Nominatim sonuclariyla capraz dogrulandi; hava tahmini icin
 * ilce ici hassasiyet gerektirmez.
 */
const DISTRICTS: { name: string; lat: number; lng: number }[] = [
  // Ilk kayit merkez ilce (Ortahisar); kart basligi "Trabzon" olarak gosterilir.
  { name: 'Ortahisar', lat: 41.0055, lng: 39.7301 },
  { name: 'Akçaabat', lat: 41.0216, lng: 39.5707 },
  { name: 'Araklı', lat: 40.9358, lng: 40.058 },
  { name: 'Arsin', lat: 40.9537, lng: 39.9326 },
  { name: 'Beşikdüzü', lat: 41.0527, lng: 39.228 },
  { name: 'Çarşıbaşı', lat: 41.0826, lng: 39.3785 },
  { name: 'Çaykara', lat: 40.7479, lng: 40.242 },
  { name: 'Dernekpazarı', lat: 40.7996, lng: 40.2479 },
  { name: 'Düzköy', lat: 40.8738, lng: 39.4261 },
  { name: 'Hayrat', lat: 40.8892, lng: 40.368 },
  { name: 'Köprübaşı', lat: 40.8072, lng: 40.1242 },
  { name: 'Maçka', lat: 40.812, lng: 39.6127 },
  { name: 'Of', lat: 40.9476, lng: 40.2694 },
  { name: 'Sürmene', lat: 40.9128, lng: 40.1135 },
  { name: 'Şalpazarı', lat: 40.9418, lng: 39.1938 },
  { name: 'Tonya', lat: 40.8863, lng: 39.2908 },
  { name: 'Vakfıkebir', lat: 41.0472, lng: 39.2762 },
  { name: 'Yomra', lat: 40.9592, lng: 39.8471 },
];

const CACHE_TTL_MS = 10 * 60_000;
let cache: { fetchedAt: number; items: DistrictWeather[] } | null = null;
let inflight: Promise<DistrictWeather[]> | null = null;

/** WMO weather interpretation code → Türkçe etiket + Ionicons simgesi. */
export function weatherInfo(code: number): { label: string; icon: WeatherIconName } {
  if (code === 0) return { label: 'Açık', icon: 'sunny-outline' };
  if (code <= 2) return { label: 'Az bulutlu', icon: 'partly-sunny-outline' };
  if (code === 3) return { label: 'Parçalı bulutlu', icon: 'cloudy-outline' };
  if (code === 45 || code === 48) return { label: 'Sisli', icon: 'cloud-outline' };
  if (code >= 51 && code <= 57) return { label: 'Çisenti', icon: 'rainy-outline' };
  if (code >= 61 && code <= 67) return { label: 'Yağmurlu', icon: 'rainy-outline' };
  if (code >= 71 && code <= 77) return { label: 'Karlı', icon: 'snow-outline' };
  if (code >= 80 && code <= 82) return { label: 'Sağanak', icon: 'rainy-outline' };
  if (code >= 85 && code <= 86) return { label: 'Kar sağanağı', icon: 'snow-outline' };
  if (code >= 95) return { label: 'Gök gürültülü', icon: 'thunderstorm-outline' };
  return { label: 'Değişken', icon: 'partly-sunny-outline' };
}

/**
 * Tum ilcelerin guncel havasini tek Open-Meteo istegiyle ceker
 * (virgullu koordinat listesi → dizi yanit). Sonuc 10 dk onbelleklenir;
 * ust uste acilista tekrar istek atilmaz.
 */
export async function fetchDistrictWeather(): Promise<DistrictWeather[]> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.items;
  }
  if (inflight) return inflight;

  inflight = (async () => {
    const lats = DISTRICTS.map((d) => d.lat).join(',');
    const lngs = DISTRICTS.map((d) => d.lng).join(',');
    const url =
      'https://api.open-meteo.com/v1/forecast' +
      `?latitude=${lats}&longitude=${lngs}` +
      '&current=temperature_2m,weather_code,wind_speed_10m' +
      '&daily=temperature_2m_max,temperature_2m_min' +
      '&timezone=Europe%2FIstanbul&forecast_days=1';

    const response = await fetch(url);
    if (!response.ok) throw new Error(`weather ${response.status}`);
    const data: OpenMeteoLocation | OpenMeteoLocation[] = await response.json();
    const locations = Array.isArray(data) ? data : [data];

    const items = DISTRICTS.map((district, index) => {
      const loc = locations[index];
      return {
        name: district.name,
        temp: Math.round(loc?.current?.temperature_2m ?? 0),
        code: loc?.current?.weather_code ?? 3,
        tMin: loc?.daily?.temperature_2m_min?.[0],
        tMax: loc?.daily?.temperature_2m_max?.[0],
        wind: loc?.current?.wind_speed_10m,
      };
    });
    cache = { fetchedAt: Date.now(), items };
    return items;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}
