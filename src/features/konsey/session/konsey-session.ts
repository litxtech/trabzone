import { Alert, AppState, Linking } from 'react-native';

import { haptics } from '@/utils/haptics';

import { konseyAudio, type KonseyAudioPrefs } from '../audio/konsey-audio';
import { useKonseyPrefs, useKonseySession } from '../konsey-store';
import {
  acquireKonseyFloor,
  fetchKonseyMembers,
  fetchKonseyMembership,
  joinKonsey,
  konseyAway,
  konseyHeartbeat,
  leaveKonsey,
  releaseKonseyFloor,
  subscribeKonseyFloor,
  subscribeOwnKonseyRows,
} from '../services/konsey-service';
import { fetchKonseyAccessToken } from '../services/konsey-token-service';
import type { KonseyMember } from '../types';
import { computePrimarySpeaker, reconcileFloorMap, type FloorEntry } from './konsey-ducking';

/**
 * KONSEY oturum yöneticisi — ekranlardan bağımsız tekil orkestratör.
 *
 * Akış: konsey_join RPC → konsey-token → LiveKit oda bağlantısı
 * (`konseyAudio`). Üyelik satırı kalp atışıyla canlı tutulur; kendi
 * üye/söz satırlarının realtime silinmesi (kick, cut_speech, ban)
 * oturumu güvenli sonlandırır. Basılı tut & konuş söz hakkını
 * `konsey_floor_acquire` ile merkezi alır; konuşmacı sayısı sınırsızdır
 * (sıra/kuyruk yok — parmak basılı olduğu sürece söz sende kalır).
 */

const HEARTBEAT_MS = 30_000;

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribeOwn: (() => void) | null = null;
let joining = false;
/** Parmak basılı kaldığı sürece 'queued' söz hakkı için yeniden deneme kancası. */
let floorRetryTimer: ReturnType<typeof setTimeout> | null = null;
let wantFloor = false;
/** Basış anı: çok kısa dokunuşlarda sözün anında sönmemesi için asgari süre. */
let pressAt = 0;
/** Devam eden acquire çağrısı: bırakış yarışında sözün yetim kalmasını önler. */
let acquireInFlight = false;
/** Kullanıcı ayrılmadan önce görülen uyarıyı tekrar gösterme. */
let kickedOnce = false;
/**
 * Sessiz yeniden bağlanma denemeleri: tek ağ hatasında sonsuza dek
 * susmamak için sınırlı sayıda (AUTO_RESUME_MAX) aralıklı tekrar yapılır;
 * sayaç öne gelişte/başarılı katılımda sıfırlanır.
 */
let autoResumeAttempts = 0;
let autoResumeTimer: ReturnType<typeof setTimeout> | null = null;
const AUTO_RESUME_MAX = 3;
const AUTO_RESUME_DELAY_MS = 15_000;
/** Söz hakkı haritası (user_id → giriş) — ducking'in ekrandan bağımsız kaynağı. */
let floorHolders = new Map<string, FloorEntry>();
let unsubscribeFloor: (() => void) | null = null;

function session() {
  return useKonseySession.getState();
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function stopFloorRetry() {
  if (floorRetryTimer) {
    clearTimeout(floorRetryTimer);
    floorRetryTimer = null;
  }
}

// ---------------------------------------------------------------------------
// Konuşan önceliği (ducking)
// ---------------------------------------------------------------------------

/**
 * Söz haritasından birincil konuşmacıyı hesaplayıp ses yöneticisine
 * uygular. Ekranlardan bağımsızdır: kullanıcı başka sayfadayken bile
 * ilk söz alan tam ses, diğerleri kısık çalar.
 */
function applyDucking() {
  konseyAudio.setPrimarySpeaker(computePrimarySpeaker(floorHolders));
}

/**
 * Tüm `konsey_floor` satırlarını dinler: INSERT/UPDATE haritaya ekler,
 * DELETE düşürür ve önceliği yeniden hesaplar. Üye listesinin debounce'lu
 * tazelemesini beklemez — geçiş ~saniyenin altında duyulur. Üye fetch'leri
 * de `syncKonseySpeakers` ile aynı haritayı sunucu gerçeğiyle uzlaştırır.
 */
function attachFloorWatch() {
  unsubscribeFloor?.();
  unsubscribeFloor = subscribeKonseyFloor({
    onUpsert: (userId, grantedAt) => {
      floorHolders = new Map(floorHolders).set(userId, {
        grantedAt,
        seenAt: Date.now(),
      });
      applyDucking();
    },
    onRemove: (userId) => {
      const next = new Map(floorHolders);
      if (next.delete(userId)) {
        floorHolders = next;
        applyDucking();
      }
    },
  });
}

function detachFloorWatch() {
  unsubscribeFloor?.();
  unsubscribeFloor = null;
  floorHolders = new Map();
  konseyAudio.setPrimarySpeaker(null);
}

/**
 * Üye listesi tazelendiğinde söz haritasını sunucu gerçeğiyle uzlaştırır
 * (baygın üyenin arta kalan satırı, kaçan DELETE olayı, kanal kopması).
 * Katılımcı olmayan izleyicilerin listesi ses durumunu etkilemez.
 */
export function syncKonseySpeakers(members: KonseyMember[] | undefined): void {
  if (session().status !== 'joined') {
    return;
  }
  floorHolders = reconcileFloorMap(floorHolders, members ?? [], Date.now());
  applyDucking();
}

/** Ses ayarları menüsü: tercihi kalıcı store'a yazar + canlı uygular. */
export function setKonseyAudioPrefs(patch: Partial<KonseyAudioPrefs>): void {
  const prefs = useKonseyPrefs.getState();
  if (patch.duckEnabled !== undefined) {
    prefs.setDuckEnabled(patch.duckEnabled);
  }
  if (patch.duckLevel !== undefined) {
    prefs.setDuckLevel(patch.duckLevel);
  }
  if (patch.masterVolume !== undefined) {
    prefs.setMasterVolume(patch.masterVolume);
  }
  konseyAudio.setAudioPrefs(patch);
}

/** Ses çıkışı listesi — menü açılınca sorulur; boşsa bölüm gizlenir. */
export function listKonseyAudioOutputs() {
  return konseyAudio.listAudioOutputs();
}

/** Çıkış seçimi: tercihi saklar ve hemen uygular. */
export function setKonseyOutput(outputId: string): void {
  useKonseyPrefs.getState().setOutputId(outputId);
  void konseyAudio.selectAudioOutput(outputId);
}

/** iOS: sistem rota seçicisi (AirPlay vb.). */
export function showKonseyRoutePicker(): Promise<void> {
  return konseyAudio.showAudioRoutePicker();
}

/**
 * Topluluğa katılır; ses bağlantısı kurulur. Mikrofon otomatik açılmaz.
 * `silent`: otomatik yeniden bağlanma — bildirim kartları bastırılır.
 */
export async function joinKonseySession(opts?: { silent?: boolean }): Promise<boolean> {
  if (joining || session().status !== 'idle') {
    return false;
  }
  joining = true;
  kickedOnce = false;
  const silent = opts?.silent === true;
  const notice = (text: string, tone: 'success' | 'info' | 'error') => {
    if (!silent) {
      session().showNotice(text, tone);
    }
  };
  session().setSession({ status: 'joining', resuming: silent, error: null });
  try {
    if (!konseyAudio.supported) {
      // Desteksiz derlemede (Expo Go) üyelik satırı hiç oluşturulmaz —
      // aksi halde kullanıcı listede kalıcı hayalet olurdu. Mevcut
      // üyelikler korunur: satır yalnızca manuel çıkış/kick ile silinir.
      const message =
        'Konsey sesi bu derlemede desteklenmiyor. Development build (expo-dev-client) gerekiyor.';
      session().setSession({ status: 'idle', resuming: false, error: message });
      notice(message, 'error');
      return false;
    }

    const joined = await joinKonsey();
    if (!joined.ok) {
      session().setSession({ status: 'idle', resuming: false, error: joined.error.message });
      notice(joined.error.message, 'error');
      return false;
    }

    const access = await fetchKonseyAccessToken();
    if (!access.ok) {
      // Üyelik korunur: kalıcı üyelik manuel çıkış/kick dışında silinmez;
      // sonraki öne gelişte resumeKonseyIfMember sessizce yeniden bağlanır.
      session().setSession({ status: 'idle', resuming: false, error: access.error.message });
      notice(access.error.message, 'error');
      return false;
    }

    const connected = await konseyAudio.connect(access.data.url, access.data.token, {
      onDisconnected: (reason) => {
        // Bağlantı düştü: ÜYELİK SATIRI KORUNUR (kalıcı üyelik) — kullanıcı
        // listede baygın görünür; kısa gecikmeyle sessizce yeniden bağlanır.
        if (session().status !== 'joined') {
          return;
        }
        // livekit DisconnectReason (modül tembel yüklendiği için sayısal):
        // 2 = DUPLICATE_IDENTITY, 4 = PARTICIPANT_REMOVED.
        if (reason === 2) {
          // Aynı hesap başka cihazdan/oturumdan katıldı. Otomatik geri
          // bağlanma iki cihaz arasında sonsuz söndürme yarışı yaratır —
          // oturum kapanır, üyelik korunur (kullanıcı isteyince döner).
          void endSession('Konsey bağlantısı başka bir cihazdan alındı.', 'info', false);
          return;
        }
        if (reason === 4) {
          // Moderasyon çıkardı: üye satırı da silinir, sessiz dönüş uygun değil.
          kickedOnce = true;
          void endSession('Konseyden çıkarıldın.', 'info', false);
          return;
        }
        // STATE_MISMATCH, SERVER_SHUTDOWN, SIGNAL_CLOSE vb.: oturum
        // sunucuda düşmüş — taze token ile yeniden katıl.
        void endSession('Konsey bağlantısı koptu.', 'info', false).then(() => {
          setTimeout(() => void resumeKonseyIfMember(), 3000);
        });
      },
      // Reconnect sırasında uygulanan mic değişimleri UI'ı güncel tutsun.
      onMicLive: (live) => {
        if (session().status === 'joined' && session().micLive !== live) {
          session().setSession({ micLive: live });
        }
      },
    });
    if (!connected) {
      // Üyelik korunur (manuel çıkışa kadar kalıcı) — öne gelişte
      // sessiz yeniden bağlanma denemesi bağlantıyı kendisi tazeleyecek.
      const message = 'Ses bağlantısı kurulamadı. Tekrar dene.';
      session().setSession({ status: 'idle', resuming: false, error: message });
      notice(message, 'error');
      return false;
    }

    session().setSession({
      status: 'joined',
      resuming: false,
      canPublish: access.data.canPublish,
      error: null,
    });
    // Tercih: katılımcı sessiz katılmış olabilir.
    const prefs = useKonseyPrefs.getState();
    konseyAudio.setDeafened(prefs.deafened);
    konseyAudio.setAudioPrefs({
      duckEnabled: prefs.duckEnabled,
      duckLevel: prefs.duckLevel,
      masterVolume: prefs.masterVolume,
    });
    // Önceki oturumdan kalan çıkış seçimi (hoparlör/ahize/kulaklık) korunur.
    if (prefs.outputId) {
      void konseyAudio.selectAudioOutput(prefs.outputId);
    }

    // Kalp atışı + kick/ban/söz kaybı realtime dinlemesi.
    void konseyHeartbeat();
    heartbeatTimer = setInterval(() => {
      // Android'de JS timer'ları arka planda da işler: uygulama önde
      // değilse atma — üye listede baygın görünmeli, canlı değil.
      if (AppState.currentState === 'active') {
        void konseyHeartbeat();
        // Bırakış olayı kaybolursa (unmount/navigation) yetim söz/mic
        // kalmasın: istemci konuşmak istemiyorken sunucudaki floor
        // satırını ve mikrofonu geri al.
        const s = session();
        if (s.status === 'joined' && !wantFloor && (s.floor !== 'idle' || s.micLive)) {
          void konseyTalkUp();
        }
      }
    }, HEARTBEAT_MS);
    attachOwnRowWatch();
    // Söz tablosu dinlemesi ducking'i besler — üye listesinden bağımsız,
    // saniyenin altında tepki verir. Realtime yalnızca YENİ olayları
    // verir; katılırken zaten sözde olanlar tek okumayla tohumlanır.
    attachFloorWatch();
    void fetchKonseyMembers().then((members) => {
      if (members.ok) {
        syncKonseySpeakers(members.data);
      }
    });

    if (AppState.currentState !== 'active') {
      // Katılım uygulama arka plandayken tamamlandı: oda açık kalmasın —
      // üyelik korunur, öne gelişte sessizce yeniden bağlanır.
      void konseyAway();
      void endSession(null, 'info', false);
      return true;
    }

    notice(
      access.data.canPublish
        ? 'Konseye katıldın. Basılı tutarak konuşabilirsin.'
        : 'Konseye katıldın — konuşman şu an engelli, dinleyebilirsin.',
      'success',
    );
    haptics.success();
    autoResumeAttempts = 0;
    // Kullanıcı katılma sırasında mikrofona basılı tutuyorduysa sözü hemen
    // iste — basış "joining" sırasında kaybolmasın.
    if (wantFloor) {
      void requestFloorOnce();
    }
    return true;
  } finally {
    joining = false;
  }
}

function attachOwnRowWatch() {
  unsubscribeOwn?.();
  const userId = currentUserId();
  if (!userId) {
    return;
  }
  unsubscribeOwn = subscribeOwnKonseyRows(userId, {
    onMemberRemoved: () => {
      // Üye satırı silindi: kick veya join banı. (kendimiz sildiysek
      // status zaten 'idle'/'leaving' olur — bildirim tekrar etmez)
      if (session().status === 'joined' && !kickedOnce) {
        kickedOnce = true;
        void endSession('Konseyden çıkarıldın.', 'info', false);
      }
    },
    onFloorGranted: () => {
      // Kuyruktan terfi: sunucu tetikleyicisi sırayı bize verdi.
      // Parmak bırakılmışsa sözü hemen iade et — yetim söz (mic kapalı,
      // avatar "konuşuyor" gözüken hayalet) kalmasın.
      if (!wantFloor || session().status !== 'joined') {
        void releaseKonseyFloor();
        return;
      }
      stopFloorRetry();
      session().setSession({ floor: 'granted' });
      haptics.press();
      void konseyAudio.setMicEnabled(true).then((live) => {
        // Basış söz verilirken bırakılmış olabilir — hayalet mic kalmasın.
        if (!wantFloor || session().status !== 'joined') {
          session().setSession({ micLive: false });
          void konseyAudio.setMicEnabled(false);
          void releaseKonseyFloor();
          return;
        }
        announceMicLive(live);
      });
    },
    onFloorRemoved: () => {
      // Söz satırı silindi: moderasyon kesti (cut_speech/ban_speak) veya
      // süresi doldu — DELETE ikisinde de aynı görünür; suçlayıcı değil
      // nötr metin gösterilir. Kendi bırakışımızda floor çoktan 'idle'.
      if (session().floor === 'granted' || session().micLive) {
        const held = wantFloor;
        wantFloor = false;
        stopFloorRetry();
        void konseyAudio.setMicEnabled(false);
        session().setSession({ floor: 'idle', micLive: false });
        if (held) {
          session().showNotice(
            'Konuşma hakkın sona erdi — tekrar konuşmak için basılı tut.',
            'info',
          );
        }
      }
    },
  });
}

/** Mic canlıya geçti: durumu yaz ve kullanıcıya duyurulduğunu bildir. */
function announceMicLive(live: boolean) {
  session().setSession({ micLive: live });
  if (live) {
    session().showNotice('Söz sende — Trabzon seni duyuyor.', 'success');
    return;
  }
  warnMicPermission();
}

/** Söz verildi ama mikrofon açılamadı — çoğu zaman reddedilmiş kayıt izni. */
let micPermWarnedAt = 0;
function warnMicPermission() {
  // Basılı tutulan her turda uyarı yağmasın: tur başına en fazla bir kez.
  if (Date.now() - micPermWarnedAt < 15_000) {
    session().showNotice('Mikrofon açılamadı — izin verildiğinden emin ol.', 'error');
    return;
  }
  micPermWarnedAt = Date.now();
  Alert.alert('Mikrofon izni gerekli', 'Konseyde konuşabilmek için mikrofon izni vermen gerekiyor.', [
    { text: 'Vazgeç', style: 'cancel' },
    { text: 'Ayarları aç', onPress: () => void Linking.openSettings() },
  ]);
}

function currentUserId(): string | null {
  // auth-store döngüsel bağımlılık yaratmasın diye tembel okunur.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const store = require('@/stores/auth-store') as typeof import('@/stores/auth-store');
    return store.useAuthStore.getState().session?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** Oturumu kapatır. `rpcLeave` üyelik satırını da siler (kick'te zaten yok). */
async function endSession(notice: string | null, tone: 'info' | 'error', rpcLeave: boolean) {
  wantFloor = false;
  stopFloorRetry();
  stopHeartbeat();
  detachFloorWatch();
  unsubscribeOwn?.();
  unsubscribeOwn = null;
  session().setSession({ status: 'leaving', resuming: false, floor: 'idle', micLive: false });
  await konseyAudio.disconnect();
  if (rpcLeave) {
    await leaveKonsey().catch(() => undefined);
  }
  session().setSession({ status: 'idle', canPublish: true });
  if (notice) {
    session().showNotice(notice, tone);
  }
}

/** Kullanıcı isteğiyle topluluktan ayrılır. */
export async function leaveKonseySession(): Promise<void> {
  if (session().status === 'idle') {
    // Oturum çoktan kapanmış ama üyelik satırı kalp atışı bitmeden
    // sunucuda duruyor olabilir — yine de temiz çık.
    await leaveKonsey().catch(() => undefined);
    session().showNotice('Konseyden ayrıldın.', 'info');
    return;
  }
  await endSession('Konseyden ayrıldın.', 'info', true);
}

/**
 * Basılı tut & konuş — parmak indi. `wantFloor` basış ANINDA işaretlenir:
 * katılma/istek devam ederken basış kaybolmaz; bırakılınca zincir kırılır.
 */
export async function konseyTalkDown(): Promise<void> {
  wantFloor = true;
  pressAt = Date.now();
  if (session().status === 'idle') {
    const ok = await joinKonseySession();
    if (!ok || session().status !== 'joined') {
      // Katılamadıysa veya parmak çoktan kalktıysa niyeti temizle.
      wantFloor = false;
      return;
    }
    // joinKonseySession kuyrukta isteği zaten tetikledi (wantFloor kancası).
    return;
  }
  if (session().status !== 'joined') {
    // 'joining' sürüyor: wantFloor kancası katılım bitince sözü isteyecek.
    return;
  }
  if (!session().canPublish) {
    wantFloor = false;
    session().showNotice('Konuşman şu an engelli; dinlemeye devam edebilirsin.', 'info');
    return;
  }
  await requestFloorOnce();
}

async function requestFloorOnce(): Promise<void> {
  if (!wantFloor || session().status !== 'joined' || acquireInFlight) {
    return;
  }
  acquireInFlight = true;
  const result = await acquireKonseyFloor();
  acquireInFlight = false;
  if (!wantFloor || session().status !== 'joined') {
    // Bırakış acquire'dan önce geldi: söz/kuyruk insert'i release'in
    // ARDINDAN düşmüş olabilir — yetim satır kalmasın diye yeniden iade et.
    if (result.ok && result.data === 'granted') {
      await releaseKonseyFloor();
    }
    return;
  }
  if (!result.ok) {
    wantFloor = false;
    session().setSession({ floor: 'idle' });
    session().showNotice(result.error.message, 'error');
    return;
  }
  if (result.data === 'granted') {
    session().setSession({ floor: 'granted' });
    haptics.press();
    const live = await konseyAudio.setMicEnabled(true);
    // Basış mic açılırken bırakılmış olabilir — hayalet mic kalmasın.
    if (!wantFloor || session().status !== 'joined') {
      session().setSession({ micLive: false });
      await konseyAudio.setMicEnabled(false);
      await releaseKonseyFloor();
      return;
    }
    announceMicLive(live);
    return;
  }
  // Geriye dönük uyumluluk: eski sunucu 'queued' dönerse parmak basılı
  // kaldıkça seyrek yeniden dene (yeni sunucu sınırsızdır, gelmez).
  session().setSession({ floor: 'queued' });
  stopFloorRetry();
  floorRetryTimer = setTimeout(() => void requestFloorOnce(), 12_000 + Math.random() * 8_000);
}

/**
 * Parmak bırakıldı: mikrofon kapanır, söz hakkı VE kuyruk satırı iade
 * edilir. Çok kısa dokunuşlarda (<700 ms) iade bir an bekler — dokunuşun
 * algılanmadığı hissini önler; acquire yarışı serbest bırakılır.
 */
export async function konseyTalkUp(): Promise<void> {
  wantFloor = false;
  stopFloorRetry();
  const floorBusy =
    session().floor !== 'idle' || session().micLive || acquireInFlight;
  const wait = Math.max(0, 700 - (Date.now() - pressAt));
  if (wait > 0 && floorBusy) {
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  await konseyAudio.setMicEnabled(false);
  session().setSession({ floor: 'idle', micLive: false });
  // Kuyrukta bekliyorsa satırı da siler; söz yoksa zararsız no-op.
  await releaseKonseyFloor();
}

/** "Sesi kapat / aç": ses aboneliği tercihi — animasyon ve üyelik korunur. */
export function setKonseyDeafened(deafened: boolean): void {
  useKonseyPrefs.getState().setDeafened(deafened);
  konseyAudio.setDeafened(deafened);
  session().showNotice(
    deafened ? 'Konsey sesi kapatıldı. Konuşanları görmeye devam edersin.' : 'Konsey sesi açıldı.',
    'info',
  );
}

/** "Konsey'i gizle": yalnızca görünürlük tercihi; üyelik sürer. */
export function setKonseyHidden(hidden: boolean): void {
  useKonseyPrefs.getState().setHidden(hidden);
  session().showNotice(
    hidden ? 'Konsey gizlendi — ana menüden yeniden açabilirsin.' : 'Konsey tekrar görünür.',
    'info',
  );
}

/**
 * Kalıcı üyelik: üyelik satırı duruyorsa (manuel ayrılma/kick yok) ve
 * oturum kapalıysa sessizce yeniden bağlan. Uygulama açılışı, öne geliş
 * ve beklenmedik kopuş sonrası çağrılır; tek indeksli üyelik okuması +
 * 'joining' kilidi sayesinde yük bindirmez, döngü oluşmaz.
 */
export async function resumeKonseyIfMember(): Promise<void> {
  const uid = currentUserId();
  if (
    !uid ||
    autoResumeAttempts >= AUTO_RESUME_MAX ||
    joining ||
    session().status !== 'idle'
  ) {
    return;
  }
  const member = await fetchKonseyMembership(uid);
  if (!member || joining || session().status !== 'idle') {
    return;
  }
  const ok = await joinKonseySession({ silent: true });
  if (ok) {
    autoResumeAttempts = 0;
    return;
  }
  autoResumeAttempts += 1;
  // Geçici ağ kopmasında odasiz kalmamak için aralıklı tekrar dene —
  // üst sınır ve AppState kontrolü döngüyü/pil tüketimini engeller.
  if (autoResumeAttempts < AUTO_RESUME_MAX) {
    if (autoResumeTimer) {
      clearTimeout(autoResumeTimer);
    }
    autoResumeTimer = setTimeout(() => {
      autoResumeTimer = null;
      if (AppState.currentState === 'active' && session().status === 'idle') {
        void resumeKonseyIfMember();
      }
    }, AUTO_RESUME_DELAY_MS);
  }
}

/**
 * Uygulama durumunu izler: öne gelişte kalp atışını/ses oturumunu tazeler,
 * arka plana geçişte üyeyi anında baygın işaretler — listedeki avatar
 * diğer izleyenlerde bekletilmeden soluklaşır (RPC ulaşamazsa 90 sn'lik
 * last_seen eşiği yedek olarak devrededir).
 */
export function attachKonseyAppState(): () => void {
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') {
      if (session().status === 'joined') {
        // Basılı tut niyeti arka planda süremez: retry timer'ı Android'de
        // işlemeye devam edip baygın üyeye söz/kuyruk açmasın.
        wantFloor = false;
        stopFloorRetry();
        // Söz satırı sunucuda silinir (konsey_away); mikrofonu da hemen
        // kapat — realtime DELETE kaçarsa mic yayında kalmasın.
        void konseyAudio.setMicEnabled(false);
        session().setSession({ floor: 'idle', micLive: false });
        void konseyAway();
        // Ses odası da kapatılır: aksi halde arka planda LiveKit bağlı
        // kalıp konuşanların sesini çözmeye devam ediyor (ısınma + ağ).
        // rpcLeave=false — üyelik satırı korunur, listede baygın görünür;
        // öne gelişte resumeKonseyIfMember sessizce yeniden bağlanır.
        void endSession(null, 'info', false).then(() => {
          // Koparma sırasında uygulama öne döndüyse (kısa arka plan
          // gezisi) oturumu aynı anda geri kur.
          if (AppState.currentState === 'active') {
            void resumeKonseyIfMember();
          }
        });
      }
      return;
    }
    if (session().status === 'joined') {
      void konseyHeartbeat();
      return;
    }
    // Öne gelişte taze deneme hakkı: sayaç ve bekleyen tekrar sıfırlanır.
    autoResumeAttempts = 0;
    if (autoResumeTimer) {
      clearTimeout(autoResumeTimer);
      autoResumeTimer = null;
    }
    void resumeKonseyIfMember();
  });
  return () => subscription.remove();
}

/** Oturum kapanırken güvenlik ağı: hesap değişiminde ses kesilir;
    üyelik satırı kalır (yeniden girişte otomatik bağlanır). */
export async function resetKonseySession(): Promise<void> {
  if (session().status === 'idle') {
    return;
  }
  await endSession(null, 'info', false);
}
