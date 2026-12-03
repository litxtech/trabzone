import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { Screen } from '@/components/ui';
import type { MapCamera } from '@/features/map/types';
import { PharmacyMapView } from '@/features/pharmacy/components/PharmacyMapView';
import { PHARMACY_MAP_DEFAULT_CAMERA } from '@/features/pharmacy/utils/map';

export default function PharmacyMapScreen() {
  const params = useLocalSearchParams<{ district?: string; lat?: string; lng?: string }>();

  const initialCamera = useMemo<MapCamera>(() => {
    const lat = Number(params.lat);
    const lng = Number(params.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
      return { lat, lng, zoom: 15 };
    }
    return PHARMACY_MAP_DEFAULT_CAMERA;
  }, [params.lat, params.lng]);

  return (
    <Screen edges={['left', 'right']} padded={false}>
      <PharmacyMapView
        initialCamera={initialCamera}
        initialDistrict={params.district?.trim() || null}
      />
    </Screen>
  );
}
