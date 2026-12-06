import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  AppText,
  Badge,
  Button,
  Screen,
  ScreenHeader,
  TextField,
} from '@/components/ui';
import { SelectSheet } from '@/components/ui/SelectSheet';
import {
  useCreateRealEstateDraft,
  useExploreBootstrap,
  useGeoCities,
  useGeoCityDistricts,
  useRealEstateDetail,
  useSubmitRealEstateVerification,
  useUpdateRealEstate,
} from '@/features/explore/hooks/use-explore';
import { LocationPickerModal } from '@/features/explore/components/LocationPickerModal';
import {
  addRealEstateMedia,
  exploreKeys,
  fetchGeoCityDistricts,
  geoEnsureNeighborhood,
  setRealEstateCover,
} from '@/features/explore/services/explore-service';
import type { District, RealEstateCategory } from '@/features/explore/types';
import { TURKIYE_BOUNDS, isInsideTurkiye } from '@/features/explore/utils/geo';
import {
  matchDistrict,
  matchGeoCity,
  matchNeighborhood,
} from '@/features/explore/utils/geo-match';
import { reverseGeocodeDetailed, searchPlaces } from '@/features/map/services/map-service';
import { pickMedia } from '@/features/media/media-picker';
import { makeImageThumb, publicMediaUrl, uploadMedia } from '@/features/media/media-service';
import { generateVideoPoster } from '@/features/media/video-service';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { formatPrice } from '@/features/explore/utils/format';
import { listingStatusLabel, parseInteger, parsePriceToCents } from '@/features/real-estate/labels';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

type OwnerType = 'owner' | 'agent' | 'business';
type Kind = 'rent' | 'sale' | 'transfer';

type MediaDraft = {
  key: string;
  uri: string;
  mediaType: 'image' | 'video';
  existing?: { id: string; kind: 'image' | 'video'; storage_path: string; cover: boolean };
  /** Kopya ilandan gelen medya: yeniden yükleme yerine aynı depo yolu kullanılır. */
  copy?: { kind: 'image' | 'video'; storage_path: string; thumb_path: string | null };
};

const HEATING_OPTIONS = [
  { key: 'natural_gas', label: 'Doğalgaz' },
  { key: 'combi', label: 'Kombi' },
  { key: 'central', label: 'Merkezi' },
  { key: 'stove', label: 'Soba' },
  { key: 'air_conditioner', label: 'Klima' },
  { key: 'floor_heating', label: 'Yerden ısıtma' },
];

const OWNER_TYPES: { key: OwnerType; label: string; hint: string }[] = [
  { key: 'owner', label: 'Sahibinden', hint: 'Mal sahibi bireysel ilan' },
  { key: 'agent', label: 'Danışman', hint: 'Yetkili emlak danışmanı' },
  { key: 'business', label: 'İşletme', hint: 'Emlak işletmesi / ofis' },
];

const MAX_MEDIA = 12;

/**
 * Ekran kapandıktan sonra da süren medya yükleme görevleri.
 * İlan taslak + yayın RPC'leri milisaniyeler içinde biter; fotoğraf/video
 * upload'ları bu haritada arka planda akar ve liste/detay sorguları her
 * parça indikçe tazelenir.
 */
const pendingReUploads = new Map<string, Promise<void>>();

async function uploadReMediaDetached(args: {
  client: QueryClient;
  listingId: string;
  userId: string;
  items: MediaDraft[];
  coverIndex: number;
}): Promise<void> {
  const { client, listingId, userId, items, coverIndex } = args;
  let cursor = 0;
  let failures = 0;
  let firstError: string | null = null;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (!item || item.existing) {
        continue;
      }
      if (item.copy) {
        // Kopya ilan: dosya zaten depoda — yalnızca aynı yolu işaret eden
        // yeni bir medya satırı açılır, yeniden yükleme yapılmaz.
        try {
          const added = await addRealEstateMedia({
            listingId,
            kind: item.copy.kind,
            storagePath: item.copy.storage_path,
            thumbPath: item.copy.thumb_path,
            cover: index === coverIndex,
            sortOrder: index,
          });
          if (!added.ok) {
            throw new Error(added.error.message || 'Medya kaydedilemedi.');
          }
          void client.invalidateQueries({ queryKey: exploreKeys.listing(listingId) });
        } catch (cause) {
          failures += 1;
          firstError ??= cause instanceof Error ? cause.message : String(cause);
        }
        continue;
      }
      try {
        const uploaded = await uploadMedia({
          bucket: 'real-estate-media',
          folder: userId,
          uri: item.uri,
          mime: item.mediaType === 'video' ? 'video/mp4' : 'image/jpeg',
          compressImages: item.mediaType === 'image',
        });
        if (!uploaded.ok) {
          throw new Error(uploaded.error.message || 'Medya yüklenemedi.');
        }
        let thumbPath: string | null = null;
        if (item.mediaType === 'image') {
          const thumbUri = await makeImageThumb(item.uri);
          if (thumbUri) {
            const thumbUpload = await uploadMedia({
              bucket: 'real-estate-media',
              folder: userId,
              uri: thumbUri,
              compressImages: true,
            });
            if (thumbUpload.ok) {
              thumbPath = thumbUpload.data.path;
            }
          }
        } else {
          const poster = await generateVideoPoster(item.uri);
          if (poster) {
            const thumbUpload = await uploadMedia({
              bucket: 'real-estate-media',
              folder: userId,
              uri: poster.uri,
              mime: 'image/jpeg',
              compressImages: false,
            });
            if (thumbUpload.ok) {
              thumbPath = thumbUpload.data.path;
            }
          }
        }
        const added = await addRealEstateMedia({
          listingId,
          kind: uploaded.data.mediaType as 'image' | 'video',
          storagePath: uploaded.data.path,
          thumbPath,
          cover: index === coverIndex,
          sortOrder: index,
        });
        if (!added.ok) {
          throw new Error(added.error.message || 'Medya kaydedilemedi.');
        }
        // Her parça indiğinde detay/ızgara taze kalsın — fotoğraflar
        // yüklendikçe yayınlanmış ilanda tek tek belirir.
        void client.invalidateQueries({ queryKey: exploreKeys.listing(listingId) });
        void client.invalidateQueries({ queryKey: ['explore', 're-explore'] });
      } catch (cause) {
        failures += 1;
        firstError ??= cause instanceof Error ? cause.message : String(cause);
        console.warn('[emlak] medya yüklenemedi:', firstError);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(4, Math.max(items.length, 1)) }, () => worker()),
  );

  if (coverIndex >= 0) {
    const cover = items[coverIndex];
    if (cover?.existing && !cover.existing.cover) {
      await setRealEstateCover(cover.existing.id);
    }
  }
  void client.invalidateQueries({ queryKey: exploreKeys.listing(listingId) });
  void client.invalidateQueries({ queryKey: exploreKeys.myListings });
  void client.invalidateQueries({ queryKey: ['explore', 're-explore'] });
  if (failures > 0) {
    // Ayrık görev sessizce düşmesin: hangi sebeple parçaların eklenemediği
    // kullanıcıya bildirilir, ilan düzenlenerek medya tekrar eklenebilir.
    Alert.alert(
      'Bazı fotoğraflar eklenemedi',
      `${failures} medya yüklenemedi${firstError ? `: ${firstError}` : ''}. İlanı düzenleyip yeniden ekleyebilirsin.`,
    );
    throw new Error(`${failures} medya yüklenemedi.`);
  }
}

function detachReMediaUpload(args: {
  client: QueryClient;
  listingId: string;
  userId: string;
  items: MediaDraft[];
  coverIndex: number;
}): void {
  if (pendingReUploads.has(args.listingId)) {
    return;
  }
  const task = uploadReMediaDetached(args).finally(() => {
    pendingReUploads.delete(args.listingId);
  });
  pendingReUploads.set(args.listingId, task);
  task.catch(() => undefined);
}

export default function RealEstateCreateScreen() {
  return (
    <FeatureGate feature="marketplace.listing_create" title="Yeni ilan">
      <RealEstateCreateScreenInner />
    </FeatureGate>
  );
}

function RealEstateCreateScreenInner() {
  const params = useLocalSearchParams<{ id?: string; copy?: string }>();
  const editingId = typeof params.id === 'string' && params.id ? params.id : null;
  const copyId = typeof params.copy === 'string' && params.copy ? params.copy : null;
  // Kopya modu: kaynak ilan formu doldurur ama kayıt yeni ilan oluşturur.
  const sourceId = editingId ?? copyId;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme } = useTheme();

  const bootstrap = useExploreBootstrap();
  const existing = useRealEstateDetail(sourceId);
  const profile = useMyProfile();
  const createDraft = useCreateRealEstateDraft();
  const updateListing = useUpdateRealEstate(editingId ?? '');
  const submitVerification = useSubmitRealEstateVerification(editingId ?? '');

  const [kind, setKind] = useState<Kind>('rent');
  const [category, setCategory] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState<'TRY' | 'USD' | 'EUR' | 'GBP'>('TRY');
  const [ownerType, setOwnerType] = useState<OwnerType>('owner');
  const [cityId, setCityId] = useState<string | null>(null);
  const [districtId, setDistrictId] = useState<number | null>(null);
  const [neighborhoodId, setNeighborhoodId] = useState<number | null>(null);
  const [addressText, setAddressText] = useState('');
  const [addressPrivate, setAddressPrivate] = useState('');
  const [hideExact, setHideExact] = useState(true);
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [grossM2, setGrossM2] = useState('');
  const [netM2, setNetM2] = useState('');
  const [rooms, setRooms] = useState('');
  const [livingRooms, setLivingRooms] = useState('');
  const [buildingAge, setBuildingAge] = useState('');
  const [floorNo, setFloorNo] = useState('');
  const [totalFloors, setTotalFloors] = useState('');
  const [heating, setHeating] = useState<string | null>(null);
  const [furnished, setFurnished] = useState<boolean | null>(null);
  const [balcony, setBalcony] = useState<boolean | null>(null);
  const [parking, setParking] = useState<boolean | null>(null);
  const [elevator, setElevator] = useState<boolean | null>(null);
  const [deposit, setDeposit] = useState('');
  const [dues, setDues] = useState('');
  const [attributes, setAttributes] = useState<Record<string, string>>({});
  const [media, setMedia] = useState<MediaDraft[]>([]);
  const [coverIndex, setCoverIndex] = useState(0);
  const [locationOpen, setLocationOpen] = useState(false);
  const [cityOpen, setCityOpen] = useState(false);
  const [districtOpen, setDistrictOpen] = useState(false);
  const [neighborhoodOpen, setNeighborhoodOpen] = useState(false);
  const [heatingOpen, setHeatingOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [prefilled, setPrefilled] = useState(false);

  const cities = useGeoCities();
  const bootstrapCityId =
    bootstrap.data?.city?.id != null ? String(bootstrap.data.city.id) : null;

  // Yeni ilanda varsayılan şehir Trabzon; düzenlemede ilanın şehri yüklenir.
  const defaultCityId = cities.data?.find((entry) => entry.slug === 'trabzon')?.id ?? bootstrapCityId;
  const effectiveCityId = cityId ?? defaultCityId ?? null;
  const city = cities.data?.find((entry) => entry.id === effectiveCityId) ?? null;

  const otherCityDistricts = useGeoCityDistricts(
    effectiveCityId && effectiveCityId !== bootstrapCityId ? effectiveCityId : null,
  );
  const districts =
    effectiveCityId && effectiveCityId !== bootstrapCityId
      ? (otherCityDistricts.data ?? [])
      : (bootstrap.data?.districts ?? []);
  const allCategories = useMemo(
    () => bootstrap.data?.real_estate_categories ?? [],
    [bootstrap.data],
  );
  const categoryOptions = useMemo(
    () => flattenCategories(allCategories).filter((item) => item.listing_kind === kind),
    [allCategories, kind],
  );
  const selectedCategory = useMemo(
    () => flattenCategories(allCategories).find((item) => item.slug === category) ?? null,
    [allCategories, category],
  );
  const district = districts.find((item) => item.id === districtId) ?? null;
  const busy = Boolean(stage) || submitting;

  /**
   * Otomatik adres doldurma sırasında ileri geocode'un tetiklenmesini engeller.
   * Kullanıcı metni düzenlediği anda bayrak temizlenir.
   */
  const suppressForwardRef = useRef<string | null>(null);

  /** Metin → nokta: adı parçalarını geocode'layıp ilan noktasını işaretler. */
  const geocodeToPoint = async (parts: (string | null | undefined)[]) => {
    const query = [...parts.filter((part): part is string => Boolean(part?.trim())), 'Türkiye'].join(
      ', ',
    );
    const proximity =
      district?.lat != null && district.lng != null
        ? { lat: district.lat, lng: district.lng }
        : city?.lat != null && city.lng != null
          ? { lat: city.lat, lng: city.lng }
          : null;
    const result = await searchPlaces(query, { proximity, limit: 1 });
    const hit = result.ok ? result.data[0] : null;
    if (!hit) {
      return;
    }
    if (
      proximity &&
      (Math.abs(hit.lat - proximity.lat) > 0.6 || Math.abs(hit.lng - proximity.lng) > 0.8)
    ) {
      return;
    }
    setPoint({ lat: hit.lat, lng: hit.lng });
  };

  /** Nokta → metin: harita seçimini il/ilçe/mahalle ve açık adrese çevirir. */
  const applyPointToAddress = async (next: { lat: number; lng: number }) => {
    const result = await reverseGeocodeDetailed(next);
    if (!result.ok) {
      return;
    }
    const geo = result.data;

    const cityMatch = matchGeoCity(cities.data, geo.city);
    const targetCityId = cityMatch?.id ?? effectiveCityId;
    const cityChanged = targetCityId !== effectiveCityId;
    if (cityMatch && cityChanged) {
      setCityId(cityMatch.id);
    }

    let districtList: District[];
    if (targetCityId && targetCityId !== bootstrapCityId) {
      const res = await fetchGeoCityDistricts(targetCityId);
      districtList = res.ok ? res.data : [];
    } else {
      districtList = bootstrap.data?.districts ?? [];
    }
    const districtMatch = matchDistrict(districtList, geo.district ?? geo.neighborhood);
    const districtChanged = districtMatch ? districtMatch.id !== districtId : cityChanged;
    if (districtMatch) {
      if (districtChanged) {
        setDistrictId(districtMatch.id);
      }
      let nb = matchNeighborhood(districtMatch.neighborhoods, geo.neighborhood);
      // Mahalle DB'de yoksa (Trabzon dışı iller) tembel-seed edip seçili hale getir.
      if (!nb && geo.neighborhood) {
        const ensured = await geoEnsureNeighborhood({
          districtId: districtMatch.id,
          name: geo.neighborhood,
          lat: next.lat,
          lng: next.lng,
        });
        if (ensured.ok) {
          nb = ensured.data;
          if (targetCityId && targetCityId !== bootstrapCityId) {
            void queryClient.invalidateQueries({
              queryKey: exploreKeys.geoDistricts(targetCityId),
            });
          } else {
            void queryClient.invalidateQueries({ queryKey: exploreKeys.bootstrap });
          }
        }
      }
      if (nb) {
        setNeighborhoodId(nb.id);
      } else if (districtChanged) {
        setNeighborhoodId(null);
      }
    } else if (cityChanged) {
      // Şehir değişti ama ilçe eşleşmedi — eski ilçe/mahalle artık geçersiz.
      setDistrictId(null);
      setNeighborhoodId(null);
    }

    if (geo.street) {
      suppressForwardRef.current = geo.street;
      setAddressText(geo.street);
    }
  };

  // Açık adres yazılırken harita iğnesi otomatik güncellenir (debounce).
  useEffect(() => {
    const text = addressText.trim();
    if (text.length < 5) {
      return;
    }
    if (text === suppressForwardRef.current) {
      return;
    }
    suppressForwardRef.current = null;
    const timer = setTimeout(() => {
      const proximity =
        district?.lat != null && district.lng != null
          ? { lat: district.lat, lng: district.lng }
          : city?.lat != null && city.lng != null
            ? { lat: city.lat, lng: city.lng }
            : null;
      void (async () => {
        const query = [text, district?.name, city?.name, 'Türkiye']
          .filter((part): part is string => Boolean(part))
          .join(', ');
        const result = await searchPlaces(query, { proximity, limit: 1 });
        const hit = result.ok ? result.data[0] : null;
        if (!hit) {
          return;
        }
        // Sonuç seçili il/ilçeden çok uzaktaysa yanlış eşleşmedir; işaretleme.
        const anchor =
          district?.lat != null && district.lng != null
            ? { lat: district.lat, lng: district.lng }
            : city?.lat != null && city.lng != null
              ? { lat: city.lat, lng: city.lng }
              : null;
        if (
          anchor &&
          anchor.lat != null &&
          anchor.lng != null &&
          (Math.abs(hit.lat - anchor.lat) > 0.6 || Math.abs(hit.lng - anchor.lng) > 0.8)
        ) {
          return;
        }
        suppressForwardRef.current = text;
        setPoint((current) =>
          current &&
          Math.abs(current.lat - hit.lat) < 0.0001 &&
          Math.abs(current.lng - hit.lng) < 0.0001
            ? current
            : { lat: hit.lat, lng: hit.lng },
        );
      })();
    }, 700);
    return () => clearTimeout(timer);
  }, [addressText, district?.name, district?.lat, district?.lng, city?.name, city?.lat, city?.lng]);

  useEffect(() => {
    if (!existing.data || prefilled) return;
    const data = existing.data;
    // Düzenleme taslağı sunucudan bir kez doldurulur.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPrefilled(true);
    setKind(data.listing_kind);
    setCategory(data.category?.slug ?? null);
    setTitle(data.title);
    setDescription(data.description ?? '');
    setPrice(String(Math.round(data.price_cents / 100)));
    setCurrency((data.currency as typeof currency) ?? 'TRY');
    setOwnerType(data.owner_type);
    setCityId(data.city_id != null ? String(data.city_id) : null);
    setDistrictId(data.district_id);
    setNeighborhoodId(data.neighborhood_id);
    setAddressText(data.address_text ?? '');
    setAddressPrivate(data.address_private ?? '');
    setHideExact(data.hide_exact_location);
    setPoint({ lat: data.lat, lng: data.lng });
    setGrossM2(data.gross_m2 ? String(data.gross_m2) : '');
    setNetM2(data.net_m2 ? String(data.net_m2) : '');
    setRooms(data.room_count != null ? String(data.room_count) : '');
    setLivingRooms(data.living_room_count != null ? String(data.living_room_count) : '');
    setBuildingAge(data.building_age != null ? String(data.building_age) : '');
    setFloorNo(data.floor_no != null ? String(data.floor_no) : '');
    setTotalFloors(data.total_floors != null ? String(data.total_floors) : '');
    setHeating(data.heating);
    setFurnished(data.furnished);
    setBalcony(data.balcony);
    setParking(data.parking);
    setElevator(data.elevator);
    setDeposit(data.deposit_cents ? String(Math.round(data.deposit_cents / 100)) : '');
    setDues(data.dues_cents ? String(Math.round(data.dues_cents / 100)) : '');
    const attr: Record<string, string> = {};
    for (const [key, value] of Object.entries(data.attributes ?? {})) {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        attr[key] = String(value);
      }
    }
    setAttributes(attr);
    setMedia(
      data.media.map((item) => ({
        key: item.id,
        uri: publicMediaUrl('real-estate-media', item.storage_path) ?? '',
        mediaType: item.kind,
        // Kopya modunda medya yeniden yüklenmez; aynı depo yoluyla yeni
        // ilana satır açılır. Düzenlemede satır zaten bu ilana aittir.
        ...(copyId
          ? {
              copy: {
                kind: item.kind,
                storage_path: item.storage_path,
                thumb_path: item.thumb_path,
              },
            }
          : {
              existing: {
                id: item.id,
                kind: item.kind,
                storage_path: item.storage_path,
                cover: item.cover,
              },
            }),
      })),
    );
    setCoverIndex(
      Math.max(
        0,
        data.media.findIndex((item) => item.cover),
      ),
    );
  }, [existing.data, prefilled, copyId]);

  const switchKind = (next: Kind) => {
    setKind(next);
    setCategory(null);
    setAttributes({});
  };

  const pickAssets = async (source: 'library' | 'camera', assetKind: 'image' | 'video' | 'all') => {
    try {
      const picked = await pickMedia({
        source,
        kind: assetKind,
        multiple: source === 'library',
        limit: Math.max(1, MAX_MEDIA - media.length),
        maxVideoDuration: 120,
      });
      if (!picked || picked.length === 0) return;
      setMedia((current) => [
        ...current,
        ...picked.slice(0, MAX_MEDIA - current.length).map((asset, index) => ({
          key: `local-${Date.now()}-${index}`,
          uri: asset.uri,
          mediaType: asset.mediaType,
        })),
      ]);
    } catch (pickError) {
      Alert.alert(
        'Medya seçilemedi',
        pickError instanceof Error ? pickError.message : 'Tekrar dene.',
      );
    }
  };

  const validate = (forSubmit: boolean) => {
    if (!selectedCategory) return 'Gayrimenkul kategorisi seç.';
    if (title.trim().length < 5) return 'Başlık en az 5 karakter olmalı.';
    const cents = parsePriceToCents(price);
    if (cents == null || cents <= 0) return 'Geçerli bir fiyat gir.';
    if (!effectiveCityId) return 'İl seç.';
    if (districtId == null) return 'İlçe seç.';
    if (!point || !isInsideTurkiye(point)) return 'Türkiye sınırları içinde bir konum seç.';
    if (media.length === 0 && forSubmit)
      return 'İlanı yayınlamak için en az bir fotoğraf ekle.';
    const gross = parseInteger(grossM2);
    const net = parseInteger(netM2);
    if (gross != null && net != null && net > gross)
      return 'Net metrekare brüt metrekareden büyük olamaz.';
    return null;
  };

  const buildPayload = () => {
    const cents = parsePriceToCents(price) ?? 0;
    const attr: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(attributes)) {
      if (value.trim()) attr[key] = value.trim();
    }
    return {
      category_slug: selectedCategory?.slug,
      title: title.trim(),
      description: description.trim() || null,
      price_cents: cents,
      currency,
      price_period: kind === 'rent' ? 'month' : 'total',
      owner_type: ownerType,
      district_id: districtId,
      neighborhood_id: neighborhoodId,
      address_text: addressText.trim() || null,
      address_private: addressPrivate.trim() || null,
      hide_exact_location: hideExact,
      lat: point?.lat,
      lng: point?.lng,
      gross_m2: parseInteger(grossM2),
      net_m2: parseInteger(netM2),
      room_count: parseInteger(rooms),
      living_room_count: parseInteger(livingRooms),
      building_age: parseInteger(buildingAge),
      floor_no: parseInteger(floorNo),
      total_floors: parseInteger(totalFloors),
      heating,
      furnished,
      balcony,
      parking,
      elevator,
      deposit_cents: kind === 'rent' ? parsePriceToCents(deposit) : null,
      dues_cents: kind === 'rent' ? parsePriceToCents(dues) : null,
      attributes: attr,
    };
  };

  const save = async (submit: boolean) => {
    setError(null);
    const invalid = validate(submit);
    if (invalid) {
      setError(invalid);
      return;
    }
    if (!profile.data?.id) {
      setError('Oturum bilgisi bulunamadı. Tekrar giriş yap.');
      return;
    }
    if (
      editingId &&
      existing.data &&
      !['draft', 'rejected', 'published', 'expired', 'archived'].includes(existing.data.status)
    ) {
      setError('Bu ilan şu anda düzenlenemiyor. Yalnızca taslak, reddedilmiş, yayındaki, süresi dolmuş veya arşivlenmiş ilanlar düzenlenebilir.');
      return;
    }

    setSubmitting(true);
    let listingId = editingId;
    try {
      const payload = buildPayload();
      if (listingId) {
        await updateListing.mutateAsync(payload);
      } else {
        setStage('İlan oluşturuluyor…');
        const created = await createDraft.mutateAsync(payload);
        listingId = created.id;
      }

      // Medya artık yayını bekletmiyor: ilan anında oluşur/yayınlanır,
      // fotoğraf+video upload'ları ekran kapandıktan sonra da süren
      // ayrık görevde akar; parçalar indikçe ilanda belirir.
      const hasMediaWork =
        media.some((item) => !item.existing) ||
        (coverIndex >= 0 && media[coverIndex]?.existing != null && !media[coverIndex].existing.cover);
      if (hasMediaWork) {
        detachReMediaUpload({
          client: queryClient,
          listingId,
          userId: profile.data.id,
          items: media.slice(),
          coverIndex,
        });
      }

      const publishNow =
        submit &&
        (copyId != null ||
          !existing.data ||
          ['draft', 'rejected'].includes(existing.data.status));

      if (publishNow) {
        setStage('İlan yayınlanıyor…');
        const result = await submitVerification.mutateAsync({ listingId });
        haptics.success();
        setStage(null);
        setSubmitting(false);
        Alert.alert('İlanın yayında', result.message, [
          {
            text: 'İlanı gör',
            onPress: () => router.replace(`/marketplace/real-estate/${listingId}` as never),
          },
        ]);
        return;
      }

      haptics.success();
      setStage(null);
      setSubmitting(false);
      Alert.alert(
        editingId ? 'İlan güncellendi' : 'Taslak kaydedildi',
        editingId
          ? 'Değişikliklerin kaydedildi. İlanın yayında kalmaya devam ediyor.'
          : 'İlan taslak olarak kaydedildi. Hazır olduğunda “İlanı oluştur” ile anında yayınlayabilirsin.',
        [
          {
            text: 'İlanı gör',
            onPress: () => router.replace(`/marketplace/real-estate/${listingId}` as never),
          },
        ],
      );
    } catch (cause) {
      setStage(null);
      setSubmitting(false);
      setError(cause instanceof Error ? cause.message : 'İlan kaydedilemedi.');
    }
  };

  if (sourceId && existing.isLoading) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader
          title={editingId ? 'İlanı düzenle' : 'İlan kopyalanıyor'}
          onBack={() => router.back()}
        />
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} />
          <AppText variant="caption" color="textTertiary">
            İlan yükleniyor…
          </AppText>
        </View>
      </Screen>
    );
  }

  const statusInfo = existing.data ? listingStatusLabel(existing.data.status) : null;
  const showResidential = !['arsa', 'tarla'].some((slug) => category?.includes(slug));
  const showCommercial = Boolean(
    category &&
    ['dukkan', 'magaza', 'ofis', 'depo', 'isyeri', 'otel', 'pansiyon'].some((slug) =>
      category.includes(slug),
    ),
  );
  const showTransfer = kind === 'transfer';

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <ScreenHeader
        title={editingId ? 'İlanı düzenle' : copyId ? 'İlanı kopyala' : 'Yeni emlak ilanı'}
        subtitle={
          copyId ? 'Bilgileri değiştirip ayrı ilan olarak yayınla' : 'Trabzon · anında yayın'
        }
        onBack={() => router.back()}
      />

      <View style={[styles.eidsCard, { backgroundColor: theme.colors.successSoft }]}>
        <Ionicons name="shield-checkmark-outline" size={19} color={theme.colors.success} />
        <View style={styles.flex}>
          <AppText variant="bodyStrong">İlanın anında yayınlanır</AppText>
          <AppText variant="caption" color="textSecondary">
            Onay beklemezsin; “İlanı oluştur” ile ilanın doğrudan yayına girer.
          </AppText>
        </View>
        {statusInfo ? <Badge label={statusInfo.label} tone={statusInfo.tone} /> : null}
      </View>

      <FormSection
        title="1. İlan türü"
        subtitle="Önce satış şeklini, sonra taşınmaz kategorisini seç."
      >
        <View style={styles.kindRow}>
          {(['rent', 'sale', 'transfer'] as Kind[]).map((item) => {
            const active = kind === item;
            return (
              <Pressable
                key={item}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  haptics.tap();
                  switchKind(item);
                }}
                style={[
                  styles.kindCard,
                  {
                    backgroundColor: active ? theme.colors.primaryDeep : theme.colors.surfaceMuted,
                    borderColor: active ? theme.colors.primaryDeep : theme.colors.border,
                  },
                ]}
              >
                <Ionicons
                  name={
                    item === 'rent'
                      ? 'key-outline'
                      : item === 'sale'
                        ? 'pricetag-outline'
                        : 'swap-horizontal-outline'
                  }
                  size={22}
                  color={active ? theme.colors.onPrimary : theme.colors.textSecondary}
                />
                <AppText variant="bodyStrong" color={active ? 'onPrimary' : 'text'}>
                  {item === 'rent' ? 'Kiralık' : item === 'sale' ? 'Satılık' : 'Devren'}
                </AppText>
                {active ? (
                  <View style={styles.kindCheck}>
                    <Ionicons name="checkmark-circle" size={15} color={theme.colors.onPrimary} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.categoryBlock, { borderColor: theme.colors.border }]}>
          <View style={styles.categoryHead}>
            <Ionicons name="grid-outline" size={14} color={theme.colors.primaryDeep} />
            <AppText variant="label" color="textSecondary" style={styles.flex}>
              Kategori
            </AppText>
            {selectedCategory ? (
              <Badge label={selectedCategory.name} tone="primary" />
            ) : (
              <AppText variant="caption" color="danger">
                Seçim gerekli
              </AppText>
            )}
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chips}
          >
            {categoryOptions.map((item) => (
              <Chip
                key={item.slug}
                label={item.name}
                icon={(item.icon as keyof typeof Ionicons.glyphMap | undefined) ?? 'home-outline'}
                active={category === item.slug}
                onPress={() => setCategory(item.slug)}
              />
            ))}
          </ScrollView>
          {categoryOptions.length === 0 ? (
            <AppText variant="caption" color="textTertiary">
              Bu tür için aktif kategori bulunamadı. Yönetim panelinden kategori eklenmeli.
            </AppText>
          ) : null}
        </View>
      </FormSection>

      <FormSection title="2. Temel bilgiler">
        <TextField
          label="İlan başlığı"
          value={title}
          onChangeText={setTitle}
          placeholder="Örn. Ortahisar'da deniz manzaralı 3+1 daire"
          maxLength={160}
          editable={!busy}
        />
        <TextField
          label="Açıklama"
          value={description}
          onChangeText={setDescription}
          placeholder="Taşınmazın durumu, çevre olanakları, ulaşım…"
          multiline
          maxLength={8000}
          editable={!busy}
        />

        <View style={styles.row}>
          <TextField
            label={kind === 'rent' ? 'Aylık fiyat' : 'Satış / devir fiyatı'}
            value={price}
            onChangeText={setPrice}
            placeholder="25000"
            keyboardType="numeric"
            leftIcon="cash-outline"
            containerStyle={styles.flex}
            editable={!busy}
          />
          <View style={styles.currencyWrap}>
            {(['TRY', 'USD', 'EUR'] as const).map((item) => (
              <Chip
                key={item}
                label={item === 'TRY' ? '₺' : item === 'USD' ? '$' : '€'}
                active={currency === item}
                onPress={() => setCurrency(item)}
              />
            ))}
          </View>
        </View>
        {price ? (
          <AppText variant="caption" color="textTertiary">
            {formatPrice(
              parsePriceToCents(price) ?? 0,
              currency,
              kind === 'rent' ? 'month' : 'total',
            )}{' '}
            olarak gösterilecek.
          </AppText>
        ) : null}

        <AppText variant="label" color="textSecondary">
          İlan sahibi türü
        </AppText>
        <View style={styles.ownerRow}>
          {OWNER_TYPES.map((item) => {
            const active = ownerType === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                disabled={busy}
                onPress={() => setOwnerType(item.key)}
                style={[
                  styles.ownerCard,
                  {
                    borderColor: active ? theme.colors.primaryDeep : theme.colors.border,
                    backgroundColor: active ? theme.colors.primarySoft : theme.colors.surface,
                  },
                ]}
              >
                <AppText variant="bodyStrong" color={active ? 'primaryDeep' : 'text'}>
                  {item.label}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {item.hint}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </FormSection>

      <FormSection
        title="3. Konum"
        subtitle="İlan Türkiye'nin her iline verilebilir; varsayılan Trabzon."
      >
        <FieldButton
          label="İl"
          value={city?.name ?? 'İl seç'}
          onPress={() => setCityOpen(true)}
          disabled={busy}
        />
        <View style={styles.row}>
          <View style={styles.flex}>
            <FieldButton
              label="İlçe"
              value={district?.name ?? 'İlçe seç'}
              onPress={() => setDistrictOpen(true)}
              disabled={busy}
            />
          </View>
          <View style={styles.flex}>
            <FieldButton
              label="Mahalle"
              value={
                district?.neighborhoods.find((item) => item.id === neighborhoodId)?.name ??
                'Mahalle seç'
              }
              onPress={() => district && setNeighborhoodOpen(true)}
              disabled={!district || busy}
            />
          </View>
        </View>

        <TextField
          label="Açık adres (herkese görünür)"
          value={addressText}
          onChangeText={setAddressText}
          placeholder="Cadde / sokak, yaklaşık konum"
          maxLength={240}
          editable={!busy}
        />
        <TextField
          label="Özel adres (yalnızca sana görünür)"
          value={addressPrivate}
          onChangeText={setAddressPrivate}
          placeholder="Kapı no, daire, kat bilgisi"
          maxLength={240}
          editable={!busy}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Haritadan konum seç"
          onPress={() => setLocationOpen(true)}
          disabled={busy}
          style={[
            styles.mapPicker,
            { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted },
          ]}
        >
          <View style={[styles.mapPickerIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="map-outline" size={20} color={theme.colors.primaryDeep} />
          </View>
          <View style={styles.flex}>
            <AppText variant="bodyStrong">
              {point ? 'Konum seçildi' : 'Haritadan konum seç'}
            </AppText>
            <AppText variant="caption" color="textTertiary">
              {point
                ? `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`
                : `${city?.name ?? 'Trabzon'} · haritadan yaklaşık konum seç`}
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
        </Pressable>

        <ToggleRow
          label="Kesin konumu gizle"
          hint="Konutlarda yaklaşık ~110 m konum gösterilir; kapı numarası herkese açık olmaz."
          value={hideExact}
          onChange={setHideExact}
          disabled={busy}
        />
      </FormSection>

      <FormSection title="4. Taşınmaz özellikleri">
        <View style={styles.row}>
          <TextField
            label="Brüt m²"
            value={grossM2}
            onChangeText={setGrossM2}
            keyboardType="numeric"
            placeholder="140"
            containerStyle={styles.flex}
            editable={!busy}
          />
          <TextField
            label="Net m²"
            value={netM2}
            onChangeText={setNetM2}
            keyboardType="numeric"
            placeholder="120"
            containerStyle={styles.flex}
            editable={!busy}
          />
        </View>

        {showResidential ? (
          <View style={styles.row}>
            <TextField
              label="Oda sayısı"
              value={rooms}
              onChangeText={setRooms}
              keyboardType="numeric"
              placeholder="3"
              containerStyle={styles.flex}
              editable={!busy}
            />
            <TextField
              label="Salon"
              value={livingRooms}
              onChangeText={setLivingRooms}
              keyboardType="numeric"
              placeholder="1"
              containerStyle={styles.flex}
              editable={!busy}
            />
          </View>
        ) : null}

        <View style={styles.row}>
          <TextField
            label="Bina yaşı"
            value={buildingAge}
            onChangeText={setBuildingAge}
            keyboardType="numeric"
            placeholder="5"
            containerStyle={styles.flex}
            editable={!busy}
          />
          <TextField
            label="Bulunduğu kat"
            value={floorNo}
            onChangeText={setFloorNo}
            keyboardType="numeric"
            placeholder="3"
            containerStyle={styles.flex}
            editable={!busy}
          />
          <TextField
            label="Toplam kat"
            value={totalFloors}
            onChangeText={setTotalFloors}
            keyboardType="numeric"
            placeholder="8"
            containerStyle={styles.flex}
            editable={!busy}
          />
        </View>

        <FieldButton
          label="Isıtma"
          value={HEATING_OPTIONS.find((item) => item.key === heating)?.label ?? 'Seçilmedi'}
          onPress={() => setHeatingOpen(true)}
          disabled={busy}
        />

        <AppText variant="label" color="textSecondary">
          Olanaklar
        </AppText>
        <View style={styles.wrap}>
          <TriChip label="Eşyalı" value={furnished} onChange={setFurnished} disabled={busy} />
          <TriChip label="Balkon" value={balcony} onChange={setBalcony} disabled={busy} />
          <TriChip label="Otopark" value={parking} onChange={setParking} disabled={busy} />
          <TriChip label="Asansör" value={elevator} onChange={setElevator} disabled={busy} />
        </View>

        {kind === 'rent' ? (
          <View style={styles.row}>
            <TextField
              label="Depozito (₺)"
              value={deposit}
              onChangeText={setDeposit}
              keyboardType="numeric"
              placeholder="50000"
              containerStyle={styles.flex}
              editable={!busy}
            />
            <TextField
              label="Aidat (₺)"
              value={dues}
              onChangeText={setDues}
              keyboardType="numeric"
              placeholder="1500"
              containerStyle={styles.flex}
              editable={!busy}
            />
          </View>
        ) : null}

        {showCommercial ? (
          <View style={styles.extras}>
            <AppText variant="label" color="textSecondary">
              Ticari gayrimenkul detayları
            </AppText>
            <AttrField
              label="Cephe durumu"
              field="cephe_durumu"
              value={attributes.cephe_durumu ?? ''}
              onChange={(value) =>
                setAttributes((current) => ({ ...current, cephe_durumu: value }))
              }
              disabled={busy}
            />
            <AttrField
              label="Kullanım türü"
              field="kullanim_turu"
              value={attributes.kullanim_turu ?? ''}
              onChange={(value) =>
                setAttributes((current) => ({ ...current, kullanim_turu: value }))
              }
              disabled={busy}
            />
            <View style={styles.row}>
              <AttrField
                label="Depo alanı (m²)"
                field="depo_alani"
                value={attributes.depo_alani ?? ''}
                onChange={(value) =>
                  setAttributes((current) => ({ ...current, depo_alani: value }))
                }
                disabled={busy}
                flex
              />
              <AttrField
                label="Giriş durumu"
                field="giris_durumu"
                value={attributes.giris_durumu ?? ''}
                onChange={(value) =>
                  setAttributes((current) => ({ ...current, giris_durumu: value }))
                }
                disabled={busy}
                flex
              />
            </View>
            <AttrField
              label={kind === 'rent' ? 'Kiralama koşulları' : 'Satış koşulları'}
              field="kosullar"
              value={attributes.kosullar ?? ''}
              onChange={(value) => setAttributes((current) => ({ ...current, kosullar: value }))}
              disabled={busy}
            />
          </View>
        ) : null}

        {showTransfer ? (
          <View style={styles.extras}>
            <AppText variant="label" color="textSecondary">
              Devren işletme detayları
            </AppText>
            <AttrField
              label="Devir bedeli (₺)"
              field="devir_bedeli"
              value={attributes.devir_bedeli ?? ''}
              onChange={(value) =>
                setAttributes((current) => ({ ...current, devir_bedeli: value }))
              }
              disabled={busy}
            />
            <View style={styles.row}>
              <AttrField
                label="Çalışan sayısı"
                field="calisan_sayisi"
                value={attributes.calisan_sayisi ?? ''}
                onChange={(value) =>
                  setAttributes((current) => ({ ...current, calisan_sayisi: value }))
                }
                disabled={busy}
                flex
              />
              <AttrField
                label="Müşteri potansiyeli"
                field="musteri_potansiyeli"
                value={attributes.musteri_potansiyeli ?? ''}
                onChange={(value) =>
                  setAttributes((current) => ({ ...current, musteri_potansiyeli: value }))
                }
                disabled={busy}
                flex
              />
            </View>
          </View>
        ) : null}

        {!showResidential ? (
          <View style={styles.extras}>
            <AttrField
              label="İmar durumu"
              field="imar_durumu"
              value={attributes.imar_durumu ?? ''}
              onChange={(value) => setAttributes((current) => ({ ...current, imar_durumu: value }))}
              disabled={busy}
            />
            <AttrField
              label="Tapu durumu"
              field="tapu_durumu"
              value={attributes.tapu_durumu ?? ''}
              onChange={(value) => setAttributes((current) => ({ ...current, tapu_durumu: value }))}
              disabled={busy}
            />
          </View>
        ) : null}
      </FormSection>

      <FormSection
        title="5. Fotoğraf ve video"
        subtitle="İlk medya kapak olarak seçilir. Dosyalar gerçek depolama alanına yüklenir."
      >
        <View style={styles.mediaGrid}>
          {media.map((item, index) => {
            const isCover = index === coverIndex;
            return (
              <View
                key={item.key}
                style={[
                  styles.mediaTile,
                  { borderColor: isCover ? theme.colors.primaryDeep : theme.colors.border },
                ]}
              >
                {item.mediaType === 'video' ? (
                  <View style={styles.videoTile}>
                    <Ionicons name="videocam" size={22} color="#FFFFFF" />
                    <AppText variant="caption" color="#FFFFFF">
                      Video
                    </AppText>
                  </View>
                ) : (
                  <Image
                    source={{ uri: item.uri }}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                  />
                )}
                {isCover ? (
                  <View style={styles.coverBadge}>
                    <AppText variant="caption" color="#FFFFFF" style={styles.coverText}>
                      Kapak
                    </AppText>
                  </View>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kapak yap"
                  onPress={() => setCoverIndex(index)}
                  style={styles.coverButton}
                >
                  <Ionicons name={isCover ? 'star' : 'star-outline'} size={12} color="#FFFFFF" />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Medyayı kaldır"
                  onPress={() => {
                    setMedia((current) => current.filter((_, i) => i !== index));
                    setCoverIndex((current) =>
                      current >= index ? Math.max(0, current - 1) : current,
                    );
                  }}
                  style={styles.removeMedia}
                >
                  <Ionicons name="close" size={12} color="#FFFFFF" />
                </Pressable>
              </View>
            );
          })}
          {media.length < MAX_MEDIA ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Galeriden medya ekle"
                disabled={busy}
                onPress={() => void pickAssets('library', 'all')}
                style={[styles.addTile, { borderColor: theme.colors.borderStrong }]}
              >
                <Ionicons name="images-outline" size={22} color={theme.colors.primaryDeep} />
                <AppText variant="caption" color="textTertiary">
                  Galeri
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kameradan fotoğraf çek"
                disabled={busy}
                onPress={() => void pickAssets('camera', 'image')}
                style={[styles.addTile, { borderColor: theme.colors.borderStrong }]}
              >
                <Ionicons name="camera-outline" size={22} color={theme.colors.primaryDeep} />
                <AppText variant="caption" color="textTertiary">
                  Kamera
                </AppText>
              </Pressable>
            </>
          ) : null}
        </View>
        <AppText variant="caption" color="textTertiary">
          {media.length}/{MAX_MEDIA} medya · Kapak seçimi yıldızla yapılır.
        </AppText>
      </FormSection>

      {error ? (
        <View
          style={[
            styles.error,
            { backgroundColor: theme.colors.dangerSoft, borderColor: theme.colors.danger },
          ]}
        >
          <Ionicons name="alert-circle-outline" size={16} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={styles.flex}>
            {error}
          </AppText>
        </View>
      ) : null}

      {stage ? (
        <View style={styles.stageRow}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <AppText variant="caption" color="textSecondary">
            {stage}
          </AppText>
        </View>
      ) : null}

      <View style={styles.actions}>
        <Button
          label={kind === 'rent' ? 'İlanı oluştur' : 'İlanı oluştur'}
          onPress={() => void save(true)}
          loading={submitting}
          disabled={busy}
        />
        <Button
          label="Taslak olarak kaydet"
          variant="outline"
          onPress={() => void save(false)}
          disabled={busy}
        />
        <AppText variant="caption" color="textTertiary" align="center">
          “İlanı oluştur” ilanını anında yayınlar; moderasyon onayı beklenmez.
        </AppText>
      </View>

      <SelectSheet
        visible={cityOpen}
        title="İl seç"
        options={(cities.data ?? []).map((item) => item.name)}
        value={city?.name ?? null}
        onClose={() => setCityOpen(false)}
        onSelect={(value) => {
          const match = cities.data?.find((item) => item.name === value);
          setCityId(match?.id ?? null);
          setDistrictId(null);
          setNeighborhoodId(null);
          setPoint(null);
          setCityOpen(false);
        }}
      />
      <SelectSheet
        visible={districtOpen}
        title="İlçe seç"
        options={districts.map((item) => item.name)}
        value={district?.name ?? null}
        onClose={() => setDistrictOpen(false)}
        onSelect={(value) => {
          const match = districts.find((item) => item.name === value);
          setDistrictId(match?.id ?? null);
          setNeighborhoodId(null);
          setDistrictOpen(false);
          if (match?.lat != null && match.lng != null) {
            setPoint({ lat: match.lat, lng: match.lng });
          }
        }}
      />
      <SelectSheet
        visible={neighborhoodOpen}
        title="Mahalle seç"
        options={(district?.neighborhoods ?? []).map((item) => item.name)}
        value={district?.neighborhoods.find((item) => item.id === neighborhoodId)?.name ?? null}
        onClose={() => setNeighborhoodOpen(false)}
        onSelect={(value) => {
          const match = district?.neighborhoods.find((item) => item.name === value);
          setNeighborhoodId(match?.id ?? null);
          setNeighborhoodOpen(false);
          if (match) {
            void geocodeToPoint([match.name, district?.name, city?.name]);
          }
        }}
      />
      <SelectSheet
        visible={heatingOpen}
        title="Isıtma türü"
        options={HEATING_OPTIONS.map((item) => item.label)}
        value={HEATING_OPTIONS.find((item) => item.key === heating)?.label ?? null}
        onClose={() => setHeatingOpen(false)}
        onSelect={(value) => {
          const match = HEATING_OPTIONS.find((item) => item.label === value);
          setHeating(match?.key ?? null);
          setHeatingOpen(false);
        }}
      />
      <LocationPickerModal
        visible={locationOpen}
        bounds={TURKIYE_BOUNDS}
        initial={
          point ??
          (district?.lat && district?.lng
            ? { lat: district.lat, lng: district.lng }
            : city?.lat != null && city.lng != null
              ? { lat: city.lat, lng: city.lng }
              : null)
        }
        title="İlan konumunu belirle"
        onClose={() => setLocationOpen(false)}
        onConfirm={(next) => {
          setPoint(next);
          setLocationOpen(false);
          void applyPointToAddress(next);
        }}
      />
    </Screen>
  );
}

function FormSection({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.section,
        theme.shadows.xs,
        { backgroundColor: theme.colors.surface },
      ]}
    >
      <View style={styles.sectionHead}>
        <AppText variant="h3">{title}</AppText>
        {subtitle ? (
          <AppText variant="caption" color="textTertiary">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function Chip({
  label,
  icon,
  active,
  onPress,
  flex = false,
}: {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  active: boolean;
  onPress: () => void;
  flex?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={[
        styles.chip,
        flex ? styles.flex : null,
        {
          backgroundColor: active ? theme.colors.primaryDeep : theme.colors.surface,
          borderColor: active ? theme.colors.primaryDeep : theme.colors.border,
        },
      ]}
    >
      {icon ? (
        <Ionicons
          name={icon}
          size={14}
          color={active ? theme.colors.onPrimary : theme.colors.textSecondary}
        />
      ) : null}
      <AppText variant="caption" color={active ? 'onPrimary' : 'textSecondary'}>
        {label}
      </AppText>
    </Pressable>
  );
}

function TriChip({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: boolean | null;
  onChange: (value: boolean | null) => void;
  disabled?: boolean;
}) {
  const next = value == null ? true : value ? false : null;
  const { theme } = useTheme();
  const icon =
    value == null ? 'remove-outline' : value ? 'checkmark-circle' : 'close-circle-outline';
  const color =
    value == null ? theme.colors.textTertiary : value ? theme.colors.success : theme.colors.danger;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value == null ? 'belirtilmedi' : value ? 'var' : 'yok'}`}
      disabled={disabled}
      onPress={() => onChange(next)}
      style={({ pressed }) => [
        styles.triChip,
        {
          borderColor: value != null ? `${color}55` : theme.colors.border,
          backgroundColor: value != null ? `${color}14` : theme.colors.surfaceMuted,
          opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
        },
      ]}
    >
      <Ionicons name={icon} size={13} color={color} />
      <AppText variant="caption" color="textSecondary">
        {label}: {value == null ? '—' : value ? 'Var' : 'Yok'}
      </AppText>
    </Pressable>
  );
}

function FieldButton({
  label,
  value,
  onPress,
  disabled,
}: {
  label: string;
  value: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.fieldButton, { opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}
    >
      <AppText variant="label" color="textSecondary">
        {label}
      </AppText>
      <View
        style={[
          styles.fieldBox,
          { backgroundColor: theme.colors.inputBackground, borderColor: theme.colors.border },
        ]}
      >
        <AppText
          variant="body"
          color={value.includes('seç') || value === 'Seçilmedi' ? 'textTertiary' : 'text'}
          numberOfLines={1}
          style={styles.flex}
        >
          {value}
        </AppText>
        <Ionicons name="chevron-down" size={15} color={theme.colors.textTertiary} />
      </View>
    </Pressable>
  );
}

function AttrField({
  label,
  value,
  onChange,
  disabled,
  flex = false,
}: {
  label: string;
  field: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  flex?: boolean;
}) {
  return (
    <TextField
      label={label}
      value={value}
      onChangeText={onChange}
      editable={!disabled}
      placeholder="Belirtilmedi"
      maxLength={160}
      containerStyle={flex ? styles.flex : undefined}
    />
  );
}

function ToggleRow({
  label,
  hint,
  value,
  onChange,
  disabled,
}: {
  label: string;
  hint: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={[
        styles.toggle,
        { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted },
      ]}
    >
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{label}</AppText>
        <AppText variant="caption" color="textTertiary">
          {hint}
        </AppText>
      </View>
      <View
        style={[
          styles.switchTrack,
          { backgroundColor: value ? theme.colors.primaryDeep : theme.colors.surfaceMuted },
        ]}
      >
        <View
          style={[
            styles.switchThumb,
            theme.shadows.sm,
            { alignSelf: value ? 'flex-end' : 'flex-start' },
          ]}
        />
      </View>
    </Pressable>
  );
}

function flattenCategories(categories: RealEstateCategory[]): RealEstateCategory[] {
  const flat: RealEstateCategory[] = [];
  for (const category of categories) {
    if (category.children.length > 0) {
      flat.push(...category.children);
    } else {
      flat.push(category);
    }
  }
  return flat;
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  eidsCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    padding: 12,
    borderRadius: 15,
    marginBottom: 12,
  },
  section: {
    borderRadius: 22,
    padding: 16,
    gap: 13,
    marginBottom: 14,
  },
  sectionHead: { gap: 2 },
  kindRow: { flexDirection: 'row', gap: 8 },
  kindCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  kindCheck: { position: 'absolute', top: 6, right: 7 },
  categoryBlock: {
    gap: 8,
    paddingTop: 10,
    marginTop: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  categoryHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chips: { gap: 7, paddingRight: 12, alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 14,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
  },
  row: { flexDirection: 'row', gap: 9, alignItems: 'flex-end' },
  currencyWrap: { flexDirection: 'row', gap: 6, paddingBottom: 4 },
  ownerRow: { flexDirection: 'row', gap: 7 },
  ownerCard: {
    flex: 1,
    padding: 10,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
  mapPicker: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 11,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  mapPickerIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  extras: { gap: 9, padding: 10, borderRadius: 13, backgroundColor: 'rgba(127,137,160,0.06)' },
  mediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mediaTile: {
    width: 84,
    height: 84,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 2,
    backgroundColor: '#101B3B',
  },
  videoTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    backgroundColor: '#101B3B',
  },
  coverBadge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    backgroundColor: 'rgba(9,14,28,0.65)',
    borderRadius: 7,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  coverText: { fontSize: 9 },
  coverButton: {
    position: 'absolute',
    top: 4,
    left: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  removeMedia: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  addTile: {
    width: 84,
    height: 84,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  error: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    padding: 11,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 8,
  },
  actions: { gap: 8, paddingBottom: 16 },
  fieldButton: { gap: 6 },
  fieldBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    minHeight: 50,
  },
  triChip: {
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 11,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
  },
  switchTrack: { width: 42, height: 24, borderRadius: 12, padding: 2, justifyContent: 'center' },
  switchThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF' },
  flex: { flex: 1 },
});
