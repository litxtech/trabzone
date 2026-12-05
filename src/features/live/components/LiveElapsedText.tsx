import { memo, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { AppText } from '@/components/ui';
import { useScreenActive } from '@/hooks/use-screen-active';

function formatElapsed(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Canlı yayının başlangıcından bu yana geçen süreyi TikTok'taki gibi
 * gösterir (SS:DD veya SS:DD:SS). Kendi state'iyle tikler; parent
 * ekranın her saniye yeniden render olmasını engellemek için memo'lu.
 */
export const LiveElapsedText = memo(function LiveElapsedText({
  startedAt,
  color = '#FFFFFF',
}: {
  startedAt?: string | null;
  color?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  // Ekran arkasındayken saniyelik tik boşa çalışmasın; dönüşte tek
  // render'da güncel süreyle devam eder.
  const screenActive = useScreenActive();

  useEffect(() => {
    if (!screenActive) {
      return;
    }
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [screenActive]);

  const start = startedAt ? new Date(startedAt).getTime() : NaN;
  if (!startedAt || Number.isNaN(start)) {
    return null;
  }

  return (
    <AppText variant="caption" color={color} style={styles.text}>
      {formatElapsed((now - start) / 1000)}
    </AppText>
  );
});

const styles = StyleSheet.create({
  text: { fontVariant: ['tabular-nums'] },
});
