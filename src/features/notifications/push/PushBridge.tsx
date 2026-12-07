import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { useActiveCall } from '@/features/calls/active-call-context';
import {
  notificationQueryKeys,
} from '@/features/notifications/services/notifications-service';
import { useNotificationRealtime, useUnreadNotifications } from '@/features/notifications/hooks/use-notifications';
import { isWebOnlyRoute } from '@/features/notifications/notification-target';
import { supabase } from '@/services/supabase/client';
import { useAuthStatus, useAuthStore } from '@/stores/auth-store';
import { switchToAccount } from '@/features/accounts/account-sessions';

import {
  ensureNotificationCategories,
  ensureNotificationChannels,
  maybePromptPushPermission,
  notificationsModule,
  PUSH_ACTION_EARTHQUAKE_MUTE,
  PUSH_ACTION_PRAYER_STOP,
  PUSH_REPLY_ACTION_ID,
  refreshPushRegistration,
  syncBadgeCount,
} from './push-registration';
import { deliverPushReply, type PushReplyTarget } from './push-reply';

function routeFrom(data: unknown): string | null {
  const route = (data as { route?: unknown } | null)?.route;
  return typeof route === 'string' && route.startsWith('/') && !route.startsWith('//') ? route : null;
}

function notificationIdFrom(data: unknown): string | null {
  const id = (data as { notification_id?: unknown } | null)?.notification_id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Push yükündeki hedef hesap: `user_id` (yeni) veya `target_user_id` (eski). */
function targetUserIdFrom(data: unknown): string | null {
  const record = data as { user_id?: unknown; target_user_id?: unknown } | null;
  const uid = record?.user_id ?? record?.target_user_id;
  return typeof uid === 'string' && uid.length > 0 ? uid : null;
}

function dataField(data: unknown, key: string): string | null {
  const value = (data as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

type ResponseLike = {
  actionIdentifier?: unknown;
  userText?: unknown;
  notification: {
    request: {
      identifier: string;
      content: { data?: unknown };
    };
  };
};

/** Sistem bildirimi "Yanıtla" eylemiyle gelen metin ve hedefi. */
type PendingReply = PushReplyTarget & { text: string };

type PendingNav = {
  target: string;
  targetUid: string | null;
  notificationId: string | null;
  reply?: PendingReply | null;
};

// Hesap değişiminde router ağacı user.id ile yeniden mount edilir; bekleyen
// bildirim yönlendirmesi bu yüzden bileşen ref'i yerine modül düzeyinde
// tutulur, aksi hâlde remount'ta kaybolurdu.
let pendingNav: PendingNav | null = null;

/**
 * Push bildirimlerinin uygulama tarafı:
 *  - Uygulama açıkken gelen bildirim sistem bildirimi olarak gösterilir.
 *  - Bildirime dokunulunca `data.route` (ör. /post/:id, /chat/:id) açılır ve
 *    o bildirim okundu işaretlenir; rozet anında düşer.
 *  - Oturum açıkken ve izin zaten verilmişse token sessizce tazelenir;
 *    izin penceresi burada açılmaz (yalnızca kullanıcı bildirimi açınca).
 *  - Token değişimi (cihaz geri yükleme, FCM yenilemesi) ve uygulamanın öne
 *    gelmesi kaydı tazeler; böylece ölü token birikmez.
 *  - Simge rozeti her zaman sunucudaki okunmamış sayısıyla eşitlenir; push
 *    yükündeki `badge` yalnızca uygulama kapalıyken devreye girer.
 *  - Soğuk açılışta bildirime dokunulduysa hedef, oturum durumu netleşene
 *    kadar bekletilir; erken yönlendirme giriş ekranına düşmez.
 */
/** `/call/:id` rotasından arama kimliğini çıkarır. */
function callIdFromRoute(route: string): string | null {
  if (!route.startsWith('/call/')) {
    return null;
  }
  const id = route.slice('/call/'.length).split(/[?#]/)[0];
  return id || null;
}

export function PushBridge() {
  const status = useAuthStatus();
  const queryClient = useQueryClient();
  const unread = useUnreadNotifications();
  const activeCall = useActiveCall();
  const statusRef = useRef(status);
  const activeCallRef = useRef(activeCall);
  const lastBadge = useRef<number | null>(null);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  // Sunucu tek doğruluk kaynağı: okunmamış sayısı değiştiğinde rozeti eşitle.
  // (Realtime + mark-read invalidasyonları bu query'yi tetikler.)
  useEffect(() => {
    if (status !== 'authenticated') {
      if (lastBadge.current !== 0) {
        lastBadge.current = 0;
        void syncBadgeCount(0);
      }
      return;
    }
    const count = typeof unread.data === 'number' ? unread.data : 0;
    if (lastBadge.current === count) return;
    lastBadge.current = count;
    void syncBadgeCount(count);
  }, [status, unread.data]);

  // Uygulama açıkken yeni bildirim yazıldığında sayaç/liste anında tazelensin.
  useNotificationRealtime();

  useEffect(() => {
    const Notifications = notificationsModule();
    if (!Notifications) return;

    void ensureNotificationChannels();
    void ensureNotificationCategories();

    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        // Push yükündeki `badge` uygulanır; ardından senkron sunucu sayısına
        // çeker. false olsaydı uygulama açıkken rozet hiç güncellenmezdi.
        shouldSetBadge: true,
      }),
    });

    // Aynı yanıt iki kez işlenmesin (soğuk açılış + listener).
    const handled = new Set<string>();
    const open = (response: ResponseLike | null) => {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (id && handled.has(id)) return;
      if (id) handled.add(id);

      const data = response.notification.request.content.data;
      const notificationId = notificationIdFrom(data);

      // Ezan "Durdur" eylemi: yönlendirme ve okundu kaydı yapılmaz; gösterilen
      // tüm ezan bildirimleri kapatılır. Android'de bildirim kapatılınca çalan
      // sesi de kesilir; iOS'ta bildirge kaydı düşer (ses sistemce çalmaya
      // devam edebilir — orada sessizlik için sessiz anahtarı kullanılır).
      if (response.actionIdentifier === PUSH_ACTION_PRAYER_STOP) {
        void (async () => {
          try {
            const presented = await Notifications.getPresentedNotificationsAsync().catch(
              () => [],
            );
            await Promise.all(
              (presented ?? [])
                .filter(
                  (n) =>
                    (n.request.content.data as { type?: string } | undefined)?.type ===
                    'prayer',
                )
                .map((n) =>
                  Notifications.dismissNotificationAsync(n.request.identifier).catch(
                    () => undefined,
                  ),
                ),
            );
          } catch {
            // Kapatma hatası sessizce geçilir.
          }
        })();
        return;
      }

      // Deprem bildiriminin "Bildirimleri kapat" eylemi olay sayfası yerine
      // bildirim tercihleri ekranını açar.
      const muteAction = response.actionIdentifier === PUSH_ACTION_EARTHQUAKE_MUTE;
      const route = muteAction ? '/deprem/bildirimler' : routeFrom(data);
      if (!route) return;

      // Yönetim paneli yalnızca web derlemesinde bulunur. Native uygulamada
      // `/admin/*` hedefi kök adrese (ana sayfaya) savruluyordu; bu tür
      // bildirimlere dokununca doğrudan bildirim listesi açılır.
      const target = Platform.OS !== 'web' && isWebOnlyRoute(route) ? '/notifications' : route;
      const targetUid = targetUserIdFrom(data);

      // "Yanıtla" eylemi metin kutusundan gelen yanıttır; yalnızca bizim
      // kategorimizin actionIdentifier'ı ve boş olmayan userText ile kurulur.
      const replyText =
        response.actionIdentifier === PUSH_REPLY_ACTION_ID &&
        typeof response.userText === 'string'
          ? response.userText.trim()
          : '';
      const reply: PendingReply | null = replyText
        ? {
            text: replyText,
            kind: dataField(data, 'kind'),
            entityType: dataField(data, 'entity_type'),
            entityId: dataField(data, 'entity_id'),
            route,
          }
        : null;

      const navigateToTarget = () => {
        // Stack henüz hazır olmayabilir; bir sonraki tura bırakılır.
        setTimeout(() => {
          try {
            router.push(target as never);
          } catch {
            // Yönlendirme başarısızsa kullanıcı uygulamada kalır.
          }
        }, 0);
      };

      // Yanıt gönderimi normal mesaj/yorum akışıyla aynıdır; başarıda ilgili
      // önbellekler tazelenir, her durumda kullanıcı hedefe götürülür.
      const sendReplyThenNavigate = () => {
        if (!reply) {
          navigateToTarget();
          return;
        }
        void deliverPushReply(reply, reply.text)
          .then((sent) => {
            if (sent) {
              void queryClient.invalidateQueries({ queryKey: ['chat'] });
              void queryClient.invalidateQueries({ queryKey: ['comments'] });
            }
          })
          .finally(navigateToTarget);
      };

      // Ezan bildirimi: dokunma, vakit kaydını Bildirimler akışına düşürür
      // (gün/vakit başına tek kayıt — RPC tarafında tekilleştirilir).
      const pushKind = dataField(data, 'type');
      if (pushKind === 'prayer') {
        const prayerKey = dataField(data, 'prayer');
        if (prayerKey) {
          void (async () => {
            try {
              await supabase.rpc('prayer_log_notification', {
                p_prayer: prayerKey,
                p_fired_at: new Date().toISOString(),
              });
              void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.list });
              void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.unread });
            } catch {
              // Kayıt başarısızsa sessizce geçilir.
            }
          })();
        }
      }

      // Bildirime dokunulan hesap aktif değilse önce hesaba geçilir; ancak
      // doğru oturumla "okundu" işaretlenebilir ve doğru içerik açılır.
      const markReadAndNavigate = () => {
        if (notificationId) {
          void supabase
            .rpc('notifications_mark_read', { p_ids: [notificationId] })
            .then(() => {
              void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.unread });
              void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.list });
            });
        }
        sendReplyThenNavigate();
      };

      const proceedToLogin = () => {
        try {
          router.push(`/login?next=${encodeURIComponent(target)}` as never);
        } catch {
          // Yönlendirme başarısızsa kullanıcı uygulamada kalır.
        }
      };

      if (statusRef.current === 'booting') {
        pendingNav = { target, targetUid, notificationId, reply };
        return;
      }

      if (statusRef.current === 'authenticated' && targetUid) {
        const activeUid = useAuthStore.getState().session?.user?.id ?? null;
        if (activeUid && activeUid !== targetUid) {
          // Yönlendirme, hesap değişiminin tetiklediği remount SONRASINDA
          // tüketilir; aksi hâlde eski router ağacına yazılıp silinirdi.
          pendingNav = { target, targetUid, notificationId, reply };
          void switchToAccount(targetUid, queryClient).then((result) => {
            if (!result.ok) {
              // Hesap bu cihazda yok: bekleyen yönlendirmeyi girişe çevir.
              pendingNav = null;
              proceedToLogin();
            }
          });
          return;
        }
      }

      markReadAndNavigate();
    };

    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        open(response as ResponseLike | null);
        return Notifications.clearLastNotificationResponseAsync();
      })
      .catch(() => undefined);

    const responseSub = Notifications.addNotificationResponseReceivedListener((response) =>
      open(response as unknown as ResponseLike),
    );

    // Ön planda gelen bildirim de sayacı tazeler (push yükündeki badge'e ek
    // olarak sunucu sayısı doğrulanır).
    const receivedSub = Notifications.addNotificationReceivedListener((notification) => {
      void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.unread });
      void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.list });

      // Uygulama açıkken gelen arama, bildirime dokunmayı beklemeden kart
      // olarak açılır. Devam eden bir arama varsa yeni halka kartı ezmez.
      const route = routeFrom(notification.request.content.data);
      const callId = route ? callIdFromRoute(route) : null;
      if (callId && !activeCallRef.current.hasActiveCall) {
        activeCallRef.current.attach(callId);
      }
    });

    // Yalnızca native token üretildiğinde tetiklenir; Expo token'ı yeniden
    // alıp sunucuya yazar. Sık tetiklenmeye karşı registerForPush kendi
    // içinde 12 saatlik pencere ve tek uçuş koruması uygular.
    const tokenSub = Notifications.addPushTokenListener(() => {
      void refreshPushRegistration();
    });

    return () => {
      responseSub.remove();
      receivedSub.remove();
      tokenSub.remove();
    };
  }, [queryClient]);

  // Oturum durumu netleşince (ve hesap değişimiyle yeniden mount olunca)
  // bekleyen bildirim hedefi açılır; hedef başka bir hesaba aitse önce
  // o hesaba geçilir. Mount'ta da çalışır: soğuk açılış ve hesap
  // değiştirme akışlarının ikisi de buradan geçer.
  useEffect(() => {
    if (status === 'booting') return;
    const pending = pendingNav;
    if (!pending) return;
    pendingNav = null;

    const navigateToTarget = () => {
      try {
        router.push(pending.target as never);
      } catch {
        // Hedef geçersizse yok sayılır.
      }
    };

    const markReadAndNavigate = () => {
      if (pending.notificationId) {
        void supabase
          .rpc('notifications_mark_read', { p_ids: [pending.notificationId] })
          .then(() => {
            void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.unread });
            void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.list });
          });
      }
      if (!pending.reply) {
        navigateToTarget();
        return;
      }
      const reply = pending.reply;
      void deliverPushReply(reply, reply.text)
        .then((sent) => {
          if (sent) {
            void queryClient.invalidateQueries({ queryKey: ['chat'] });
            void queryClient.invalidateQueries({ queryKey: ['comments'] });
          }
        })
        .finally(navigateToTarget);
    };

    if (status === 'authenticated' && pending.targetUid) {
      const activeUid = useAuthStore.getState().session?.user?.id ?? null;
      if (activeUid && activeUid !== pending.targetUid) {
        void switchToAccount(pending.targetUid, queryClient).then((result) => {
          if (result.ok) {
            // Başarılı geçiş yeniden mount tetikler; yönlendirme yeni
            // örnek tarafından tüketilsin diye beklemeye geri konur.
            pendingNav = pending;
          } else {
            try {
              router.push(`/login?next=${encodeURIComponent(pending.target)}` as never);
            } catch {
              // Yönlendirme başarısızsa yok sayılır.
            }
          }
        });
        return;
      }
    }

    markReadAndNavigate();
  }, [status, queryClient]);

  useEffect(() => {
    if (status !== 'authenticated') return;

    // İlk girişte bildirim izni istenir (tek seferlik); sonrasında
    // kayıt yalnızca sessiz tazelenir.
    void maybePromptPushPermission();
    void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.unread });

    // Arka plandan dönen uygulama kaydı tazeler (token süresi/izin değişimi)
    // ve rozeti sunucudaki güncel okunmamış sayısına çeker.
    let last = Date.now();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.unread });
      if (Date.now() - last < 60_000) return;
      last = Date.now();
      void refreshPushRegistration({ force: true });
    });

    return () => subscription.remove();
  }, [status, queryClient]);

  return null;
}
