import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useScreenActive } from '@/hooks/use-screen-active';
import { useAuthStore } from '@/stores/auth-store';
import { unwrap } from '@/utils/result';

import { fetchKonseyMembers, subscribeKonsey } from '../services/konsey-service';
import { syncKonseySpeakers } from '../session/konsey-session';
import type { KonseyMember } from '../types';

export const konseyQueryKeys = {
  members: ['konsey', 'members'] as const,
};

/** Yüksek üye sayısında invalidation selini keser (üye katılma/ayrılma
    yağmurunda en fazla ~1.2 sn'de bir tazeleme). */
const INVALIDATE_MIN_MS = 1200;

/**
 * Görünüm sıralaması — istemcide tek seferlik O(n log n) (≤500 satır):
 *  1. Kendi avatarın sabit, her zaman en başta.
 *  2. Konuşanlar: EN SON söz alan en başa (floor_granted_at azalan).
 *  3. Diğerleri katılım sırasıyla; baygın üyeler sona düşer.
 */
function sortKonseyMembers(list: KonseyMember[], selfId: string | null): KonseyMember[] {
  return [...list].sort((a, b) => {
    if (a.user_id === selfId) {
      return -1;
    }
    if (b.user_id === selfId) {
      return 1;
    }
    if (a.speaking !== b.speaking) {
      return a.speaking ? -1 : 1;
    }
    if (a.speaking && b.speaking) {
      return (b.floor_granted_at ?? '').localeCompare(a.floor_granted_at ?? '');
    }
    if ((a.active ?? true) !== (b.active ?? true)) {
      return (a.active ?? true) ? -1 : 1;
    }
    return a.joined_at.localeCompare(b.joined_at);
  });
}

/**
 * Canlı KONSEY üye listesi + konuşan durumu. `konsey_members` ve
 * `konsey_floor` tablolarındaki realtime değişimlerde (debounce'lu)
 * tazelenir. Birincil konuşmacı değişimi ses yöneticisine yansıtılır:
 * ilk söz alan tam ses, diğerleri kısık (ducking) duyulur.
 */
export function useKonseyMembers() {
  const queryClient = useQueryClient();
  const uid = useAuthStore((state) => state.session?.user?.id ?? null);
  // Ekran arkasındayken gelen realtime olayları anında invalidate etmek
  // yerine işaretlenir; odak dönüşünde tek istekle liste tazelenir.
  // Böylece görünmeyen sekmede arka arkaya refetch + render yapılmaz.
  const active = useScreenActive();
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const missedRef = useRef(false);
  const query = useQuery({
    queryKey: konseyQueryKeys.members,
    queryFn: () => unwrap(fetchKonseyMembers()),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!active || !missedRef.current) {
      return;
    }
    missedRef.current = false;
    void queryClient.invalidateQueries({ queryKey: konseyQueryKeys.members });
  }, [active, queryClient]);

  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      last = Date.now();
      void queryClient.invalidateQueries({ queryKey: konseyQueryKeys.members });
    };
    return subscribeKonsey(() => {
      if (!activeRef.current) {
        missedRef.current = true;
        return;
      }
      const wait = INVALIDATE_MIN_MS - (Date.now() - last);
      if (wait <= 0) {
        fire();
        return;
      }
      if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          fire();
        }, wait);
      }
    });
  }, [queryClient]);

  // Ducking: söz haritası oturum katmanında realtime `konsey_floor`
  // olaylarıyla tutulur; üye listesi her tazelendiğinde sunucu gerçeği
  // (canlılık AND'lenmiş `speaking`) haritayı uzlaştırır — baygın üyenin
  // arta kalan satırı ya da kaçan silme olayı kalıcı hata bırakmaz.
  useEffect(() => {
    syncKonseySpeakers(query.data);
  }, [query.data]);

  // Sıralama: kendi avatarın sabit başta; en son konuşan başa geçer.
  const data = useMemo(() => sortKonseyMembers(query.data ?? [], uid), [query.data, uid]);

  return { ...query, data };
}

export type KonseySpeakStat = {
  /** Bu oturumda kaç kez söz aldı (basılı tut & konuş turu). */
  turns: number;
  /** Son sözün verilme zamanı (ISO). */
  lastTurnAt: string;
};

/**
 * Oturum-içi konuşma istatistikleri: üye listesi her tazelendiğinde
 * konuşan üyeler işlenir; yeni `floor_granted_at` yeni bir tur sayılır.
 * "Son konuşanlar" ve "en çok konuşanlar" sekmeleri buradan beslenir —
 * istatistikler istemcide tutulur, oturum kapanınca sıfırlanır.
 *
 * Güncelleme idempotenttir (aynı grant iki kez sayılmaz) ve değişiklik
 * yoksa aynı Map döner — gereksiz render tetiklemez.
 */
export function useKonseySpeakStats(
  members: KonseyMember[] | undefined,
): Map<string, KonseySpeakStat> {
  const [stats, setStats] = useState(() => new Map<string, KonseySpeakStat>());
  const [seen, setSeen] = useState(members);
  // Türetilmiş durum: üye listesi değiştiğinde aynı render turunda
  // güncellenir — ayrı bir effect + ikinci render gerekmez.
  if (members !== seen) {
    setSeen(members);
    setStats((prev) => {
      let next: Map<string, KonseySpeakStat> | null = null;
      for (const member of members ?? []) {
        if (!member.speaking || !member.floor_granted_at) {
          continue;
        }
        const prevStat = (next ?? prev).get(member.user_id);
        if (prevStat?.lastTurnAt === member.floor_granted_at) {
          continue;
        }
        if (!next) {
          next = new Map(prev);
        }
        next.set(member.user_id, {
          turns: (prevStat?.turns ?? 0) + 1,
          lastTurnAt: member.floor_granted_at,
        });
      }
      return next ?? prev;
    });
  }
  return stats;
}
