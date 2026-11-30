const fs = require('fs');
const path = require('path');

const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

/**
 * Web'e özel (`.web.tsx`) modüllerin native pakete girmesini engeller.
 *
 * Expo Router `require.context` ile app dizinindeki **tüm** dosyaları tarar;
 * bu yüzden `.web.tsx` rotaları yalnızca yönlendirme tablosundan çıkarılmakla
 * kalmıyor, native bundle'a da dahil ediliyordu. Örneğin yönetim paneli
 * (`src/app/admin/*.web.tsx`) iOS/Android paketinde yer alıyordu.
 *
 * Bu çözümleyici native platformlarda `.web.*` isteğini aynı dizindeki
 * uzantısız yedeğe yönlendirir (Expo Router bu yedeği zorunlu tutar). Böylece
 * web'e özel ekranın kaynağı hiç okunmaz ve `@/features/admin` gibi yalnızca
 * o ekranın import ettiği kodlar da pakete girmez.
 */
const NATIVE_PLATFORMS = new Set(['android', 'ios', 'macos', 'windows']);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolution = context.resolveRequest(context, moduleName, platform);

  if (
    NATIVE_PLATFORMS.has(platform) &&
    resolution.type === 'sourceFile' &&
    typeof resolution.filePath === 'string'
  ) {
    const dir = path.dirname(resolution.filePath);
    const base = path.basename(resolution.filePath);
    const match = /^(.+)\.web(\.[^.]+)$/.exec(base);

    if (match) {
      const fallback = path.join(dir, `${match[1]}${match[2]}`);
      if (fs.existsSync(fallback)) {
        return { ...resolution, filePath: fallback };
      }
    }
  }

  return resolution;
};

module.exports = config;
