import { useCallback, useMemo, useState } from 'react';
import type { ListViewToken } from 'react-native';

/**
 * FlatList görünürlüğü → görünür öğe kimlikleri.
 *
 * Video caps'ler yalnızca ekrandayken oynar (ürün kararı): listeye
 * `viewabilityConfig` + `onViewableItemsChanged` bağlanır, kartlara
 * `visible.has(item.id)` `active` olarak verilir.
 */
export function useVisibleIds<T extends { id: string }>(opts?: {
  /** Öğenin yüzde kaçı görününce "aktif" sayılsın (varsayılan 60). */
  threshold?: number;
  /** Aktifleşmeden önce görünür kalma süresi ms (varsayılan 120). */
  minimumViewTime?: number;
}) {
  const threshold = opts?.threshold ?? 60;
  const minimumViewTime = opts?.minimumViewTime ?? 120;
  const [visible, setVisible] = useState<ReadonlySet<string>>(() => new Set());

  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ListViewToken[] }) => {
      setVisible((prev) => {
        const next = new Set<string>();
        for (const token of viewableItems) {
          const item = token.item as T | undefined;
          if (item?.id) {
            next.add(item.id);
          }
        }
        if (next.size === prev.size && [...next].every((id) => prev.has(id))) {
          return prev;
        }
        return next;
      });
    },
    [],
  );

  const viewabilityConfig = useMemo(
    () => ({
      // Kartın belirli bir kısmı görünmeden oynatma başlamaz; kenardaki
      // yarı görünür caps'ler şerit geçişlerinde oynat/duraklat yapmaz.
      itemVisiblePercentThreshold: threshold,
      minimumViewTime,
    }),
    [threshold, minimumViewTime],
  );

  return { visible, onViewableItemsChanged, viewabilityConfig };
}
