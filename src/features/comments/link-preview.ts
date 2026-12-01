import { useQuery } from '@tanstack/react-query';

import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, unwrap, type Result } from '@/utils/result';

import { tokenizeComment } from './links';

export type LinkPreview = {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  domain: string;
};

type LinkPreviewResponse = { ok?: boolean; preview?: LinkPreview; error?: string };

/** Yorum metnindeki ilk tıklanabilir bağlantıyı döndürür; yoksa null. */
export function firstLinkHref(body: string): string | null {
  for (const token of tokenizeComment(body)) {
    if (token.type === 'link') {
      return token.href;
    }
  }
  return null;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * `link-preview` edge function'ı sayfanın Open Graph verisini çeker.
 * Hata durumunda da domain kartı gösterilebilsin diye çağıran taraf
 * `hostOf` ile geri dönüş üretir.
 */
export async function fetchLinkPreview(url: string): Promise<Result<LinkPreview>> {
  let response: { data: LinkPreviewResponse | null; error: unknown };
  try {
    response = await supabase.functions.invoke<LinkPreviewResponse>('link-preview', {
      body: { url },
    });
  } catch {
    return fail(appError('network'));
  }

  const { data, error } = response;
  if (error || !data?.preview) {
    return fail(appError('unknown'));
  }
  return ok(data.preview);
}

/**
 * Bağlantı önizlemesi; aynı adres yorumlar arasında paylaşılır, uzun süre
 * bayatlamaz çünkü önizleme içeriği seyrek değişir.
 */
export function useLinkPreview(url: string | null) {
  return useQuery({
    queryKey: ['link-preview', url],
    queryFn: () => unwrap(fetchLinkPreview(url as string)),
    enabled: Boolean(url),
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
  });
}
