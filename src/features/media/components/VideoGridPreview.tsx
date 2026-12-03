import { useEvent } from 'expo';
import { useIsFocused } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AppState,
  Dimensions,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { perf } from '@/perf';

/** Hücre önizlemesi: oynatma gerçekten başladıktan sonra bu kadar sürer;
    sonra oynatıcı sökülüp kapak karesine dönülür (TikTok tarzı kısa canlılık). */
const PREVIEW_MS = 4200;
/** Aynı anda çalışan önizleme üst sınırı — ağ/kod çözücü patlamasını önler. */
const MAX_ACTIVE = 2;
/** Otomatik önizleme toplam kota: ızgarada yalnızca ilk iki video oynar,
    kalan hücreler kapak karesiyle kalır. Ekran kapanınca sayaç sıfırlanır. */
const MAX_TOTAL_PREVIEWS = 2;
/** Görünürlük tarama aralığı; kaydırınca görünen yeni hücreler sırayla ısınır. */
const SCAN_MS = 800;
/** Oynatıcı kuruldu ama kaynak hiç açılmadıysa slot sonsuza kilitli kalmasın. */
const MAX_HOLD_MS = 9000;

type PreviewEntry = {
  id: number;
  measure: () => Promise<{ y: number; height: number } | null>;
  grant: () => void;
  pending: boolean;
};

const entries = new Map<number, PreviewEntry>();
let nextId = 1;
let active = 0;
let grantedTotal = 0;
let scanTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleScan(delay = SCAN_MS) {
  if (scanTimer) {
    return;
  }
  scanTimer = setTimeout(() => {
    scanTimer = null;
    void scan();
  }, delay);
}

/**
 * Kayıtlı hücreleri pencereye göre ölçer; görünür olanlara boş slot
 * verdikçe `grant` çağrılır. Hücre tek seferlik önizlenir, sonra kuyruktan
 * düşer — ızgara sanallaştırılmadığı için kaydırma sonrası kalan hücreler
 * de sonraki taramalarda sırayla yakalanır.
 */
async function scan() {
  if (entries.size === 0 || active >= MAX_ACTIVE || grantedTotal >= MAX_TOTAL_PREVIEWS) {
    // Kota dolunca taramayı durdur: kalan hücreler zaten önizlenmeyecek,
    // boşa ölçüm yapmaya gerek yok.
    if (entries.size > 0 && grantedTotal < MAX_TOTAL_PREVIEWS) {
      scheduleScan();
    }
    return;
  }
  const windowHeight = Dimensions.get('window').height;
  // Ölçümler paralel atılır; slot dağıtımı ızgara sırasında kalır.
  const candidates = [...entries.values()].filter((entry) => !entry.pending);
  for (const entry of candidates) {
    entry.pending = true;
  }
  const rects = await Promise.all(candidates.map((entry) => entry.measure()));
  for (let i = 0; i < candidates.length; i += 1) {
    const entry = candidates[i]!;
    if (!entries.has(entry.id)) {
      continue;
    }
    entry.pending = false;
    if (active >= MAX_ACTIVE || grantedTotal >= MAX_TOTAL_PREVIEWS) {
      continue;
    }
    const rect = rects[i] ?? null;
    const visible =
      rect !== null && rect.height > 0 && rect.y < windowHeight && rect.y + rect.height > 0;
    if (visible) {
      entries.delete(entry.id);
      active += 1;
      grantedTotal += 1;
      entry.grant();
    }
  }
  if (entries.size > 0 && grantedTotal < MAX_TOTAL_PREVIEWS) {
    scheduleScan();
  }
}

function releaseSlot() {
  active = Math.max(0, active - 1);
  // Izgara tamamen söküldüyse (ekrandan çıkıldı) kota yeniden dolar.
  if (entries.size === 0) {
    grantedTotal = 0;
  }
  // Boşalan slotu beklemeden sıradaki görünür hücreye ver.
  if (entries.size > 0) {
    scheduleScan(0);
  }
}

function measureView(node: ComponentRef<typeof View> | null) {
  return new Promise<{ y: number; height: number } | null>((resolve) => {
    if (!node) {
      resolve(null);
      return;
    }
    // Ayrılmış/sökülmüş düğümde geri çağrı gelmeyebilir; tarama takılmasın.
    const timer = setTimeout(() => resolve(null), 400);
    node.measureInWindow((_x, y, _width, height) => {
      clearTimeout(timer);
      resolve({ y, height });
    });
  });
}

/**
 * Izgara hücresi için sessiz kısa video önizlemesi.
 *
 * `children` kapak katmanıdır (thumbnail/kapak görseli) ve her zaman
 * altta çizilir; slot verilince üstüne sessiz oynatıcı bindirilir,
 * ~1,8 sn oynadıktan sonra sökülür. Dokunuşlar üst bileşene geçer
 * (`pointerEvents="none"`).
 *
 * Kaynak kullanımı sınırlıdır: aynı anda en fazla MAX_ACTIVE oynatıcı
 * kurulur, hücre görünüme girmeden istek atılmaz ve ekran odak
 * kaybedince/arka plana düşünce önizleme sonlanır.
 */
export function VideoGridPreview({
  videoUri,
  children,
  style,
}: {
  videoUri: string | null;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const hostRef = useRef<ComponentRef<typeof View>>(null);
  const focused = useIsFocused();
  const [granted, setGranted] = useState(false);
  const holdsSlot = useRef(false);

  const release = useCallback(() => {
    if (holdsSlot.current) {
      holdsSlot.current = false;
      releaseSlot();
    }
    setGranted(false);
  }, []);

  useEffect(() => {
    if (!videoUri || !focused) {
      return;
    }
    const id = nextId++;
    entries.set(id, {
      id,
      pending: false,
      measure: () => measureView(hostRef.current),
      grant: () => {
        holdsSlot.current = true;
        setGranted(true);
      },
    });
    // İlk tarama ekran yerleşimini beklesin; açılışı bloklamaz.
    scheduleScan(350);
    return () => {
      entries.delete(id);
      // Izgaradaki son hücre de söküldüyse (ekrandan çıkıldı) kota sıfırlanır.
      if (entries.size === 0) {
        grantedTotal = 0;
      }
    };
  }, [videoUri, focused]);

  // Detay/üst ekran açılınca görünmeyen önizleme arka planda çalmasın.
  // Effect yerine render'da karşılaştırma (FeedVideoSurface'deki
  // live/prevState deseni); slot iadesi PreviewPlayer'ın sökülme
  // temizliğinde finish() üzerinden yapılır.
  const [prevFocused, setPrevFocused] = useState(focused);
  if (focused !== prevFocused) {
    setPrevFocused(focused);
    if (!focused && granted) {
      setGranted(false);
    }
  }

  useEffect(() => release, [release]);

  return (
    <View ref={hostRef} collapsable={false} style={style} pointerEvents="none">
      {children}
      {granted && videoUri ? <PreviewPlayer uri={videoUri} onDone={release} /> : null}
    </View>
  );
}

function PreviewPlayer({ uri, onDone }: { uri: string; onDone: () => void }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.muted = true;
    instance.loop = false;
    // Reels ile aynı küçük tampon: ilk kare hızlı gelir, bant israfı olmaz.
    instance.bufferOptions = perf.reelBuffer;
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const finished = useRef(false);

  const finish = useCallback(() => {
    if (finished.current) {
      return;
    }
    finished.current = true;
    try {
      player.pause();
    } catch {
      // Oynatıcı serbest bırakılmış olabilir.
    }
    onDone();
  }, [player, onDone]);

  useEffect(() => {
    try {
      player.play();
    } catch {
      finish();
    }
  }, [player, finish]);

  // Kronometre gerçek oynatma başlayınca işler: tamponlama süresi
  // önizleme hakkından düşmez, hücre her durumda ~1,8 sn canlı kalır.
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    const timer = setTimeout(finish, PREVIEW_MS);
    return () => clearTimeout(timer);
  }, [isPlaying, finish]);

  useEffect(() => {
    const timer = setTimeout(finish, MAX_HOLD_MS);
    return () => clearTimeout(timer);
  }, [finish]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        finish();
      }
    });
    return () => sub.remove();
  }, [finish]);

  // Sökülme = önizleme sonu: finish idempotent, slotu iade eder.
  useEffect(() => finish, [finish]);

  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
      allowsPictureInPicture={false}
      surfaceType="textureView"
      pointerEvents="none"
    />
  );
}
