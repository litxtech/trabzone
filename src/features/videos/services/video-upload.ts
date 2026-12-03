import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { loadLegacyFileSystem, localFileSize } from '@/features/media/local-file';
import { r2PublicUrl, uploadToR2 } from '@/features/media/r2-service';
import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import { VIDEO_BUCKET } from '../constants';

/**
 * Uzun video için S3 multipart yükleyici.
 *
 * Tek parça PUT'a göre farkları:
 * - Dosya 8 MB'lık parçalara bölünür; 3 parça paralel gider.
 * - Her parça bağımsız yeniden denenir; bağlantı kopunca yalnızca eksik
 *   parçalar tekrar gönderilir (resumable).
 * - Oturum AsyncStorage'a yazılır: uygulama kapanıp açılsa bile aynı
 *   uploadId ile kaldığı yerden devam eder.
 * - 16 MB altındaki dosyalar mevcut tek PUT yolunu kullanır — multipart
 *   küçük dosyada yalnızca ek gecikmedir.
 */

const PART_SIZE = 8 * 1024 * 1024;
const MULTIPART_THRESHOLD = 16 * 1024 * 1024;
const PARALLEL_PARTS = 3;
const PART_RETRIES = 3;
const SESSION_PREFIX = 'lv-upload:';

type UploadSession = {
  key: string;
  uploadId: string;
  totalSize: number;
  /** partNumber → etag */
  parts: Record<number, string>;
  updatedAt: number;
};

export type VideoUploadProgress = {
  /** 0..1 arası toplam ilerleme. */
  ratio: number;
  sentBytes: number;
  totalBytes: number;
  /** Bayt/saniye; ilk parça bitmeden null. */
  bytesPerSecond: number | null;
};

export type VideoUploadResult = {
  path: string;
  publicUrl: string;
  size: number;
};

const cancelledError = () => appError('cancelled');
const networkError = () =>
  appError('network', 'Video yüklenemedi. Bağlantını kontrol edip tekrar dene.');

async function signMultipart(input: {
  action: 'mp_init' | 'mp_part' | 'mp_complete' | 'mp_abort' | 'mp_list';
  key: string;
  uploadId?: string;
  partNumber?: number;
}): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke<{ url?: string }>('r2-sign', {
      body: {
        action: input.action,
        key: input.key,
        uploadId: input.uploadId,
        partNumber: input.partNumber,
      },
    });
    if (error || !data?.url) {
      return null;
    }
    return data.url;
  } catch {
    return null;
  }
}

async function sessionFor(key: string): Promise<UploadSession | null> {
  try {
    const raw = await AsyncStorage.getItem(`${SESSION_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as UploadSession) : null;
  } catch {
    return null;
  }
}

async function saveSession(session: UploadSession): Promise<void> {
  try {
    await AsyncStorage.setItem(`${SESSION_PREFIX}${session.key}`, JSON.stringify(session));
  } catch {
    // Oturum saklanamazsa yükleme yine çalışır; sadece yeniden başlatılamaz.
  }
}

async function clearSession(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(`${SESSION_PREFIX}${key}`);
  } catch {
    // en iyi çaba
  }
}

/** Base64 → bayt dizisi (Buffer yok; küçük ve bağımsız kod). */
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

function decodeBase64(value: string): Uint8Array {
  const clean = value.replace(/=+$/, '');
  const length = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(length);
  let index = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = BASE64_LOOKUP[clean.charCodeAt(i)] || 0;
    const b = BASE64_LOOKUP[clean.charCodeAt(i + 1)] || 0;
    const c = BASE64_LOOKUP[clean.charCodeAt(i + 2)] || 0;
    const d = BASE64_LOOKUP[clean.charCodeAt(i + 3)] || 0;
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (index < length) bytes[index++] = (triple >> 16) & 0xff;
    if (index < length) bytes[index++] = (triple >> 8) & 0xff;
    if (index < length) bytes[index++] = triple & 0xff;
  }
  return bytes;
}

/** URI'nin [offset, offset+length) aralığını bayt dizisi olarak okur. */
async function readChunk(uri: string, offset: number, length: number): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    // Web: dosya/blob URI'sinden dilim kopyalanır; tüm dosya belleğe alınmaz.
    const response = await fetch(uri);
    const blob = await response.blob();
    const slice = blob.slice(offset, offset + length);
    return new Uint8Array(await slice.arrayBuffer());
  }
  const fs = await loadLegacyFileSystem();
  if (!fs) {
    throw new Error('fs_unavailable');
  }
  const base64 = await fs.readAsStringAsync(uri, {
    encoding: 'base64',
    position: offset,
    length,
  });
  return decodeBase64(base64);
}

async function withRetry<T>(attempts: number, task: () => Promise<T | null>): Promise<T | null> {
  for (let i = 0; i < attempts; i += 1) {
    const result = await task();
    if (result !== null) {
      return result;
    }
    if (i < attempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, 600 * (i + 1)));
    }
  }
  return null;
}

/** CreateMultipartUpload → uploadId. */
async function initUpload(key: string, contentType: string): Promise<string | null> {
  const url = await signMultipart({ action: 'mp_init', key });
  if (!url) {
    return null;
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
    });
    if (!response.ok) {
      return null;
    }
    const xml = await response.text();
    return xml.match(/<UploadId>([^<]+)<\/UploadId>/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** ListParts → sunucuda hâlâ duran parçalar (resume doğrulaması). */
async function listUploadedParts(
  key: string,
  uploadId: string,
): Promise<Record<number, string> | null> {
  const url = await signMultipart({ action: 'mp_list', key, uploadId });
  if (!url) {
    return null;
  }
  try {
    const response = await fetch(url);
    if (!response.ok) {
      return null;
    }
    const xml = await response.text();
    const parts: Record<number, string> = {};
    for (const part of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
      const body = part[1] ?? '';
      const number = Number(body.match(/<PartNumber>(\d+)<\/PartNumber>/)?.[1]);
      const etag = body.match(/<ETag>"?([^"<]+)"?<\/ETag>/)?.[1];
      if (number && etag) {
        parts[number] = etag;
      }
    }
    return parts;
  } catch {
    return null;
  }
}

async function uploadPart(input: {
  key: string;
  uploadId: string;
  partNumber: number;
  bytes: Uint8Array;
  signal?: AbortSignal;
}): Promise<string | null> {
  const url = await signMultipart({
    action: 'mp_part',
    key: input.key,
    uploadId: input.uploadId,
    partNumber: input.partNumber,
  });
  if (!url || input.signal?.aborted) {
    return null;
  }
  try {
    const response = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: input.bytes as unknown as BodyInit,
      signal: input.signal,
    });
    if (!response.ok) {
      return null;
    }
    return response.headers.get('etag')?.replace(/"/g, '') ?? null;
  } catch {
    return null;
  }
}

async function completeUpload(
  key: string,
  uploadId: string,
  parts: Record<number, string>,
): Promise<boolean> {
  const url = await signMultipart({ action: 'mp_complete', key, uploadId });
  if (!url) {
    return false;
  }
  const body =
    '<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
    Object.keys(parts)
      .map(Number)
      .sort((a, b) => a - b)
      .map(
        (n) =>
          `<Part><PartNumber>${n}</PartNumber><ETag>"${parts[n]}"</ETag></Part>`,
      )
      .join('') +
    '</CompleteMultipartUpload>';
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/xml' },
      body,
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function abortUpload(key: string, uploadId: string): Promise<void> {
  const url = await signMultipart({ action: 'mp_abort', key, uploadId });
  if (!url) {
    return;
  }
  try {
    await fetch(url, { method: 'DELETE' });
  } catch {
    // en iyi çaba
  }
}

export function videoUploadKey(ownerId: string, fileName: string): string {
  const safe = fileName.replace(/[^A-Za-z0-9._-]/g, '-').slice(-80) || 'video.mp4';
  return `${VIDEO_BUCKET}/${ownerId}/r2/${Date.now()}-${safe}`;
}

export async function hasResumableUpload(key: string): Promise<boolean> {
  return (await sessionFor(key)) !== null;
}

/**
 * Yarım kalan multipart oturumunu sunucuda da kapatır ve yerel kaydını siler.
 * Paylaşım merkezinin "İptal Et" akışı bunu çağırır; böylece R2'de açık
 * kalan upload oturumu parçaları kontrolsüz birikmez.
 */
export async function abortResumableUpload(key: string): Promise<void> {
  const session = await sessionFor(key);
  if (!session) {
    return;
  }
  await abortUpload(key, session.uploadId);
  await clearSession(key);
}

/**
 * Videoyu R2'ye yükler. Büyük dosyalarda multipart + resume; küçüklerde
 * mevcut tek PUT yolu. `input.key` verilirse önceki oturumla devam edilir.
 */
export async function uploadLongVideo(input: {
  uri: string;
  contentType: string;
  key: string;
  fileSize?: number | null;
  onProgress?: (progress: VideoUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<Result<VideoUploadResult>> {
  const size = input.fileSize ?? (await localFileSize(input.uri));
  if (!size || size <= 0) {
    return fail(appError('invalid_input', 'Video dosyası okunamadı.'));
  }
  if (input.signal?.aborted) {
    return fail(cancelledError());
  }

  // Küçük dosyada tek PUT daha hızlı ve ucuzdur.
  if (size < MULTIPART_THRESHOLD) {
    const uploaded = await uploadToR2({
      bucket: VIDEO_BUCKET,
      path: input.key.split('/').slice(1).join('/'),
      uri: input.uri,
      contentType: input.contentType,
      onProgress: (ratio) =>
        input.onProgress?.({
          ratio,
          sentBytes: Math.round(size * ratio),
          totalBytes: size,
          bytesPerSecond: null,
        }),
      signal: input.signal,
    });
    if (!uploaded.ok) {
      return fail(uploaded.error);
    }
    return ok({ path: uploaded.data.path, publicUrl: uploaded.data.publicUrl, size });
  }

  // 1) Oturumu aç veya devam ettir.
  let session = await sessionFor(input.key);
  if (session && session.totalSize !== size) {
    // Aynı anahtarla farklı dosya gelmez; kirli oturumu temizle.
    await abortUpload(input.key, session.uploadId);
    await clearSession(input.key);
    session = null;
  }
  if (!session) {
    const uploadId = await initUpload(input.key, input.contentType);
    if (!uploadId) {
      return fail(networkError());
    }
    session = { key: input.key, uploadId, totalSize: size, parts: {}, updatedAt: Date.now() };
    await saveSession(session);
  } else {
    // Sunucuda hâlâ geçerli mi? İptal edilmiş oturumlar sıfırdan açılır.
    const serverParts = await listUploadedParts(input.key, session.uploadId);
    if (serverParts === null) {
      const uploadId = await initUpload(input.key, input.contentType);
      if (!uploadId) {
        return fail(networkError());
      }
      session = { key: input.key, uploadId, totalSize: size, parts: {}, updatedAt: Date.now() };
      await saveSession(session);
    } else {
      session.parts = serverParts;
    }
  }

  // 2) Parçaları sıraya koy: eksik olanlar yüklenir, duranlar atlanır.
  const partCount = Math.ceil(size / PART_SIZE);
  const pending: number[] = [];
  for (let n = 1; n <= partCount; n += 1) {
    if (!session.parts[n]) {
      pending.push(n);
    }
  }

  const sentStart = Object.keys(session.parts).length * PART_SIZE;
  let sentBytes = Math.min(sentStart, size);
  const startedAt = Date.now();
  const report = () => {
    const elapsed = (Date.now() - startedAt) / 1000;
    input.onProgress?.({
      ratio: Math.min(1, sentBytes / size),
      sentBytes,
      totalBytes: size,
      bytesPerSecond: elapsed > 0.5 ? (sentBytes - sentStart) / elapsed : null,
    });
  };
  report();

  let failed = false;
  let cursor = 0;
  const worker = async () => {
    while (!failed && !input.signal?.aborted) {
      const partNumber = pending[cursor];
      cursor += 1;
      if (partNumber === undefined) {
        return;
      }
      const offset = (partNumber - 1) * PART_SIZE;
      const length = Math.min(PART_SIZE, size - offset);
      let bytes: Uint8Array;
      try {
        bytes = await readChunk(input.uri, offset, length);
      } catch {
        failed = true;
        return;
      }
      const etag = await withRetry(PART_RETRIES, () =>
        uploadPart({
          key: input.key,
          uploadId: session!.uploadId,
          partNumber,
          bytes,
          signal: input.signal,
        }),
      );
      if (!etag) {
        failed = true;
        return;
      }
      session!.parts[partNumber] = etag;
      session!.updatedAt = Date.now();
      sentBytes += length;
      report();
      // Her parça sonrası oturumu sakla: çökmede en fazla bir parça kaybolur.
      await saveSession(session!);
    }
  };

  await Promise.all(Array.from({ length: PARALLEL_PARTS }, () => worker()));

  if (input.signal?.aborted) {
    return fail(cancelledError());
  }
  if (failed) {
    // Oturum saklı kalır: kullanıcı "tekrar dene" dediğinde yalnızca eksik
    // parçalar gider.
    return fail(networkError());
  }

  // 3) Multipart'ı tamamla.
  const done = await completeUpload(input.key, session.uploadId, session.parts);
  if (!done) {
    return fail(networkError());
  }
  await clearSession(input.key);

  return ok({
    path: input.key.split('/').slice(1).join('/'),
    publicUrl: r2PublicUrl(VIDEO_BUCKET, input.key.split('/').slice(1).join('/')) ?? '',
    size,
  });
}
