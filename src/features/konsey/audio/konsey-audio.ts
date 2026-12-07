import { Platform } from 'react-native';

import { expoAudioModule } from '../../messaging/voice/expo-audio';

import type {
  DisconnectReason,
  Room,
  RemoteTrack,
  RemoteTrackPublication,
} from 'livekit-client';

type LiveKitClient = typeof import('livekit-client');
type LiveKitNativeModule = typeof import('@livekit/react-native');

/**
 * KONSEY ses oturumu — UI'dan bağımsız çalışan headless LiveKit yöneticisi.
 *
 * Tek genel oda (`konsey-main`); video hiç yayınlanmaz/abone olunmaz.
 * - Native: `@livekit/react-native` VE `livekit-client` tembel yüklenir.
 *   İkisi de statik import edilirse Expo Go'da bundle çöker (native
 *   WebRTC modülü yok); `supported=false` döner ve UI bilgilendirir.
 *   registerGlobals sonrası uzak ses izleri native WebRTC playout ile
 *   otomatik çalar.
 * - Web: uzak ses izleri <audio> öğelerine bağlanır; kullanıcı "Katıl"a
 *   dokunarak oturumu başlattığı için startAudio jesti zaten mevcut.
 * - `setDeafened`: ses aboneliği kesilir/yeniden açılır — konuşan
 *   animasyonu (konsey_floor) bundan bağımsız görünmeye devam eder.
 */

let clientModule: LiveKitClient | null | undefined;
let nativeModule: LiveKitNativeModule | null | undefined;
let livekitGlobalsReady = false;

function loadClient(): LiveKitClient | null {
  if (clientModule !== undefined) {
    return clientModule;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo Go'da statik import bundle'i cokertebilir; tembel yukleme zorunlu
    clientModule = require('livekit-client') as LiveKitClient;
  } catch {
    clientModule = null;
  }
  return clientModule;
}

function loadNative(): LiveKitNativeModule | null {
  if (Platform.OS === 'web') {
    return null;
  }
  if (nativeModule !== undefined) {
    return nativeModule;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- native modul yoksa statik import bundle'i cokertiyor
    nativeModule = require('@livekit/react-native') as LiveKitNativeModule;
  } catch {
    if (__DEV__) {
      console.warn(
        '[konsey-audio] @livekit/react-native yuklenemedi; Konsey sesi bu derlemede devre disi. Development build (expo-dev-client) gerekiyor.',
      );
    }
    nativeModule = null;
  }
  return nativeModule;
}

function ensureLiveKit(): LiveKitClient | null {
  const client = loadClient();
  if (!client) {
    return null;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- saf JS yardimci; Expo Go'da statik import'a gerek yok
  (require('@/utils/livekit-log-filter') as typeof import('@/utils/livekit-log-filter'))
    .installLiveKitLogFilter(client);
  if (Platform.OS === 'web') {
    return client;
  }
  if (livekitGlobalsReady) {
    return client;
  }
  if (!loadNative()) {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const globals = require('@/utils/livekit-globals') as typeof import('@/utils/livekit-globals');
    globals.setupLiveKitGlobals();
    livekitGlobalsReady = true;
    return client;
  } catch {
    return null;
  }
}

export type KonseyAudioEvents = {
  /** Oda bağlantısı koptu (kick, ağ kesintisi, token düşmesi). */
  onDisconnected?: (reason?: DisconnectReason) => void;
  /** Bağlantı durumu değişti. */
  onConnectionChange?: (connected: boolean) => void;
  /** Mikrofonun gerçek yayın durumu değişti (gecikmeli uygulama dahil). */
  onMicLive?: (live: boolean) => void;
};

/** Ses ayarları menüsünün kullanıcı tercihleri (kalıcı store'dan beslenir). */
export type KonseyAudioPrefs = {
  /** "Konuşan önceliği": ilk söz alan tam ses, diğerleri kısılır. */
  duckEnabled: boolean;
  /** Öncelikli olmayan konuşmacıların seviyesi (0–1). */
  duckLevel: number;
  /** Tüm uzak seslerin ana seviyesi (0–1). */
  masterVolume: number;
};

/** Listeleme için tek ses çıkışı. */
export type KonseyAudioOutput = { id: string; label: string };

/** Native `AudioSession.getAudioOutputs` kimliklerinin Türkçe etiketleri. */
const OUTPUT_LABELS: Record<string, string> = {
  speaker: 'Hoparlör',
  earpiece: 'Ahize',
  headset: 'Kablolu kulaklık',
  bluetooth: 'Bluetooth',
  // iOS: yönlendirme sınırlı — yalnızca bu iki seçenek gelir.
  default: 'Varsayılan çıkış',
  force_speaker: 'Hoparlör',
};

export class KonseyAudio {
  private lk: LiveKitClient | null = null;
  private room: Room | null = null;
  private events: KonseyAudioEvents = {};
  private deafened = false;
  /** İstenen mikrofon durumu: bağlantı kopukken gelen aç/kapa bağlanınca uygulanır. */
  private micWanted = false;
  /** "İlk basan tam ses": en erken söz alan üyenin uid'si. Diğerleri kısılır. */
  private primarySpeakerId: string | null = null;
  private audioPrefs: KonseyAudioPrefs = {
    duckEnabled: true,
    duckLevel: 0.35,
    masterVolume: 1,
  };
  private audioElements: HTMLMediaElement[] = [];
  /**
   * Android ses profili: dinleme 'media' (medya ses düzeyi + normal mod);
   * söz alıp konuşurken 'communication' (donanım AEC/NS + düşük gecikme).
   * 'communication'da uzak sesler arama hacmiyle kısık çalıyordu ve
   * expo-audio'nun MODE_NORMAL sıfırlaması odayı sessizliğe gömüyordu —
   * dinleme profili medya olduğundan bu sıfırlamalar artık zararsız.
   */
  private audioProfile: 'media' | 'communication' = 'media';

  get connected(): boolean {
    return Boolean(
      this.lk && this.room && this.room.state === this.lk.ConnectionState.Connected,
    );
  }

  /** Native modül yoksa (Expo Go) false döner — UI bilgilendirme gösterir. */
  get supported(): boolean {
    return ensureLiveKit() !== null;
  }

  async connect(
    serverUrl: string,
    token: string,
    events: KonseyAudioEvents = {},
  ): Promise<boolean> {
    const lk = ensureLiveKit();
    if (!lk) {
      return false;
    }
    this.lk = lk;
    await this.disconnect();
    this.lk = lk;

    const room = new lk.Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    this.events = events;

    room
      .on(lk.RoomEvent.TrackSubscribed, (track, publication) =>
        this.onRemoteSubscribed(track as RemoteTrack, publication as RemoteTrackPublication),
      )
      .on(lk.RoomEvent.TrackUnsubscribed, (track) =>
        this.onRemoteUnsubscribed(track as RemoteTrack),
      )
      .on(lk.RoomEvent.TrackMuted, (publication, participant) => {
        // Moderasyon mic'i sunucuda kapattıysa aboneliği de kes — boş paket akmasın.
        if (
          publication.source === lk.Track.Source.Microphone &&
          this.deafened &&
          participant &&
          !(participant as { isLocal?: boolean }).isLocal
        ) {
          (publication as RemoteTrackPublication).setSubscribed?.(false);
        }
      })
      .on(lk.RoomEvent.Disconnected, (reason?: DisconnectReason) => {
        events.onConnectionChange?.(false);
        events.onDisconnected?.(reason);
      })
      .on(lk.RoomEvent.ConnectionStateChanged, (state) => {
        events.onConnectionChange?.(state === lk.ConnectionState.Connected);
        if (state === lk.ConnectionState.Connected) {
          this.applyMicWanted();
        }
      });

    // Native'de ses oturumu bağlanmadan önce yapılandırılır. Dinleme
    // 'media' profilinde başlar: uzak sesler medya ses düzeyiyle (tam
    // kademe) çalar; söz alınınca 'communication'a geçilir.
    await this.setAudioProfile('media');

    try {
      // Sessiz katılımda (deafened) uzak ses izleri hiç abone edilmez:
      // autoSubscribe=false ile WebRTC decode/oynatma ısınması başlamaz;
      // kullanıcı "Sesi aç" dediğinde setSubscribed(true) izleri açar.
      await room.connect(serverUrl, token, { autoSubscribe: !this.deafened });
    } catch {
      // Başarısız odada dinleyici kalmasın; motor zaten kapanıyor.
      room.removeAllListeners();
      await room.disconnect().catch(() => undefined);
      this.room = null;
      // setAudioProfile('media') room.connect'ten ÖNCE iOS audio session'ı
      // aktive eder; bağlantı düşerse session açık kalırsa AVAudioSession
      // gereksiz aktif kalır (ısınma + mikrofon göstergesi). Temizle.
      const native = loadNative();
      if (native) {
        await native.AudioSession.stopAudioSession().catch(() => undefined);
      }
      return false;
    }

    if (Platform.OS === 'web') {
      await room.startAudio().catch(() => undefined);
    }

    // Sessiz katılım: bağlanmadan önce deafen işaretliydiyse ses izlerini kapat.
    if (this.deafened) {
      this.applyDeafenToAll(true);
    }
    return true;
  }

  async disconnect(): Promise<void> {
    const room = this.room;
    this.room = null;
    this.events = {};
    this.micWanted = false;
    this.primarySpeakerId = null;
    this.audioProfile = 'media';
    for (const element of this.audioElements) {
      element.remove();
    }
    this.audioElements = [];
    if (room) {
      room.removeAllListeners();
      await room.disconnect().catch(() => undefined);
    }
    const native = loadNative();
    if (native) {
      await native.AudioSession.stopAudioSession().catch(() => undefined);
    }
  }

  /** Basılı tut & konuş: mikrofon yayını aç/kapat (token canPublish vermeli).
      Bağlantı kopuksa istek kaydedilir; Connected olunca applyMicWanted uygular —
      yoksa reconnect ortasında "kapat" kaybolur ve söz bitmişken yayın sürer. */
  async setMicEnabled(enabled: boolean): Promise<boolean> {
    const lk = this.lk;
    const room = this.room;
    this.micWanted = enabled;
    if (!lk || !room || room.state !== lk.ConnectionState.Connected) {
      return false;
    }
    try {
      // expo-audio/expo-av gibi modüller Android'de AudioManager.mode'u
      // MODE_NORMAL'e çeker (her setAudioModeAsync çağrısında). Bağlanma
      // anından sonra mod ezildiyse mic düşük kazançlı kayıt yolunda kalır —
      // karşı tarafa ses neredeyse gitmez. Açmadan hemen önce profili
      // yeniden uygulamak oturumu düzeltir.
      if (enabled) {
        // Android'de RECORD_AUDIO iznini WebRTC kendisi istemez; izin
        // hiç verilmediyse mic "açık" görünür ama kare akmaz — ses
        // karşıya ulaşmaz. Konsey akışı izni başka yerde istemediği
        // için ilk söz alışta burada istenir.
        if (!(await this.ensureMicPermission())) {
          this.events.onMicLive?.(false);
          return false;
        }
        if (!this.micWanted || room !== this.room) return false;
        // Konuşma profili mic açılmadan ÖNCE kurulur: WebRTC capture
        // yolu voice-communication işlemcisine (AEC/NS) bu modda geçer.
        await this.setAudioProfile('communication');
        if (!this.micWanted || room !== this.room) return false;
      }
      await room.localParticipant.setMicrophoneEnabled(enabled);
      if (!enabled) {
        // Söz bırakıldı: dinleme medya ses düzeyine geri döner.
        await this.setAudioProfile('media');
      }
      const live = room.localParticipant.isMicrophoneEnabled;
      this.events.onMicLive?.(live);
      return live === enabled;
    } catch {
      return false;
    }
  }

  /**
   * Android'de ses profili + oturum; tekrar çağrı güvenli. 'media'
   * dinleme (ses düzeyi medya kademesi), 'communication' konuşma
   * (AEC/NS + arama yönlendirmesi). Aynı profildeyken yeniden uygulanır —
   * başka modüllerin (expo-audio) AudioManager.mode sıfırlamasına karşı
   * oturumu düzeltir.
   */
  private async setAudioProfile(profile: 'media' | 'communication'): Promise<void> {
    const native = loadNative();
    if (!native) {
      return;
    }
    try {
      await native.AudioSession.configureAudio({
        android: {
          // Native taraf seçenekleri yalnızca `audioTypeOptions`
          // altında okur; düz serilirse preset sessizce yok sayılır.
          audioTypeOptions: {
            ...(profile === 'communication'
              ? native.AndroidAudioTypePresets.communication
              : native.AndroidAudioTypePresets.media),
            manageAudioFocus: false,
          },
        },
      });
      await native.AudioSession.startAudioSession();
      this.audioProfile = profile;
    } catch {
      // Oturum açılamazsa bağlantı yine kurulur; ses takılabilir.
    }
  }

  /**
   * Başka bir modül (sesli mesaj kaydı vb.) Android ses modunu ezdiğinde
   * konsey oturumunu mevcut profile geri çeker. Bağlı değilse no-op.
   */
  async reassertAudioProfile(): Promise<void> {
    if (this.connected) {
      await this.setAudioProfile(this.audioProfile);
    }
  }

  /** Mikrofon izni; expo-audio modülü yoksa WebRTC davranışına bırakılır. */
  private async ensureMicPermission(): Promise<boolean> {
    if (Platform.OS === 'web') {
      return true;
    }
    try {
      const audio = expoAudioModule();
      if (!audio) {
        return true;
      }
      const current = await audio.getRecordingPermissionsAsync();
      if (current.granted) {
        return true;
      }
      const response = await audio.requestRecordingPermissionsAsync();
      return response.granted;
    } catch {
      return true;
    }
  }

  /** Bağlantı yeniden kurulduğunda istenen mikrofon durumunu uygular. */
  private applyMicWanted(): void {
    const lk = this.lk;
    const room = this.room;
    if (!lk || !room || room.state !== lk.ConnectionState.Connected) {
      return;
    }
    if (room.localParticipant.isMicrophoneEnabled === this.micWanted) {
      return;
    }
    void this.setMicEnabled(this.micWanted);
  }

  /** "Sesi kapat": tüm uzak mikrofon izlerinin aboneliğini kes/aç. */
  setDeafened(deafened: boolean): void {
    this.deafened = deafened;
    this.applyDeafenToAll(deafened);
  }

  /**
   * Konuşan önceliği (ducking): `identity` boş değilse o konuşmacı tam
   * ses, diğer aktif konuşmacılar `duckLevel` çalar. İlk söz alan en
   * yüksek duyulur; bıraktığında liste güncellenince bir sonraki tam
   * ses olur. null → kural yok, herkes eşit.
   */
  setPrimarySpeaker(identity: string | null): void {
    this.primarySpeakerId = identity;
    this.applyVolumes();
  }

  /** Ses ayarları menüsünden gelen tercihler; değişim anında uygulanır. */
  setAudioPrefs(patch: Partial<KonseyAudioPrefs>): void {
    this.audioPrefs = { ...this.audioPrefs, ...patch };
    this.applyVolumes();
  }

  /**
   * Kullanılabilir ses çıkışları. Native'de oturum açıkken (hoparlör,
   * ahize, kulaklık, bluetooth); web'de bağlı oda varken çıkış
   * aygıtlarını döndürür.
   */
  async listAudioOutputs(): Promise<KonseyAudioOutput[]> {
    const native = loadNative();
    if (native) {
      const ids = await native.AudioSession.getAudioOutputs().catch(() => [] as string[]);
      return ids.map((id) => ({ id, label: OUTPUT_LABELS[id] ?? id }));
    }
    if (Platform.OS === 'web' && this.lk) {
      const devices = await this.lk.Room.getLocalDevices('audiooutput').catch(
        () => [] as MediaDeviceInfo[],
      );
      return devices
        .filter((device) => device.deviceId)
        .map((device) => ({
          id: device.deviceId,
          label: device.label || 'Ses çıkışı',
        }));
    }
    return [];
  }

  /** Çıkışı elle seçer (tercih kalıcıdır; yeniden bağlanınca uygulanır). */
  async selectAudioOutput(deviceId: string): Promise<boolean> {
    const native = loadNative();
    if (native) {
      return native.AudioSession.selectAudioOutput(deviceId)
        .then(() => true)
        .catch(() => false);
    }
    const room = this.room;
    if (Platform.OS === 'web' && room) {
      try {
        await room.switchActiveDevice('audiooutput', deviceId);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /** iOS: sistem rota seçicisini açar (AirPlay vb.). */
  async showAudioRoutePicker(): Promise<void> {
    const native = loadNative();
    if (!native) {
      return;
    }
    await native.AudioSession.showAudioRoutePicker().catch(() => undefined);
  }

  private applyVolumes(): void {
    const lk = this.lk;
    const room = this.room;
    if (!lk || !room) {
      return;
    }
    const prefs = this.audioPrefs;
    const primary = prefs.duckEnabled ? this.primarySpeakerId : null;
    const master = Math.min(1, Math.max(0, prefs.masterVolume));
    for (const participant of room.remoteParticipants.values()) {
      const ducked = primary !== null && participant.identity !== primary;
      const volume = master * (ducked ? prefs.duckLevel : 1);
      for (const publication of participant.trackPublications.values()) {
        const track = publication.track;
        if (track && publication.kind === lk.Track.Kind.Audio) {
          (track as unknown as { setVolume?: (volume: number) => void }).setVolume?.(volume);
        }
      }
    }
  }

  private applyDeafenToAll(deafened: boolean): void {
    const lk = this.lk;
    const room = this.room;
    if (!lk || !room) {
      return;
    }
    for (const participant of room.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        if (publication.kind === lk.Track.Kind.Audio) {
          publication.setSubscribed(!deafened);
        }
      }
    }
  }

  private onRemoteSubscribed(track: RemoteTrack, publication: RemoteTrackPublication) {
    const lk = this.lk;
    if (!lk) {
      return;
    }
    if (track.kind !== lk.Track.Kind.Audio) {
      // KONSEY ses odasıdır; beklenmedik video izi hiç oynatılmasın.
      publication.setSubscribed(false);
      return;
    }
    if (this.deafened) {
      publication.setSubscribed(false);
      return;
    }
    if (Platform.OS === 'web') {
      const element = track.attach();
      element.autoplay = true;
      element.style.display = 'none';
      document.body.appendChild(element);
      this.audioElements.push(element);
    }
    // Yeni katılan konuşmacıya da öncelik kuralı uygulanır.
    this.applyVolumes();
  }

  private onRemoteUnsubscribed(track: RemoteTrack) {
    for (const element of track.detach()) {
      element.remove();
      const index = this.audioElements.indexOf(element as HTMLMediaElement);
      if (index >= 0) {
        this.audioElements.splice(index, 1);
      }
    }
  }
}

/** Tek genel oturum — uygulama genelinde paylaşılan tek örnek. */
export const konseyAudio = new KonseyAudio();

/**
 * Açılış ısıtması: tembel LiveKit modüllerini ve WebRTC köprüsünü ilk
 * kullanımdan önce kurar — "Katıl" / basılı tut & konuş anında beklemez.
 * Expo Go'da native modül yoksa no-op'a yakın çalışır (supported=false).
 */
export function warmKonseyAudio(): boolean {
  return ensureLiveKit() !== null;
}
