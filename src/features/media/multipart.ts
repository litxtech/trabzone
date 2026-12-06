import { supabase } from '@/services/supabase/client';

import { loadLegacyFileSystem, type LegacyFileSystem } from './local-file';

/**
 * S3 multipart yükleme yardımcıları (ortak).
 *
 * `r2-sign` edge function'ı `mp_*` eylemlerini imzalar; parça gövdeleri
 * imzalı PUT adreslerine doğrudan gider, function durum tutmaz.
 *
 * İki kullanıcı:
 * - `uploadToR2` (r2-service): eşik üstü dosyalarda tek atımlık paralel
 *   parça yükleme — tek TCP akışının doyuramadığı bağlantılarda hız.
 * - `uploadLongVideo` (features/videos): aynı primitifler + AsyncStorage
 *   oturumuyla kaldığı yerden devam (resumable) akışı.
 */
export const MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024;
export const MULTIPART_PART_BYTES = 8 * 1024 * 1024;
/** Parça sayısı üst sınırı; aşılınca parça boyutu büyütülür. */
const MULTIPART_MAX_PARTS = 96;
/** Eşzamanlı parça gövdesi; parça başına ~8 MB bellek tutar. */
export const MULTIPART_PARALLEL = 4;
const PART_RETRIES = 3;

export type MultipartAction = 'mp_init' | 'mp_part' | 'mp_complete' | 'mp_abort' | 'mp_list';

export async function signMultipart(input: {
  action: MultipartAction;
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

/** Base64 → bayt dizisi (Buffer yok; küçük ve bağımsız kod). */
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

export function decodeBase64(value: string): Uint8Array {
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
export async function readChunk(
  uri: string,
  offset: number,
  length: number,
  fs: LegacyFileSystem | null,
  webBlob: Blob | null,
): Promise<Uint8Array> {
  if (webBlob) {
    const slice = webBlob.slice(offset, offset + length);
    return new Uint8Array(await slice.arrayBuffer());
  }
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

export async function withRetry<T>(
  attempts: number,
  task: () => Promise<T | null>,
): Promise<T | null> {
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
export async function initMultipartUpload(
  key: string,
  contentType: string,
): Promise<string | null> {
  const url = await signMultipart({ action: 'mp_init', key });
  if (!url) {
    return null;
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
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
export async function listUploadedParts(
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

export async function uploadMultipartPart(input: {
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

export async function completeMultipartUpload(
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
      .map((n) => `<Part><PartNumber>${n}</PartNumber><ETag>"${parts[n]}"</ETag></Part>`)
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

export async function abortMultipartUpload(key: string, uploadId: string): Promise<void> {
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

export type MultipartOutcome = 'done' | 'failed' | 'cancelled';

/**
 * Tek atımlık (oturum kaydı tutmayan) paralel multipart yükleme.
 *
 * Parçalar worker havuzuyla paralel gider; her parça bağımsız yeniden
 * denenir. Başarısızlıkta veya iptalde açık kalan upload oturumu sunucuda
 * kapatılır. `false`/`'failed'` dönüşünde çağıran tek PUT yoluna düşebilir.
 */
export async function uploadFileMultipart(input: {
  key: string;
  uri: string;
  contentType: string;
  size: number;
  fs: LegacyFileSystem | null;
  webBlob: Blob | null;
  signal?: AbortSignal;
  onProgress?: (ratio: number) => void;
}): Promise<MultipartOutcome> {
  const uploadId = await initMultipartUpload(input.key, input.contentType);
  if (!uploadId) {
    return 'failed';
  }
  if (input.signal?.aborted) {
    void abortMultipartUpload(input.key, uploadId);
    return 'cancelled';
  }

  const partSize = Math.max(
    MULTIPART_PART_BYTES,
    Math.ceil(input.size / MULTIPART_MAX_PARTS),
  );
  const totalParts = Math.ceil(input.size / partSize);
  const parts: Record<number, string> = {};
  let cursor = 0;
  let sentBytes = 0;
  let broken = false;

  const worker = async (): Promise<void> => {
    while (!broken && !input.signal?.aborted) {
      const partNumber = cursor + 1;
      cursor += 1;
      if (partNumber > totalParts) {
        return;
      }
      const offset = (partNumber - 1) * partSize;
      const length = Math.min(partSize, input.size - offset);
      let bytes: Uint8Array;
      try {
        bytes = await readChunk(input.uri, offset, length, input.fs, input.webBlob);
      } catch {
        broken = true;
        return;
      }
      const etag = await withRetry(PART_RETRIES, () =>
        uploadMultipartPart({
          key: input.key,
          uploadId,
          partNumber,
          bytes,
          signal: input.signal,
        }),
      );
      if (!etag) {
        broken = true;
        return;
      }
      parts[partNumber] = etag;
      sentBytes += length;
      input.onProgress?.(Math.min(1, sentBytes / input.size));
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(MULTIPART_PARALLEL, totalParts) }, () => worker()),
  );

  if (input.signal?.aborted) {
    void abortMultipartUpload(input.key, uploadId);
    return 'cancelled';
  }

  const done =
    !broken && (await completeMultipartUpload(input.key, uploadId, parts));
  if (!done) {
    void abortMultipartUpload(input.key, uploadId);
    return 'failed';
  }
  return 'done';
}

/** Parça dilimleme için fs veya blob kaynağı; çağıran bir kez çözümler. */
export async function openChunkSource(uri: string): Promise<{
  fs: LegacyFileSystem | null;
  webBlob: Blob | null;
}> {
  const fs = await loadLegacyFileSystem();
  if (fs) {
    return { fs, webBlob: null };
  }
  try {
    const response = await fetch(uri);
    return { fs: null, webBlob: await response.blob() };
  } catch {
    return { fs: null, webBlob: null };
  }
}
