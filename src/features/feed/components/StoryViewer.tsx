import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Easing,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, IconButton } from '@/components/ui';
import { publicMediaUrl, removeMedia } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { profileShareLink } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

import { useDeleteStory, useMarkStoryViewed } from '../hooks/use-stories';
import type { StoryGroup } from '../services/stories-service';
import { StoryViewersSheet } from './StoryViewersSheet';
import { useCanModerate } from '@/features/moderation/hooks/use-moderation';
import { ModerationSheet } from '@/features/moderation/components/ModerationSheet';
import type { ModerationTarget } from '@/features/moderation/types';

const IMAGE_DURATION = 5000;

// Üst çubuk yüksekliği: 6 (üst boşluk) + 9 (ilerleme çubuğu) + 10 (gap) +
// 44 (buton yüksekliği) = 69. 6px'lik hitSlop payıyla birlikte 80'e yuvarlanır.
// Dokunma alanları bu sınırın ALTINDAN başlamalı; aksi halde silme/kapat
// butonlarının üzerine binip dokunuşları yutuyorlar.
const HEADER_OFFSET = 80;

export function StoryViewer({
  group,
  groups,
  startIndex,
  measureAvatar,
  onOpenProfile,
  onClose,
}: {
  group: StoryGroup | null;
  /** Ray sırasındaki tüm hikâye grupları — Instagram'daki gibi gruplar
      arası kesintisiz gezinme için. Verilmezse yalnızca `group` izlenir. */
  groups?: StoryGroup[];
  startIndex: number;
  /** Yazarın raydaki avatar konumunu ölçer — kapanışta hikâye bu noktaya
      küçülerek uçar (Instagram davranışı). Ölçüm başarısızsa null. */
  measureAvatar?: (
    authorId: string,
  ) => Promise<{ x: number; y: number; width: number; height: number } | null>;
  /** Üst çubuktaki avatar+isim alanına dokununca çağrılır; profil
      ekranına geçişi parent yönetir (kapanış + geri dönüşte devam). */
  onOpenProfile?: (group: StoryGroup, index: number) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  // Sağa kaydır-kapat: parmakla taşınan katman + solarak kaybolan zemin.
  // Feed videosundaki overlay ile aynı davranış.
  const [dragX] = useState(() => new Animated.Value(0));
  // Aşağı kaydır-kapat: katman parmağı takip eder, eşik aşılınca tamamlanır.
  const [dragY] = useState(() => new Animated.Value(0));
  // Sürükleme sırasında hafifçe küçülme — bırakınca yönüne savrular.
  const [dragScale] = useState(() => new Animated.Value(1));
  // Kapanış solması: avatar'a uçuş sırasında içerik+zemin birlikte solar.
  const [dismissFade] = useState(() => new Animated.Value(1));
  // Kapanış animasyonu sırasında ikinci bir close() tetiklenmesin.
  const closingRef = useRef(false);
  const panMode = useRef<'horizontal' | 'vertical' | null>(null);
  // Dikey sürükleme öncesi duraklatma durumu; jest bitince geri yüklenir.
  const dragHold = useRef<boolean | null>(null);
  const backdropOpacity = useMemo(
    () =>
      Animated.multiply(
        Animated.multiply(
          dragX.interpolate({
            inputRange: [0, winW * 0.6],
            outputRange: [1, 0],
            extrapolate: 'clamp',
          }),
          dragY.interpolate({
            inputRange: [0, winH * 0.6],
            outputRange: [1, 0],
            extrapolate: 'clamp',
          }),
        ),
        dismissFade,
      ),
    [dismissFade, dragX, dragY, winW, winH],
  );
  const [index, setIndex] = useState(startIndex);
  const [progress, setProgress] = useState(0);
  const [showViewers, setShowViewers] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [modTarget, setModTarget] = useState<ModerationTarget | null>(null);
  const canModerate = useCanModerate();
  // Sheet/menü açıkken hikâye ilerlemesi duraklar; kapanınca kaldığı
  // yerden devam eder (Instagram davranışı).
  const overlayOpen = showViewers || menuOpen;
  // Basılı tut: hikâye ilerlemesi ve video beklemeye alınır. `pausedRef`
  // olay dinleyicileri ve PanResponder'dan senkron okunur.
  const [paused, setPausedState] = useState(false);
  const pausedRef = useRef(false);
  const applyPaused = useCallback((value: boolean) => {
    pausedRef.current = value;
    setPausedState(value);
  }, []);
  // Basılı tut sırasında gelen hızlı dokunuş hikâyeyi atlatmasın.
  const longPressRef = useRef(false);
  const startPause = useCallback(() => {
    longPressRef.current = true;
    applyPaused(true);
  }, [applyPaused]);
  const endPause = useCallback(() => {
    applyPaused(false);
    // Basış iptal edilirse (parmak alandan çıkarsa) onPress hiç tetiklenmez;
    // bayrak takılı kalıp sonraki dokunuşu yutmasın diye bir sonraki tick'te
    // sıfırlanır. onPress senkron çalıştığı için normal akışta önce o tüketir.
    setTimeout(() => {
      longPressRef.current = false;
    }, 0);
  }, [applyPaused]);
  const consumeLongPress = useCallback(() => {
    if (!longPressRef.current) {
      return false;
    }
    longPressRef.current = false;
    return true;
  }, []);
  // Olay dinleyicileri (statusChange/sourceChange) render dışında çalışır;
  // güncel overlay durumunu ref üzerinden okurlar ki sheet açıkken gelen
  // bir "readyToPlay" sinyali videoyu yanlışlıkla tekrar başlatmasın.
  const overlayRef = useRef(overlayOpen);
  useEffect(() => {
    overlayRef.current = overlayOpen;
  }, [overlayOpen]);
  // Instagram davranışı: hikâyeler kullanıcıdan kullanıcıya kesintisiz
  // akar; bir grubun son hikâyesinden sonra komşu gruba geçilir, yalnızca
  // tüm akışın sonunda kapanılır. `groups` ray sırasıyla gelir.
  const orderedGroups = useMemo(() => {
    const source = groups && groups.length > 0 ? groups : group ? [group] : [];
    return source.filter((entry) => entry.items.length > 0);
  }, [groups, group]);

  // Silinen hikâyeler yerelde de düşülür: sorgu yenilenene kadar izleyici
  // eski kareyi oynatmaya ve ilerleme çubuğunda göstermeye devam ediyordu.
  const [removedIds, setRemovedIds] = useState<Set<string>>(() => new Set());
  const markViewed = useMarkStoryViewed();
  const deleteStory = useDeleteStory();

  const navGroups = useMemo(
    () =>
      orderedGroups
        .map((entry) => ({
          group: entry,
          items: entry.items.filter((item) => !removedIds.has(item.id)),
        }))
        .filter((entry) => entry.items.length > 0),
    [orderedGroups, removedIds],
  );

  // Aktif grup author_id ile izlenir: listede sıralama değişse bile
  // doğru kişide kalır.
  const [authorId, setAuthorId] = useState<string | null>(group?.author_id ?? null);
  const authorIdRef = useRef(authorId);
  const navRef = useRef(navGroups);
  useEffect(() => {
    authorIdRef.current = authorId;
  }, [authorId]);
  useEffect(() => {
    navRef.current = navGroups;
  }, [navGroups]);

  const foundIndex = navGroups.findIndex((entry) => entry.group.author_id === authorId);
  // Açılan grup listede yoksa (eski önbellek vb.) yanlış kişiye atlamak
  // yerine prop'taki gruba düş.
  const activeGroup = foundIndex >= 0 ? navGroups[foundIndex]!.group : (group ?? null);
  const items =
    foundIndex >= 0
      ? navGroups[foundIndex]!.items
      : (group?.items ?? []).filter((item) => !removedIds.has(item.id));
  const active = items[index];
  const isVideo = active?.media_type === 'video';
  const mediaUri = active ? publicMediaUrl('stories', active.media_path) : null;
  const avatarUrl = mediaPublicUrl('avatar', activeGroup?.avatar_path ?? null);
  const name = activeGroup
    ? `${activeGroup.first_name ?? ''} ${activeGroup.last_name ?? ''}`.trim() ||
      activeGroup.username
    : '';

  // Yukarı kaydırma jesti: yalnızca kendi hikâyede görüntüleyenler
  // listesini açar (story_viewers RPC'si yalnızca yazara açık). PanResponder
  // hareket eşiğini geçince kök görünümü responder yapar; kısa dokunuşlar
  // alttaki önceki/sonraki Pressable'lara olduğu gibi ulaşır.
  const isMe = activeGroup?.is_me ?? false;

  const onShare = useCallback(async () => {
    if (!activeGroup) {
      return;
    }
    haptics.tap();
    const handle = activeGroup.username ? `@${activeGroup.username}` : name;
    const link = activeGroup.username ? profileShareLink(activeGroup.username) : undefined;
    await shareContent({
      title: 'Trabzone Hikâyesi',
      message: `${handle} Trabzone'da bir hikâye paylaştı.${link ? `\n\n${link}` : ''}`,
      url: link,
    }).catch(() => {
      // Paylaşım penceresi kapatılırsa sessizce geç.
    });
  }, [activeGroup, name]);

  const player = useVideoPlayer(isVideo ? mediaUri : null, (instance) => {
    instance.loop = false;
    instance.muted = false;
    instance.timeUpdateEventInterval = 0.1;
  });

  // Kapanis ve ilerleme karari setState guncelleyicisi icinde verilemez:
  // guncelleyici saf olmali, icine yazilan `onClose()` render sirasinda
  // calisarak "Cannot update a component while rendering" hatasi uretiyordu.
  // Bu yuzden guncel index bir ref ile aynalanir ve karar senkron verilir.
  const indexRef = useRef(index);

  const close = useCallback(() => {
    if (closingRef.current) {
      return;
    }
    closingRef.current = true;
    try {
      player.pause();
    } catch {
      // Oynatıcı zaten kapanmış olabilir.
    }
    // Instagram tarzı kapanış: katman, raydaki avatarın ölçülen konumuna
    // küçülerek uçar; avatar bulunamazsa aşağı kayıp solar. `onClose`
    // animasyon bitiminde çağrılır — Modal/VideoView sökülmesi ile akış
    // videolarının resume'u aynı kareye denk gelip takılma yaratmasın diye
    // durum güncellemesi bu noktada yapılır.
    const finish = (rect: { x: number; y: number; width: number; height: number } | null) => {
      let toX = 0;
      let toY = winH + 120;
      let toScale = 0.85;
      if (rect && rect.width > 0 && rect.height > 0) {
        toX = rect.x + rect.width / 2 - winW / 2;
        toY = rect.y + rect.height / 2 - winH / 2;
        toScale = Math.min(0.22, Math.max(0.07, rect.height / winH));
      }
      const cfg = { duration: 300, easing: Easing.in(Easing.cubic), useNativeDriver: true };
      Animated.parallel([
        Animated.timing(dragX, { ...cfg, toValue: toX }),
        Animated.timing(dragY, { ...cfg, toValue: toY }),
        Animated.timing(dragScale, { ...cfg, toValue: toScale }),
        Animated.timing(dismissFade, {
          duration: 220,
          toValue: 0,
          useNativeDriver: true,
        }),
      ]).start(() => onClose());
    };
    const authorId = authorIdRef.current;
    if (measureAvatar && authorId) {
      void measureAvatar(authorId)
        .then(finish)
        .catch(() => finish(null));
    } else {
      finish(null);
    }
  }, [dismissFade, dragScale, dragX, dragY, measureAvatar, onClose, player, winH, winW]);

  // Bileşen `close` çağrılmadan sökülürse (ör. parent doğrudan kaldırırsa)
  // oynatıcı arka planda ses vermeye devam etmesin.
  useEffect(
    () => () => {
      try {
        player.pause();
      } catch {
        // Oynatıcı zaten bırakılmış olabilir.
      }
    },
    [player],
  );

  const itemsLenRef = useRef(items.length);
  useEffect(() => {
    itemsLenRef.current = items.length;
  }, [items]);

  const advance = useCallback(
    (direction: 1 | -1) => {
      const nav = navRef.current;
      const found = nav.findIndex((entry) => entry.group.author_id === authorIdRef.current);

      // Aktif grup listede yoksa (eski önbellek) tek-grup gibi davran.
      if (found < 0) {
        const next = indexRef.current + direction;
        if (next >= 0 && next < itemsLenRef.current) {
          setProgress(0);
          indexRef.current = next;
          setIndex(next);
          return;
        }
        if (direction === 1) {
          close();
        } else {
          setProgress(0);
        }
        return;
      }

      const gi = found;
      const currentItems = nav[gi]?.items ?? [];
      const next = indexRef.current + direction;

      // Aynı grup içinde ileri/geri.
      if (next >= 0 && next < currentItems.length) {
        setProgress(0);
        indexRef.current = next;
        setIndex(next);
        return;
      }

      if (direction === 1) {
        // Grubun son hikâyesi: Instagram gibi sıradaki kişiye geç;
        // akışın gerçekten sonunda kapan.
        const target = nav[gi + 1];
        if (target) {
          setProgress(0);
          authorIdRef.current = target.group.author_id;
          setAuthorId(target.group.author_id);
          indexRef.current = 0;
          setIndex(0);
          return;
        }
        close();
        return;
      }

      // İlk hikâyede geri: önceki kişinin son hikâyesine dön.
      const prev = nav[gi - 1];
      if (prev) {
        setProgress(0);
        authorIdRef.current = prev.group.author_id;
        setAuthorId(prev.group.author_id);
        indexRef.current = prev.items.length - 1;
        setIndex(prev.items.length - 1);
        return;
      }
      setProgress(0);
    },
    [close],
  );

  // Mark the visible story as viewed once.
  const viewedIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    indexRef.current = index;
  }, [index]);

  useEffect(() => {
    if (!active || viewedIds.current.has(active.id)) {
      return;
    }
    viewedIds.current.add(active.id);
    markViewed.mutate(active.id);
  }, [active, markViewed]);

  // Image timer. elapsed ref'te tutulur: sheet/menü açılınca interval
  // temizlenir ama biriken süre korunur, kapanınca kaldığı yerden devam eder.
  const imageElapsed = useRef(0);
  useEffect(() => {
    imageElapsed.current = 0;
  }, [active?.id]);
  useEffect(() => {
    if (!active || active.media_type !== 'image' || overlayOpen || paused) {
      return;
    }
    const timer = setInterval(() => {
      imageElapsed.current += 80;
      const ratio = imageElapsed.current / IMAGE_DURATION;
      setProgress(Math.min(ratio, 1));
      if (ratio >= 1) {
        clearInterval(timer);
        advance(1);
      }
    }, 80);
    return () => clearInterval(timer);
  }, [active, advance, overlayOpen, paused]);

  // Video playback. Kaynak değişimi replaceAsync ile geldiği için hazır olma
  // durumunu olay üzerinden bekleriz; aksi halde ilk kare oynamayabilir.
  useEffect(() => {
    if (!active || active.media_type !== 'video') {
      return;
    }

    const play = () => {
      try {
        if (!player.playing && !overlayRef.current && !pausedRef.current) {
          player.play();
        }
      } catch {
        // Oynatıcı henüz hazır değilse statusChange olayı tekrar dener.
      }
    };

    play();
    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') {
        play();
      }
    });
    const sourceSub = player.addListener('sourceChange', play);

    return () => {
      statusSub.remove();
      sourceSub.remove();
    };
  }, [active, player]);

  // Overlay (görüntüleyenler/menü) veya basılı tut açıkken video da duraklar.
  useEffect(() => {
    if (!isVideo || !active) {
      return;
    }
    try {
      if (overlayOpen || paused) {
        player.pause();
      } else if (!player.playing && !overlayRef.current && !pausedRef.current) {
        player.play();
      }
    } catch {
      // Oynatıcı henüz hazır değilse statusChange olayı telafi eder.
    }
  }, [active, isVideo, overlayOpen, paused, player]);

  useEffect(() => {
    if (!isVideo) {
      return;
    }
    const timeSub = player.addListener('timeUpdate', ({ currentTime }) => {
      const duration = player.duration || 1;
      setProgress(Math.min(currentTime / duration, 1));
    });
    const endSub = player.addListener('playToEnd', () => advance(1));
    return () => {
      timeSub.remove();
      endSub.remove();
    };
  }, [advance, isVideo, player]);

  const confirmDelete = useCallback(() => {
    if (!active) {
      return;
    }
    const deleted = active;
    Alert.alert('Hikâyeyi sil', 'Bu hikâye kalıcı olarak silinecek.', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () =>
          deleteStory.mutate(deleted.id, {
            onSuccess: () => {
              const remaining = items.filter((item) => item.id !== deleted.id);
              setRemovedIds((current) => {
                const next = new Set(current);
                next.add(deleted.id);
                return next;
              });
              // Kayıt silinse bile dosya depolamada kalırsa hikâye
              // "platformdan kalkmamış" gibi görünür; en iyi çabayla temizle.
              void removeMedia('stories', [deleted.media_path]).catch(() => {
                // Depolama temizliği başarısız olsa da hikâye kaydı silindi.
              });
              if (remaining.length === 0) {
                // Grubun son hikâyesi silindi: akış bitmediyse sıradaki
                // kişiye geç, yoksa kapat.
                const nav = navRef.current;
                const gi = nav.findIndex((entry) => entry.group.author_id === authorIdRef.current);
                const target = gi >= 0 ? nav[gi + 1] : undefined;
                if (target) {
                  authorIdRef.current = target.group.author_id;
                  setAuthorId(target.group.author_id);
                  indexRef.current = 0;
                  setIndex(0);
                  setProgress(0);
                } else {
                  close();
                }
                return;
              }
              const nextIndex = Math.min(index, remaining.length - 1);
              setProgress(0);
              indexRef.current = nextIndex;
              setIndex(nextIndex);
            },
            onError: (error) => Alert.alert('Silinemedi', error.message),
          }),
      },
    ]);
  }, [active, close, deleteStory, index, items]);

  // PanResponder `is_me`/`close` değişince yeniden kurulur.
  // - Sağa kaydırma (her hikâye): feed videosundaki gibi parmakla taşınarak
  //   kapatır; zemin solar, arkadaki akış boşluklardan görünür.
  // - Yukarı kaydırma (yalnızca kendi hikâye): görüntüleyenler sheet'i.
  // - Aşağı kaydırma (her hikâye): X'e basıp çıkmak gibi kapatır.
  // Eşik geçilince kök görünüm responder olur; basılı kalan alt
  // Pressable'ların (önceki/sonraki) basışı iptal edilir.
  const pan = useMemo(
    () =>
      // Jest callback'leri render sonrasında çalışır; ref'ler yalnızca
      // hareket/bitirme anında okunur.
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => {
          // Sheet/menü açıkken veya kapanış animasyonu sürerken jest kapalı:
          // listeyi kaydırmak aşağı yönde hareket üretir ve hikâyeyi
          // yanlışlıkla kapatırdı.
          if (overlayOpen || closingRef.current) {
            return false;
          }
          // Yalnızca sağa: soldan başlayan yatay kaydırma kapatmaz.
          if (gesture.dx > 12 && gesture.dx > Math.abs(gesture.dy) * 1.4) {
            panMode.current = 'horizontal';
            return true;
          }
          const vertical =
            Math.abs(gesture.dx) < 80 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2;
          if (!vertical) {
            return false;
          }
          panMode.current = 'vertical';
          if (gesture.dy < -25) {
            return isMe;
          }
          if (gesture.dy <= 25) {
            return false;
          }
          // Aşağı sürükleme jesti kazanıldı: hikâye beklemeye alınır,
          // bırakılınca veya jest iptal olunca önceki durum geri yüklenir.
          // (Eşiğin altında pause uygulanırsa responder hiç verilmez ve
          // hikâye takılı kalırdı.)
          if (dragHold.current === null) {
            dragHold.current = pausedRef.current;
            applyPaused(true);
          }
          return true;
        },
        onPanResponderMove: (_event, gesture) => {
          if (panMode.current === 'horizontal') {
            dragX.setValue(Math.max(0, gesture.dx));
          } else if (panMode.current === 'vertical') {
            const dy = Math.max(0, gesture.dy);
            dragY.setValue(dy);
            // Parmak iki eksende de takip edilir: çapraz sürüklemede
            // hikâye yana da kayar, kapanış avatar'a daha doğal uçar.
            dragX.setValue(Math.max(-winW * 0.6, Math.min(winW * 0.6, gesture.dx)));
            dragScale.setValue(Math.max(0.88, 1 - dy / (winH * 1.5)));
          }
        },
        onPanResponderRelease: (_event, gesture) => {
          if (panMode.current === 'horizontal') {
            panMode.current = null;
            const dx = Math.max(0, gesture.dx);
            if (dx > winW * 0.24 || gesture.vx > 0.65) {
              haptics.tap();
              // Uçuş yerine avatar'a küçülme animasyonu devralır.
              close();
            } else {
              Animated.spring(dragX, {
                toValue: 0,
                useNativeDriver: true,
                damping: 22,
                stiffness: 220,
              }).start();
            }
            return;
          }
          if (panMode.current === 'vertical') {
            panMode.current = null;
            const dy = gesture.dy;
            if (dragHold.current !== null) {
              applyPaused(dragHold.current);
              dragHold.current = null;
            }
            if (dy <= -50 && Math.abs(gesture.dx) <= 110 && isMe) {
              haptics.tap();
              setShowViewers(true);
              return;
            }
            // Hızlı aşağı fiske de kapatır (mesafe eşiği kısa gelse bile).
            // Kapanış avatar'a küçülerek uçar; bırakılan yön kapanış
            // eğrisine yansır.
            if ((dy >= 55 || gesture.vy > 0.5) && Math.abs(gesture.dx) <= 110) {
              haptics.tap();
              close();
              return;
            }
            Animated.parallel([
              Animated.spring(dragX, {
                toValue: 0,
                useNativeDriver: true,
                damping: 22,
                stiffness: 220,
              }),
              Animated.spring(dragY, {
                toValue: 0,
                useNativeDriver: true,
                damping: 22,
                stiffness: 220,
              }),
              Animated.spring(dragScale, {
                toValue: 1,
                useNativeDriver: true,
                damping: 22,
                stiffness: 220,
              }),
            ]).start();
            return;
          }
          panMode.current = null;
        },
        onPanResponderTerminate: () => {
          if (panMode.current === 'horizontal') {
            Animated.spring(dragX, {
              toValue: 0,
              useNativeDriver: true,
              damping: 22,
              stiffness: 220,
            }).start();
          }
          if (panMode.current === 'vertical') {
            if (dragHold.current !== null) {
              applyPaused(dragHold.current);
              dragHold.current = null;
            }
            Animated.parallel([
              Animated.spring(dragX, {
                toValue: 0,
                useNativeDriver: true,
                damping: 22,
                stiffness: 220,
              }),
              Animated.spring(dragY, {
                toValue: 0,
                useNativeDriver: true,
                damping: 22,
                stiffness: 220,
              }),
              Animated.spring(dragScale, {
                toValue: 1,
                useNativeDriver: true,
                damping: 22,
                stiffness: 220,
              }),
            ]).start();
          }
          panMode.current = null;
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [applyPaused, close, dragScale, dragX, dragY, isMe, overlayOpen, winH, winW],
  );

  const segments = useMemo(() => items.map((item) => item.id), [items]);

  // `group` null iken izleyici kapalıdır: `groups` listesi dolu olsa bile
  // (uygulama açılışında feed sorgusu iner) ilk hikâye kendiliğinden
  // açılmamalı.
  if (!group || !activeGroup || !active) {
    return null;
  }

  return (
    <>
      <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
        <View style={styles.root} {...pan.panHandlers}>
          {/* Zemin ayrı katman: sağa kaydırırken solar, arkadaki akış
            boşluklardan görünür (beyaz flaş olmaz). */}
          <Animated.View
            style={[styles.backdrop, { opacity: backdropOpacity }]}
            pointerEvents="none"
          />
          <Animated.View
            style={{
              flex: 1,
              opacity: dismissFade,
              transform: [{ translateX: dragX }, { translateY: dragY }, { scale: dragScale }],
            }}
          >
            {active.media_type === 'video' && mediaUri ? (
              <VideoView
                player={player}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
                nativeControls={false}
                surfaceType="textureView"
              />
            ) : (
              <Image
                source={mediaUri ? { uri: mediaUri } : undefined}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
                transition={120}
                cachePolicy="memory-disk"
              />
            )}
            <View style={styles.scrim} pointerEvents="none" />

            {/* Dokunma alanları header'dan ÖNCE çizilir ve header'ın altından
            başlar. Önceden sonra çiziliyorlardı: absolute konumlu bu iki alan
            üst çubuğun üzerine binince trash (sil) ve close (kapat)
            butonlarına yapılan dokunuşlar bu alanlara gidiyor, buton hiç
            tepki vermiyor gibi görünüyordu. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Önceki hikâye"
              style={[styles.prevZone, { top: insets.top + HEADER_OFFSET }]}
              delayLongPress={200}
              onLongPress={startPause}
              onPressOut={endPause}
              onPress={() => {
                if (!consumeLongPress()) {
                  advance(-1);
                }
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sonraki hikâye"
              style={[styles.nextZone, { top: insets.top + HEADER_OFFSET }]}
              delayLongPress={200}
              onLongPress={startPause}
              onPressOut={endPause}
              onPress={() => {
                if (!consumeLongPress()) {
                  advance(1);
                }
              }}
            />

            <View pointerEvents="box-none" style={[styles.top, { paddingTop: insets.top + 6 }]}>
              <View style={styles.progress}>
                {segments.map((id, segmentIndex) => (
                  <View key={id} style={styles.segmentTrack}>
                    <View
                      style={[
                        styles.segmentFill,
                        {
                          backgroundColor: '#FFFFFF',
                          width:
                            segmentIndex < index
                              ? '100%'
                              : segmentIndex === index
                                ? `${Math.round(progress * 100)}%`
                                : '0%',
                        },
                      ]}
                    />
                  </View>
                ))}
              </View>

              <View style={styles.header}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${name} profilini aç`}
                  onPress={() => {
                    if (onOpenProfile && activeGroup.username) {
                      haptics.tap();
                      onOpenProfile(activeGroup, index);
                    }
                  }}
                  style={styles.headerProfile}
                >
                  <Avatar uri={avatarUrl} name={name} size={36} />
                  <View style={styles.headerText}>
                    <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
                      {name}
                      {activeGroup.is_verified ? ' ✓' : ''}
                    </AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.7)">
                      {formatRelativeTr(active.created_at)}
                    </AppText>
                  </View>
                </Pressable>
                <IconButton
                  name="ellipsis-horizontal"
                  accessibilityLabel="Hikâye seçenekleri"
                  variant="glass"
                  size={18}
                  color="#FFFFFF"
                  onPress={() => setMenuOpen(true)}
                />
                <IconButton
                  name="close"
                  accessibilityLabel="Kapat"
                  variant="glass"
                  size={18}
                  color="#FFFFFF"
                  onPress={close}
                />
              </View>
            </View>

            <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
              {active.caption ? (
                <View style={styles.captionWrap}>
                  <AppText variant="body" color="#FFFFFF" align="center">
                    {active.caption}
                  </AppText>
                </View>
              ) : null}

              {activeGroup.is_me ? (
                <View style={styles.ownerBar}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Hikâye izleyenleri"
                    onPress={() => {
                      haptics.tap();
                      setShowViewers(true);
                    }}
                    style={styles.viewerButton}
                  >
                    <Ionicons name="eye-outline" size={17} color="#FFFFFF" />
                    <AppText variant="label" color="#FFFFFF">
                      {active.view_count ?? 0} görüntüleme
                    </AppText>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.hintRow}>
                  <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.7)" />
                  <AppText variant="caption" color="rgba(255,255,255,0.7)">
                    İlerlemek için dokun
                  </AppText>
                </View>
              )}
            </View>

            {/* RN'de aynı anda tek Modal açılabildiği için görüntüleyenler
            listesi ve ⋯ menüsü ikinci Modal yerine bu pencerenin içine
            gömülü katmanlar olarak çizilir. */}
            {activeGroup.is_me && showViewers ? (
              <StoryViewersSheet
                embedded
                storyId={active.id}
                visible={showViewers}
                onClose={() => setShowViewers(false)}
                onNavigate={close}
              />
            ) : null}

            {menuOpen ? (
              <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Menüyü kapat"
                  onPress={() => setMenuOpen(false)}
                  style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(3,7,14,0.55)' }]}
                />
                <View style={[styles.storyMenu, { paddingBottom: insets.bottom + 12 }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Hikâyeyi paylaş"
                    onPress={() => {
                      setMenuOpen(false);
                      void onShare();
                    }}
                    style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
                  >
                    <Ionicons name="share-social-outline" size={19} color="#FFFFFF" />
                    <AppText variant="body" color="#FFFFFF">
                      Hikâyeyi paylaş
                    </AppText>
                  </Pressable>
                  {activeGroup.is_me ? (
                    <>
                      <View style={styles.menuDivider} />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Hikâyeyi sil"
                        onPress={() => {
                          setMenuOpen(false);
                          confirmDelete();
                        }}
                        style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
                      >
                        <Ionicons name="trash-outline" size={19} color="#FF6B6B" />
                        <AppText variant="body" style={{ color: '#FF6B6B' }}>
                          Hikâyeyi sil
                        </AppText>
                      </Pressable>
                    </>
                  ) : null}
                  {!activeGroup.is_me && canModerate ? (
                    <>
                      <View style={styles.menuDivider} />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Moderasyon"
                        onPress={() => {
                          setMenuOpen(false);
                          setModTarget({
                            kind: 'story',
                            id: active.id,
                            label: 'Hikâye',
                            ownerId: activeGroup.author_id,
                            ownerName: `@${activeGroup.username}`,
                          });
                        }}
                        style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
                      >
                        <Ionicons name="shield-half-outline" size={19} color="#FF6B6B" />
                        <AppText variant="body" style={{ color: '#FF6B6B' }}>
                          Moderasyon
                        </AppText>
                      </Pressable>
                    </>
                  ) : null}
                  <View style={styles.menuDivider} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Vazgeç"
                    onPress={() => setMenuOpen(false)}
                    style={({ pressed }) => [styles.menuCancel, { opacity: pressed ? 0.6 : 1 }]}
                  >
                    <AppText variant="bodyStrong" color="rgba(255,255,255,0.75)">
                      Vazgeç
                    </AppText>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </Animated.View>
        </View>
      </Modal>
      <ModerationSheet target={modTarget} onClose={() => setModTarget(null)} />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#05080F',
  },
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(5,8,15,0.15)',
  },
  // `zIndex`: absolute konumlu dokunma alanları web'de varsayılan olarak
  // normal akıştaki bu çubuğun üzerine boyanıyor; bu yüzden üst çubuk açıkça
  // bir kat yukarı alınır (aksi halde sil/kapat butonları tıklanamıyordu).
  top: { paddingHorizontal: 12, gap: 10, zIndex: 2 },
  progress: { flexDirection: 'row', gap: 4, paddingTop: 6 },
  segmentTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)',
    overflow: 'hidden',
  },
  segmentFill: { height: '100%', borderRadius: 2 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  headerProfile: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 },
  headerText: { flex: 1, gap: 1 },
  prevZone: { position: 'absolute', left: 0, bottom: 110, width: '32%' },
  nextZone: { position: 'absolute', right: 0, bottom: 110, width: '68%' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, gap: 12 },
  captionWrap: {
    alignSelf: 'center',
    backgroundColor: 'rgba(9,14,28,0.55)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    maxWidth: '92%',
  },
  ownerBar: { gap: 10 },
  viewerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(9,14,28,0.5)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: 'center' },
  storyMenu: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(16,22,38,0.98)',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 15,
    minHeight: 50,
  },
  menuDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.14)',
    marginHorizontal: 16,
  },
  menuCancel: { alignItems: 'center', paddingVertical: 15 },
});
