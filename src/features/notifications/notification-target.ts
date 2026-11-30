import type { AppNotification } from './services/notifications-service';

/**
 * Yönetim paneli yalnızca web derlemesinde bulunur.
 *
 * Native uygulamada `/admin/*` adresleri `web-only-fallback` ekranına düşer;
 * bu ekran kullanıcıyı kök adrese attığı için yönetim bildirimine dokunmak
 * "beyaz ekran → ana sayfa" gibi görünüyordu. Çağıran taraf bu hedefi
 * platforma göre ele almalıdır.
 */
export function isWebOnlyRoute(route: string | null | undefined): boolean {
  if (!route) return false;
  return /^\/admin(?:[/?#]|$)/.test(route);
}

/** Bildirimin uygulama içi hedefi; hedef yoksa null. */
export function notificationTarget(notification: AppNotification): string | null {
  // Eski emlak alarmlarında yanlışlıkla "/real-estate/:id" yazılmış olabilir;
  // entity türü, route alanından daha güvenilir bir hedef verir.
  if (notification.entity_type === 'real_estate_listing' && notification.entity_id) {
    return `/marketplace/real-estate/${notification.entity_id}`;
  }
  const route = notification.route?.trim();
  if (route && route.startsWith('/')) {
    return route;
  }
  if (notification.entity_type === 'post' && notification.entity_id) {
    return `/post/${notification.entity_id}`;
  }
  if (notification.entity_type === 'conversation' && notification.entity_id) {
    return `/chat/${notification.entity_id}`;
  }
  if (notification.entity_type === 'order') {
    return '/marketplace/orders';
  }
  if (notification.actor_username) {
    return `/profile/${notification.actor_username}`;
  }
  return null;
}
