import Constants from 'expo-constants';

/**
 * Semver sürüm karşılaştırma yardımcıları.
 * '1.1.2' > '1.1.0' -> 1
 * '1.1.2' === '1.1.2' -> 0
 * '1.0.5' < '1.1.0' -> -1
 */
export function compareVersions(a: string, b: string): number {
  const cleanA = a.replace(/^v/i, '').split('-')[0] ?? '';
  const cleanB = b.replace(/^v/i, '').split('-')[0] ?? '';

  const partsA = cleanA.split('.').map((p) => parseInt(p, 10) || 0);
  const partsB = cleanB.split('.').map((p) => parseInt(p, 10) || 0);

  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }
  return 0;
}

/**
 * Mevcut çalışan uygulama sürümünü döndürür (örn: '1.1.2').
 */
export function getCurrentAppVersion(): string {
  return Constants.expoConfig?.version ?? '1.0.0';
}

/**
 * Mevcut sürüm, hedef sürümden küçük mü? (Güncelleme gerekiyor mu?)
 */
export function isUpdateAvailable(currentVersion: string, targetVersion: string): boolean {
  if (!targetVersion) return false;
  return compareVersions(currentVersion, targetVersion) < 0;
}
