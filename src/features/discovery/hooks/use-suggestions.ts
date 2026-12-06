import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

import { useScreenActive } from '@/hooks/use-screen-active';
import { isNewMember } from '@/utils/date';
import { unwrap } from '@/utils/result';

import {
  fetchPeopleSuggestions,
  fetchTanisCandidates,
  suggestionsQueryKeys,
} from '../services/suggestions-service';

/** Sunucunun döndürdüğü aday havuzu; kart 10 kişilik karıştırılmış alt kümeyi gösterir. */
const POOL_SIZE = 40;
const PAGE_SIZE = 10;

/**
 * "Seni tanıyabilecekler" listesi: sunucu ortak arkadaş skoruna göre sıralanmış
 * bir havuz döndürür; istemci her gösterimde farklı 10 kişi seçmek için
 * havuzu karıştırır. `reshuffle` kart başlığındaki "farklı öneriler"
 * düğmesinden çağrılır.
 */
export function useSuggestedPeople() {
  // Akış sekmesi arkasındayken dakikalık yoklama boşa istek ve render
  // üretmesin; odak dönüşünde ilk tetikte sorgu zaten bayat sayılır.
  const active = useScreenActive();
  const query = useQuery({
    queryKey: suggestionsQueryKeys.list(),
    queryFn: () => unwrap(fetchPeopleSuggestions(POOL_SIZE)),
    staleTime: 5 * 60_000,
    // Kart "canlı" davranır: havuz dakikada bir tazelenir, yeni katılanlar
    // ve ortak-arkadaş değişimleri kullanıcı beklemeden görünür.
    refetchInterval: active ? 60_000 : false,
  });

  const [seed, setSeed] = useState(1);
  const reshuffle = useCallback(() => setSeed((value) => value + 1), []);

  const people = useMemo(() => {
    const pool = query.data ?? [];
    if (pool.length <= PAGE_SIZE) {
      return pool;
    }
    // Deterministik karıştırma: aynı havuz + aynı seed aynı sırayı verir;
    // memo bağımlılıkları sayesinde gereksiz yeniden karıştırma olmaz.
    const copy = [...pool];
    let state = seed >>> 0 || 1;
    for (let i = copy.length - 1; i > 0; i -= 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const j = state % (i + 1);
      const tmp = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = tmp;
    }
    // Yeni üyeler (son 1 hafta) her zaman başa geçer; karışık sıra korunur.
    const fresh = copy.filter((p) => isNewMember(p.created_at));
    const rest = copy.filter((p) => !isNewMember(p.created_at));
    return [...fresh, ...rest].slice(0, PAGE_SIZE);
  }, [query.data, seed]);

  return {
    people,
    reshuffle,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}

/**
 * Tanış sayfası aday listesi: seçilen "aranan cinsiyet" ile sunucuda
 * filtrelenir (tanis_candidates RPC). `enabled` false iken istek atılmaz
 * (kullanıcı cinsiyetini henüz belirtmediyse kurulum kartı gösterilir).
 */
export function useTanisCandidates(gender: 'female' | 'male' | 'any', enabled: boolean) {
  return useQuery({
    queryKey: suggestionsQueryKeys.tanis(gender),
    queryFn: () => unwrap(fetchTanisCandidates(gender)),
    enabled,
    staleTime: 5 * 60_000,
  });
}
