import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

/**
 * Harita üstündeki arayüz öğelerinin (başlık, arama, çipler, kontrol sütunu,
 * alt panel) görünürlüğü cihazda saklanır — sunucu tercihlerine karışmaz.
 * `zen` tam ekran modudur: tüm öğeler tek dokunuşla gizlenir, küçük bir
 * geri getir düğmesi kalır.
 */

export type MapChromeKey =
  | 'header'
  | 'search'
  | 'chips'
  | 'controls'
  | 'panel'
  | 'visibility';

export type MapChrome = Record<MapChromeKey, boolean>;

const STORAGE_KEY = 'trabzone.map.ui.v1';

const DEFAULT_CHROME: MapChrome = {
  header: true,
  search: true,
  chips: true,
  controls: true,
  panel: true,
  visibility: true,
};

export function useMapUi() {
  const [chrome, setChrome] = useState<MapChrome>(DEFAULT_CHROME);
  const [zen, setZen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (!mounted || !raw) {
          return;
        }
        const parsed = JSON.parse(raw) as { chrome?: Partial<MapChrome>; zen?: boolean };
        if (parsed.chrome && typeof parsed.chrome === 'object') {
          setChrome({ ...DEFAULT_CHROME, ...parsed.chrome });
        }
        if (parsed.zen === true) {
          setZen(true);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) {
          setHydrated(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const persist = useCallback((next: MapChrome, nextZen: boolean) => {
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ chrome: next, zen: nextZen })).catch(
      () => undefined,
    );
  }, []);

  const toggle = useCallback(
    (key: MapChromeKey) => {
      setChrome((current) => {
        const next = { ...current, [key]: !current[key] };
        persist(next, zen);
        return next;
      });
    },
    [persist, zen],
  );

  const toggleZen = useCallback(() => {
    setZen((current) => {
      const next = !current;
      persist(chrome, next);
      return next;
    });
  }, [chrome, persist]);

  // Zen'den veya gizlenmiş kontrol sütunundan çıkış kapısı: kontroller
  // görünür duruma geri getirilir ki katmanlar ekranı tekrar açılabilsin.
  const restore = useCallback(() => {
    const next = { ...chrome, controls: true };
    setChrome(next);
    setZen(false);
    persist(next, false);
  }, [chrome, persist]);

  return {
    chrome,
    zen,
    hydrated,
    toggle,
    toggleZen,
    restore,
  };
}
