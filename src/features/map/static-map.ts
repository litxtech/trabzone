import { env } from '@/config/env';

/**
 * Mapbox Static Images: mekân kartları için konum önizleme görseli.
 * Token yoksa (yerel geliştirme vb.) null döner; çağıran taraf kendi
 * boş görünümünü gösterir.
 */
export function mapStaticPreview(input: {
  lat: number;
  lng: number;
  width?: number;
  height?: number;
  zoom?: number;
  dark?: boolean;
}): string | null {
  if (!env.mapboxToken) {
    return null;
  }
  const width = Math.min(Math.max(input.width ?? 320, 64), 1280);
  const height = Math.min(Math.max(input.height ?? 200, 64), 1280);
  const zoom = Math.min(Math.max(input.zoom ?? 15.5, 3), 20);
  const style = input.dark ? 'dark-v11' : 'streets-v12';
  const pin = `pin-s+2f6bd8(${input.lng},${input.lat})`;
  return (
    `https://api.mapbox.com/styles/v1/mapbox/${style}/static/` +
    `${pin}/${input.lng},${input.lat},${zoom},0/` +
    `${width}x${height}@2x?access_token=${encodeURIComponent(env.mapboxToken)}`
  );
}
