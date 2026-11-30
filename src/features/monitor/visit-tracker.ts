import { Platform } from 'react-native';

/**
 * Ziyaretçi oturum takibi (yalnızca web).
 *
 * sessionStorage'da anonim UUID tutulur → sekme/oturum bazlı tekil
 * ziyaretçi. localStorage'daki kalıcı visitor_id aynı cihazı oturumlar
 * arasında tanır (tekrar gelen ziyaretçi). Her pathname değişiminde
 * /api/visit'e ping atılır; sayfa kapanırken "ended" ping'i gönderilir
 * → oturum süresi ve gezilen sayfalar Telegram'a bildirilir.
 * Hatalar yutulur — izleme hiçbir zaman uygulamayı etkilemez.
 */

const SESSION_KEY = 'tz_visit_session';
const VISITOR_KEY = 'tz_visitor_id';

let sessionId: string | null = null;
let lastPath: string | null = null;
let endListenerBound = false;
let endSent = false;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

function randomId(): string {
  return (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`)
    .replace(/[^a-f0-9-]/gi, '')
    .toLowerCase();
}

function ensureSessionId(): string | null {
  if (Platform.OS !== 'web') {
    return null;
  }
  try {
    if (sessionId) {
      return sessionId;
    }
    let stored = window.sessionStorage.getItem(SESSION_KEY);
    if (!stored) {
      stored = randomId();
      window.sessionStorage.setItem(SESSION_KEY, stored);
    }
    sessionId = stored;
    return stored;
  } catch {
    return null;
  }
}

function visitorId(): string | null {
  try {
    let stored = window.localStorage.getItem(VISITOR_KEY);
    if (!stored) {
      stored = randomId();
      window.localStorage.setItem(VISITOR_KEY, stored);
    }
    return stored;
  } catch {
    return null;
  }
}

function utmParams(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const params = new URLSearchParams(window.location.search);
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) {
      const value = params.get(key);
      if (value) {
        out[key] = value;
      }
    }
  } catch {
    /* yoksay */
  }
  return out;
}

function sendPing(body: Record<string, unknown>, beacon = false) {
  const payload = JSON.stringify({
    session_id: sessionId,
    visitor_id: visitorId(),
    ...body,
  });
  try {
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon('/api/visit', new Blob([payload], { type: 'application/json' }));
      return;
    }
    void fetch('/api/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: payload,
    }).catch(() => {});
  } catch {
    /* izleme isteği asla uygulamayı bozmaz */
  }
}

function sendEndPing() {
  if (endSent || !sessionId) {
    return;
  }
  endSent = true;
  sendPing({ path: lastPath ?? '/', ended: true }, true);
}

function bindEndListener() {
  if (endListenerBound) {
    return;
  }
  endListenerBound = true;
  try {
    // Yalnızca gerçek çıkış: sekme değiştirme (visibilitychange) "ayrıldı" sayılmaz.
    window.addEventListener('pagehide', sendEndPing);
    // Sessiz canlılık sinyali: çökmede bile oturum süresi doğru hesaplanır.
    heartbeatTimer = setInterval(() => {
      if (!endSent && sessionId) {
        sendPing({ path: lastPath ?? '/', heartbeat: true });
      }
    }, 30000);
  } catch {
    /* yoksay */
  }
}

export function trackVisit(path: string | undefined | null) {
  const id = ensureSessionId();
  if (!id || !path || path === lastPath) {
    return;
  }
  lastPath = path;
  bindEndListener();
  // Kapanış sonrası yeni sayfa geçişi → yeni end ping'i atılabilsin.
  endSent = false;
  sendPing({
    path,
    referrer: document.referrer || null,
    utm: utmParams(),
  });
}
