import { useEffect, useState } from 'react';

import {
  downloadSplashMedia,
  fetchActiveSplash,
  readSplashCache,
  splashMediaUrl,
  writeSplashCache,
} from '../services/splash-service';
import type { SplashCacheEntry, SplashContent } from '../types';

export type SplashMedia = {
  content: SplashContent;
  /** Gösterilecek adres: yerel dosya (file://) ya da uzak R2 adresi. */
  uri: string;
};

type State = {
  /** Yerel önbellek ya da ağ okuması tamamlandı mı? */
  settled: boolean;
  media: SplashMedia | null;
};

/**
 * Uygulama açılışındaki dinamik içeriği çözer.
 *
 * Sıra: AsyncStorage'daki son doğrulanmış kayıt → uzak `splash_active`.
 * Yeni yayınlanan içerik arka planda indirilip önbelleğe yazılır; gösterim
 * için doğrulanmış yerel dosya ya da (hiç önbellek yoksa) uzak adres kullanılır.
 * Ağ erişilemezse son önbellek gösterilmeye devam eder.
 */
export function useSplashContent(): State {
  const [state, setState] = useState<State>({ settled: false, media: null });

  useEffect(() => {
    let cancelled = false;

    const settle = (media: SplashMedia | null) => {
      if (!cancelled) {
        setState({ settled: true, media });
      }
    };

    void (async () => {
      const cached = await readSplashCache();
      const cachedMedia: SplashMedia | null = cached
        ? {
            content: cached.content,
            uri: cached.localUri ?? cached.remoteUrl,
          }
        : null;

      // Önce önbelleği göster: açılış ekranı ağ beklemeden çizilir.
      if (cachedMedia) {
        setState({ settled: true, media: cachedMedia });
      }

      const remote = await fetchActiveSplash();
      if (cancelled) {
        return;
      }

      if (!remote.reachable) {
        // Çevrimdışı: önbellek neyse o kalır; hiç yoksa marka intro'su.
        if (!cachedMedia) {
          settle(null);
        }
        return;
      }

      const active = remote.content;
      if (!active) {
        // Yayın kaldırıldı: önbelleği geçersiz kılıp varsayılan açılışa dön.
        if (cached) {
          void writeSplashCache({
            ...cached,
            content: { ...cached.content, version: -1 },
          });
        }
        settle(null);
        return;
      }

      const same =
        cached && cached.content.id === active.id && cached.content.version === active.version;
      if (same && cachedMedia) {
        // Aynı sürüm: önbellek geçerli; eksik dosyayı arka planda tamamla.
        if (!cached?.localUri) {
          void warmCache(active, cachedMedia.uri);
        }
        return;
      }

      if (!cachedMedia) {
        // Hiç önbellek yok: uzak adresle başla, dosyayı arka planda indir.
        const remoteUrl = splashMediaUrl(active.storage_path);
        if (remoteUrl) {
          settle({ content: active, uri: remoteUrl });
          void warmCache(active, remoteUrl);
        } else {
          settle(null);
        }
        return;
      }

      // Eski önbellek gösterilmeye devam eder; yeni sürüm indirilip
      // doğrulandıktan sonra bir sonraki açılışta devreye girer.
      void warmCache(active, cachedMedia.uri);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}

/** İndirilen dosyayı önbellek kaydına yazar; başarısızsa uzak adresi korur. */
async function warmCache(content: SplashContent, fallbackUri: string): Promise<void> {
  const remoteUrl = splashMediaUrl(content.storage_path) ?? fallbackUri;
  const localUri = await downloadSplashMedia(content);
  const entry: SplashCacheEntry = {
    content,
    localUri,
    remoteUrl,
    savedAt: Date.now(),
  };
  await writeSplashCache(entry);
}
