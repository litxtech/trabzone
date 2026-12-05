import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import * as Crypto from 'expo-crypto';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Keyboard,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Reanimated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, IconButton, VerifiedBadge } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useRouter } from '@/utils/router';
import { publicMediaUrl, removeMedia } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import {
  chatQueryKeys,
  replyToStory,
  startDirectConversation,
} from '@/features/messaging/services/messaging-service';
import { useKeyboard } from '@/providers/keyboard';
import { profileShareLink } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { errorMessage } from '@/services/errors';
import { unwrap } from '@/utils/result';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

import { useDeleteStory, useMarkStoryViewed, useToggleStoryLike } from '../hooks/use-stories';
import type { StoryGroup } from '../services/stories-service';
import {
  StoryViewersSheet,
  type StoryViewersSheetHandle,
} from './StoryViewersSheet';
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
  initialShowViewers,
  onViewersProfile,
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
  /** Açılışta görüntüleyenler listesi açık başlar (profilden geri dönüşte
      listenin yeniden görünmesi için). */
  initialShowViewers?: boolean;
  /** Görüntüleyenler listesinden bir profile dokununca çağrılır. Verilirse
      viewer kendi kendini kapatmaz; parent resume durumunu saklayıp
      navigasyonu (action) yönetir. Verilmezse navigateAway ile kapanır. */
  onViewersProfile?: (group: StoryGroup, index: number, action: () => void) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const router = useRouter();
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
  const [showViewers, setShowViewers] = useState(Boolean(initialShowViewers));
  // Katmanlı geri tuşu: liste/önizleme/medya görüntüleyici açıkken
  // Modal onRequestClose doğrudan hikâyeyi değil en üst katmanı kapatır.
  const viewersRef = useRef<StoryViewersSheetHandle>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reply, setReply] = useState('');
  const replyInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [replySending, setReplySending] = useState(false);
  const [replySuccess, setReplySuccess] = useState(false);
  const queryClient = useQueryClient();
  const likeStory = useToggleStoryLike();
  const { height: kbHeight, isVisible: kbVisible } = useKeyboard();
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
  // Sekme blur'da (izleyici açıkken başka sekmeye geçiş) video ve ilerleme
  // sayacı durur; dinleyiciler güncel bayrağı ref'ten okur.
  const screenActive = useScreenActive();
  const screenActiveRef = useRef(screenActive);
  useEffect(() => {
    screenActiveRef.current = screenActive;
  }, [screenActive]);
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
  // Paylaşılan gönderi/Reels hikâyeleri orijinal dosyayı referanslar;
  // bucket bilgisi RPC yanıtında gelir, yoksa kendi yüklemeleri ('stories').
  const mediaUri = active
    ? publicMediaUrl(
        (active.media_bucket as 'stories' | 'posts' | 'reels' | null) ?? 'stories',
        active.media_path,
      )
    : null;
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

  // Yanıt alanı klavye açılınca sohbet kompozeri gibi klavyenin hemen
  // üstüne kenetlenir; kapalıyken eski güvenli alan payı korunur.
  const bottomPadStyle = useAnimatedStyle(() => {
    const kb = kbHeight.value;
    const base = insets.bottom + 16;
    return {
      paddingBottom:
        kb > 0
          ? kb + (Platform.OS === 'android' ? insets.bottom : 0) + 10
          : base,
    };
  }, [insets.bottom, kbHeight]);

  // Yanıt, hikâye sahibine düz DM olarak gider (Instagram'daki gibi).
  const sendReply = async () => {
    const text = reply.trim();
    if (!text || !active || !activeGroup || activeGroup.is_me || replySending) {
      return;
    }
    haptics.tap();
    setReplySending(true);
    try {
      const conversation = await unwrap(startDirectConversation(activeGroup.author_id));
      await unwrap(
        replyToStory({
          conversationId: conversation.id,
          storyId: active.id,
          body: text,
          clientId: Crypto.randomUUID(),
        }),
      );
      haptics.success();
      setReply('');
      setReplySuccess(true);
      setTimeout(() => {
        setReplySuccess(false);
      }, 2500);
      void queryClient.invalidateQueries({ queryKey: chatQueryKeys.list });
    } catch (error) {
      Alert.alert(
        'Gönderilemedi',
        errorMessage(error, 'Mesaj gönderilemedi. Daha sonra tekrar dene.'),
      );
    } finally {
      setReplySending(false);
    }
  };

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

  // Hikâyeden başka bir ekrana yönlenirken (gönderi/reel linki veya profil):
  // modal'ın ekranda asılı kalmaması ve arka planda video çalmaması için
  // oynatıcıyı durdurur, modal'ı anında kapatır ve hedef rotaya gider.
  const navigateAway = useCallback(
    (action?: () => void) => {
      try {
        player.pause();
      } catch {
        // Oynatıcı zaten bırakılmış olabilir.
      }
      onClose();
      action?.();
    },
    [onClose, player],
  );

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
    if (!active || active.media_type !== 'image' || overlayOpen || paused || !screenActive) {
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
  }, [active, advance, overlayOpen, paused, screenActive]);

  // Video playback. Kaynak değişimi replaceAsync ile geldiği için hazır olma
  // durumunu olay üzerinden bekleriz; aksi halde ilk kare oynamayabilir.
  useEffect(() => {
    if (!active || active.media_type !== 'video') {
      return;
    }

    const play = () => {
      try {
        if (!player.playing && !overlayRef.current && !pausedRef.current && screenActiveRef.current) {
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

  // Overlay (görüntüleyenler/menü), basılı tut ya da sekme blur'da video
  // da duraklar.
  useEffect(() => {
    if (!isVideo || !active) {
      return;
    }
    try {
      if (overlayOpen || paused || !screenActive) {
        player.pause();
      } else if (!player.playing && !overlayRef.current && !pausedRef.current) {
        player.play();
      }
    } catch {
      // Oynatıcı henüz hazır değilse statusChange olayı telafi eder.
    }
  }, [active, isVideo, overlayOpen, paused, player, screenActive]);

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
    Alert.alert(
      'Hikâyeyi sil',
      'Bu hikâye kalıcı olarak silinecek.',
      [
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
              // Yalnızca kendi yüklemelerimiz stories bucket'ındadır;
              // paylaşılan içerik dosyaları orijinal sahibin alanındadır,
              // onlara dokunulmaz.
              if (!deleted.media_bucket || deleted.media_bucket === 'stories') {
                void removeMedia('stories', [deleted.media_path]).catch(() => {
                  // Depolama temizliği başarısız olsa da hikâye kaydı silindi.
                });
              }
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
          // Yukarı kaydırma her hikâyede yakala: kendi hikâyende izleyenler
          // listesi, başkasının hikâyesinde yanıt inputu + klavye açılır.
          // Yakalanmazsa jest TextInput'a düşüp istemsiz klavye açardı.
          if (gesture.dy < -25) {
            return true;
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
            const dy = gesture.dy;
            if (dy > 0) {
              const pos = Math.max(0, dy);
              dragY.setValue(pos);
              // Parmak iki eksende de takip edilir: çapraz sürüklemede
              // hikâye yana da kayar, kapanış avatar'a daha doğal uçar.
              dragX.setValue(Math.max(-winW * 0.6, Math.min(winW * 0.6, gesture.dx)));
              dragScale.setValue(Math.max(0.88, 1 - pos / (winH * 1.5)));
            } else {
              // Yukarı kaydırma jesti (görüntüleyenler kartı): kart yerinde
              // kalır; parmağın yana savrulması hikâyeyi sallamasın.
              dragY.setValue(0);
              dragX.setValue(0);
              dragScale.setValue(1);
            }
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
            if (dy <= -50 && Math.abs(gesture.dx) <= 110) {
              haptics.tap();
              if (isMe) {
                setShowViewers(true);
              } else {
                // Instagram'daki gibi yukarı kaydırma hızlı yanıt açar.
                replyInputRef.current?.focus();
              }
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
      <Modal
        visible
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (showViewers && viewersRef.current?.handleBack()) {
            return;
          }
          close();
        }}
      >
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

            {/* Metin katmanı: medya kutusuna göre normalize konum. */}
            {active.overlay ? (
              <View
                pointerEvents="none"
                style={[
                  styles.storyOverlay,
                  {
                    left: `${active.overlay.x * 100}%`,
                    top: `${active.overlay.y * 100}%`,
                  },
                ]}
              >
                <AppText
                  variant="h3"
                  color="#FFFFFF"
                  align="center"
                  numberOfLines={4}
                  style={styles.storyOverlayText}
                >
                  {active.overlay.text}
                </AppText>
              </View>
            ) : null}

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
                // Klavye açıkken boş alana dokunmak önce klavyeyi kapatır;
                // hikâye bu dokunuşla atlamaz.
                if (kbVisible) {
                  Keyboard.dismiss();
                  return;
                }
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
                if (kbVisible) {
                  Keyboard.dismiss();
                  return;
                }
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
                      {activeGroup.is_verified ? (
                        <VerifiedBadge size={13} color="#FFFFFF" />
                      ) : null}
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

            {/* Yanıt gönderildiğinde görünen ve kaybolan şık bildirim */}
            {replySuccess ? (
              <View style={styles.replySuccessBanner}>
                <Ionicons name="checkmark-circle" size={17} color="#22C55E" />
                <AppText variant="caption" color="#FFFFFF" style={styles.replySuccessText}>
                  Yanıt gönderildi
                </AppText>
              </View>
            ) : null}

            <Reanimated.View style={[styles.bottom, bottomPadStyle]}>
              {active.link_id && active.link_kind ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    active.link_kind === 'reel' ? 'Reels videosunu aç' : 'Gönderiyi aç'
                  }
                  onPress={() => {
                    haptics.tap();
                    navigateAway(() => {
                      router.push(
                        (active.link_kind === 'reel'
                          ? `/reel/${active.link_id}`
                          : `/post/${active.link_id}`) as never,
                      );
                    });
                  }}
                  style={({ pressed }) => [
                    styles.linkCard,
                    { opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <View style={styles.linkCardIcon}>
                    <Ionicons
                      name={active.link_kind === 'reel' ? 'play' : 'document-text'}
                      size={18}
                      color="#FFFFFF"
                    />
                  </View>
                  <View style={styles.linkCardText}>
                    <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
                      {active.link_kind === 'reel' ? 'Reels videosu' : 'Gönderi'}
                    </AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.7)" numberOfLines={1}>
                      Trabzone&apos;da görüntüle
                    </AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.7)" />
                </Pressable>
              ) : null}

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
                  {(active.like_count ?? 0) > 0 ? (
                    <View style={styles.ownerLikes}>
                      <Ionicons name="heart" size={13} color="#FF4D6D" />
                      <AppText variant="caption" color="rgba(255,255,255,0.85)">
                        {active.like_count} beğeni
                      </AppText>
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={styles.replyRow}>
                  <View style={styles.replyShell}>
                    <TextInput
                      ref={replyInputRef}
                      value={reply}
                      onChangeText={setReply}
                      placeholder="Yanıtla..."
                      placeholderTextColor="rgba(255,255,255,0.55)"
                      style={styles.replyInput}
                      returnKeyType="send"
                      blurOnSubmit={false}
                      editable={!replySending}
                      onSubmitEditing={() => void sendReply()}
                      onFocus={() => applyPaused(true)}
                      onBlur={() => applyPaused(false)}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={active.liked ? 'Beğeniyi kaldır' : 'Hikâyeyi beğen'}
                      onPress={() => {
                        if (!likeStory.isPending) {
                          haptics.tap();
                          likeStory.mutate(active.id);
                        }
                      }}
                      style={styles.replyHeart}
                    >
                      <Ionicons
                        name={active.liked ? 'heart' : 'heart-outline'}
                        size={20}
                        color={active.liked ? '#FF4D6D' : 'rgba(255,255,255,0.75)'}
                      />
                    </Pressable>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Yanıtı gönder"
                    onPress={() => void sendReply()}
                    disabled={!reply.trim() || replySending}
                    style={({ pressed }) => [
                      styles.replySend,
                      {
                        backgroundColor: theme.colors.primary,
                        opacity: !reply.trim() || replySending ? 0.4 : pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    {replySending ? (
                      <ActivityIndicator size="small" color={theme.colors.onPrimary} />
                    ) : (
                      <Ionicons name="arrow-up" size={19} color={theme.colors.onPrimary} />
                    )}
                  </Pressable>
                </View>
              )}
            </Reanimated.View>

            {/* RN'de aynı anda tek Modal açılabildiği için görüntüleyenler
            listesi ve ⋯ menüsü ikinci Modal yerine bu pencerenin içine
            gömülü katmanlar olarak çizilir. */}
            {activeGroup.is_me && showViewers ? (
              <StoryViewersSheet
                ref={viewersRef}
                embedded
                storyId={active.id}
                visible={showViewers}
                onClose={() => setShowViewers(false)}
                onNavigate={(action) => {
                  if (onViewersProfile) {
                    onViewersProfile(activeGroup, index, () => action?.());
                  } else {
                    navigateAway(action);
                  }
                }}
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
  storyOverlay: {
    position: 'absolute',
    transform: [{ translateX: '-50%' }, { translateY: '-50%' }],
    maxWidth: '80%',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(9,14,28,0.35)',
  },
  storyOverlayText: {
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowRadius: 8,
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
  replySuccessBanner: {
    alignSelf: 'center',
    position: 'absolute',
    top: 100,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: 'rgba(11, 16, 32, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
    zIndex: 10,
  },
  replySuccessText: {
    fontWeight: '600',
  },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, gap: 12 },
  linkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    alignSelf: 'center',
    maxWidth: 320,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.25)',
    backgroundColor: 'rgba(0,0,0,0.35)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  linkCardIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkCardText: { flex: 1, gap: 1 },
  captionWrap: {
    alignSelf: 'center',
    backgroundColor: 'rgba(9,14,28,0.55)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    maxWidth: '92%',
  },
  ownerBar: { gap: 10 },
  ownerLikes: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
  },
  replyRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  // Sohbet kompozeriyle aynı geometri: hap kabuk + sağda kalp, ayrı
  // dairesel primary gönder butonu.
  replyShell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 42,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingLeft: 14,
    paddingRight: 4,
  },
  replyInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 15,
    paddingVertical: 9,
    maxHeight: 110,
  },
  replyHeart: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replySend: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
