import { Platform } from 'react-native';

export type ShareCardExportOutcome =
  | 'shared'
  | 'saved'
  | 'downloaded'
  | 'dismissed'
  | 'failed';

function fileNameFor(formatLabel: string): string {
  const slug = formatLabel.toLocaleLowerCase('tr-TR').replace(/[^a-z0-9]+/gi, '-');
  return `trabzone-kart-${slug || 'gorsel'}.png`;
}

async function writeTempPng(base64: string, fileName: string): Promise<string | null> {
  const [FileSystem] = await Promise.all([import('expo-file-system/legacy')]);
  const directory = FileSystem.cacheDirectory;
  if (!directory) {
    return null;
  }
  const target = `${directory}${fileName}`;
  await FileSystem.writeAsStringAsync(target, base64, { encoding: FileSystem.EncodingType.Base64 });
  return target;
}

async function webBlob(base64: string, fileName: string): Promise<Blob> {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}

function webDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Kart PNG'sini işletim sisteminin paylaşım ekranına verir. */
export async function shareCardPng(input: {
  base64: string;
  formatLabel: string;
}): Promise<ShareCardExportOutcome> {
  const fileName = fileNameFor(input.formatLabel);

  if (Platform.OS === 'web') {
    try {
      const blob = await webBlob(input.base64, fileName);
      const file = new File([blob], fileName, { type: 'image/png' });
      const nav = globalThis.navigator as Navigator & { canShare?: (data: unknown) => boolean };
      if (nav?.canShare?.({ files: [file] })) {
        await nav.share({ files: [file] } as ShareData);
        return 'shared';
      }
      webDownload(blob, fileName);
      return 'downloaded';
    } catch (error) {
      // AbortError: kullanıcı paylaşım penceresini kapattı — başarı sayılmaz.
      return (error as { name?: string })?.name === 'AbortError' ? 'dismissed' : 'failed';
    }
  }

  try {
    const target = await writeTempPng(input.base64, fileName);
    if (!target) {
      return 'failed';
    }
    const [Sharing] = await Promise.all([import('expo-sharing')]);
    if (!(await Sharing.isAvailableAsync())) {
      return 'failed';
    }
    await Sharing.shareAsync(target, {
      mimeType: 'image/png',
      dialogTitle: 'Trabzone kartını paylaş',
      UTI: 'public.png',
    });
    return 'shared';
  } catch {
    return 'failed';
  }
}

/** Kart PNG'sini galeriye/indirilenlere kaydeder. */
export async function saveCardPng(input: {
  base64: string;
  formatLabel: string;
}): Promise<ShareCardExportOutcome> {
  const fileName = fileNameFor(input.formatLabel);

  if (Platform.OS === 'web') {
    try {
      webDownload(await webBlob(input.base64, fileName), fileName);
      return 'downloaded';
    } catch {
      return 'failed';
    }
  }

  try {
    const target = await writeTempPng(input.base64, fileName);
    if (!target) {
      return 'failed';
    }
    const MediaLibrary = await import('expo-media-library');
    const permission = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
    if (!permission.granted) {
      return 'failed';
    }
    await MediaLibrary.Asset.create(target);
    return 'saved';
  } catch {
    return 'failed';
  }
}
