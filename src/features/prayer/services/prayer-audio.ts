import { Platform } from 'react-native';

import { loadLegacyFileSystem } from '@/features/media/local-file';

import { prayerSoundUrl } from './prayer-service';
import type { PrayerSound } from '../types';

/**
 * Ezan sesi dosyalarını cihazda güvenli önbelleğe indirir.
 * Anahtar: ses kimliği + dosya yolu; aynı dosya tekrar indirilmez.
 * Web'de indirme yok — public URL doğrudan çalınır.
 */

const DIR = 'prayer-audio';

function cacheUri(sound: PrayerSound): string | null {
  const name = sound.path.split('/').pop() ?? 'sound.m4a';
  return `${DIR}/${sound.id}-${name}`;
}

/** Sesin yerel önbellek adresi; indirilemediyse public URL'e düşer. */
export async function resolvePrayerAudioUri(sound: PrayerSound): Promise<string | null> {
  const remote = prayerSoundUrl(sound);
  const fs = await loadLegacyFileSystem();
  if (!fs?.cacheDirectory || Platform.OS === 'web' || !remote) {
    return remote;
  }
  const local = `${fs.cacheDirectory}${cacheUri(sound)}`;
  try {
    const info = await fs.getInfoAsync(local);
    if (info.exists) return local;
    await fs.makeDirectoryAsync(`${fs.cacheDirectory}${DIR}`, {
      intermediates: true,
    }).catch(() => undefined);
    const result = await fs.downloadAsync(remote, local);
    if (result.status >= 200 && result.status < 300) return result.uri;
  } catch {
    // İndirme başarısızsa akışlı public URL ile devam edilir.
  }
  return remote;
}
