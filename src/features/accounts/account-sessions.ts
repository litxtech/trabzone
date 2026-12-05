import AsyncStorage from '@react-native-async-storage/async-storage';
import type { QueryClient } from '@tanstack/react-query';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { create } from 'zustand';

import { restoreQueryCache } from '@/providers/query-persistence';
import { hydrateAccountProfiles } from '@/features/accounts/account-profile-cache';
import { fetchMyProfile } from '@/features/profile/services/profile-service';
import { secureStorage } from '@/services/storage/secure-storage';
import { supabase } from '@/services/supabase/client';

/**
 * Çoklu hesap yönetimi.
 *
 * Supabase Auth tek bir oturum saklar (`trabzone.auth.session`). Bu modül
 * her hesabın oturum JSON'unu SecureStore'da ayrı anahtarda tutar
 * (`trabzone.account.session.<userId>`); geçiş `setSession` ile yapılır,
 * böylece hesap değiştirmek diğer oturumları kapatmaz.
 *
 * - `syncAccountAuth` auth-store'un onAuthStateChange akışına bağlıdır:
 *   her oturum olayında aktif hesabın jetonu tazelenir; farklı bir hesapla
 *   giriş yapıldığında önceki hesabın oturumu bellekteki son kopyadan
 *   kendi anahtarına yazılır (Supabase depolamayı çoktan ezmiştir ama
 *   `Session` nesnesi bellekte durur).
 * - `switchToAccount` kayıtlı oturumu geri yükler; oturum ölüyse
 *   `no_session` döner ve kullanıcıdan yeniden giriş istenir.
 * - Hesap listesi (e-posta, ad, avatar) `hasSession` bayrağıyla birlikte
 *   AsyncStorage'da tutulur; jetonlar yalnızca SecureStore'dadır.
 *
 * `kind` alanı gelecekteki Business Account türü için ayrılmıştır;
 * şu an yalnızca 'personal' yazılır.
 */

export type AccountKind = 'personal' | 'business';

export type LinkedAccount = {
  userId: string;
  email: string | null;
  name: string;
  username: string | null;
  avatarPath: string | null;
  kind: AccountKind;
  hasSession: boolean;
  lastUsedAt: number;
  /** Son bilinen okunmamış bildirim sayısı (hesap seçicide rozet). */
  unreadNotifications: number | null;
  unreadCountAt: number | null;
};

type AccountState = {
  accounts: LinkedAccount[];
  hydrated: boolean;
  hydrate: () => Promise<void>;
  upsert: (input: Partial<LinkedAccount> & { userId: string }) => void;
  markUsed: (userId: string) => void;
  setSessionFlag: (userId: string, hasSession: boolean) => void;
  /** Okunmamış bildirim sayısını kayıt defterine yazar (seçicide rozet). */
  setUnreadCount: (userId: string, count: number) => void;
  remove: (userId: string) => void;
  clearAll: () => void;
};

const REGISTRY_KEY = 'trabzone.accounts.v1';
const MAX_ACCOUNTS = 8;
const sessionKey = (userId: string) => `trabzone.account.session.${userId}`;

const asString = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

function sanitizeAccount(value: unknown): LinkedAccount | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const userId = asString(record.userId);
  if (!userId) {
    return null;
  }
  return {
    userId,
    email: asString(record.email)?.toLowerCase() ?? null,
    name: asString(record.name) ?? '',
    username: asString(record.username),
    avatarPath: asString(record.avatarPath),
    kind: record.kind === 'business' ? 'business' : 'personal',
    hasSession: record.hasSession === true,
    lastUsedAt: typeof record.lastUsedAt === 'number' ? record.lastUsedAt : Date.now(),
    unreadNotifications:
      typeof record.unreadNotifications === 'number' ? record.unreadNotifications : null,
    unreadCountAt: typeof record.unreadCountAt === 'number' ? record.unreadCountAt : null,
  };
}

function sessionMeta(
  session: Session,
): Omit<
  LinkedAccount,
  'hasSession' | 'lastUsedAt' | 'kind' | 'unreadNotifications' | 'unreadCountAt'
> {
  const meta = (session.user.user_metadata ?? {}) as Record<string, unknown>;
  const name = [asString(meta.first_name), asString(meta.last_name)]
    .filter((part): part is string => Boolean(part))
    .join(' ');
  return {
    userId: session.user.id,
    email: asString(session.user.email)?.toLowerCase() ?? null,
    name: name || asString(meta.username) || asString(session.user.email) || '',
    username: asString(meta.username),
    avatarPath: asString(meta.avatar_path) ?? asString(meta.avatarPath),
  };
}

function persist(accounts: LinkedAccount[]) {
  AsyncStorage.setItem(REGISTRY_KEY, JSON.stringify(accounts)).catch(() => {
    // Liste yazılamazsa bellek içi durum korunur; oturumlar etkilenmez.
  });
}

let hydration: Promise<void> | null = null;

export const useAccountStore = create<AccountState>()((set, get) => ({
  accounts: [],
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) {
      return Promise.resolve();
    }
    if (hydration) {
      return hydration;
    }
    hydration = (async () => {
      let loaded: LinkedAccount[] = [];
      try {
        const raw = await AsyncStorage.getItem(REGISTRY_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) {
          loaded = parsed
            .map(sanitizeAccount)
            .filter((item): item is LinkedAccount => item !== null);
        }
      } catch {
        loaded = [];
      } finally {
        hydration = null;
      }
      set({ hydrated: true, accounts: loaded });
    })();
    return hydration;
  },

  upsert: (input) => {
    void get()
      .hydrate()
      .then(() => {
        const current = get().accounts;
        const existing = current.find((account) => account.userId === input.userId);
        const next: LinkedAccount = {
          userId: input.userId,
          email: input.email ?? existing?.email ?? null,
          name: input.name ?? existing?.name ?? '',
          username: input.username ?? existing?.username ?? null,
          avatarPath: input.avatarPath ?? existing?.avatarPath ?? null,
          kind: input.kind ?? existing?.kind ?? 'personal',
          unreadNotifications:
            input.unreadNotifications ?? existing?.unreadNotifications ?? null,
          unreadCountAt: input.unreadCountAt ?? existing?.unreadCountAt ?? null,
          hasSession: input.hasSession ?? existing?.hasSession ?? false,
          lastUsedAt: input.lastUsedAt ?? Date.now(),
        };
        const merged = [
          ...current.filter((account) => account.userId !== input.userId),
          next,
        ]
          .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
          .slice(0, MAX_ACCOUNTS);
        set({ accounts: merged });
        persist(merged);
      });
  },

  markUsed: (userId) => {
    const current = get().accounts;
    const next = current.map((account) =>
      account.userId === userId ? { ...account, lastUsedAt: Date.now() } : account,
    );
    set({ accounts: next });
    persist(next);
  },

  setSessionFlag: (userId, hasSession) => {
    const current = get().accounts;
    if (!current.some((account) => account.userId === userId)) {
      return;
    }
    const next = current.map((account) =>
      account.userId === userId ? { ...account, hasSession } : account,
    );
    set({ accounts: next });
    persist(next);
  },

  setUnreadCount: (userId, count) => {
    const current = get().accounts;
    const existing = current.find((account) => account.userId === userId);
    if (!existing || existing.unreadNotifications === count) {
      return;
    }
    const now = Date.now();
    const next = current.map((account) =>
      account.userId === userId
        ? { ...account, unreadNotifications: count, unreadCountAt: now }
        : account,
    );
    set({ accounts: next });
    persist(next);
  },

  remove: (userId) => {
    const next = get().accounts.filter((account) => account.userId !== userId);
    set({ accounts: next });
    persist(next);
  },

  clearAll: () => {
    set({ accounts: [], hydrated: true });
    AsyncStorage.removeItem(REGISTRY_KEY).catch(() => undefined);
  },
}));

// ---------------------------------------------------------------------------
// Oturum snapshot'ları (SecureStore)
// ---------------------------------------------------------------------------

export async function saveAccountSession(session: Session): Promise<void> {
  const uid = session.user?.id;
  if (!uid) {
    return;
  }
  try {
    await secureStorage.setItem(sessionKey(uid), JSON.stringify(session));
    useAccountStore.getState().upsert({ ...sessionMeta(session), hasSession: true });
  } catch {
    // Güvenli depo yazamazsa oturum yalnızca Supabase'in kendi deposunda kalır.
  }
}

export async function loadAccountSession(userId: string): Promise<Session | null> {
  try {
    const raw = await secureStorage.getItem(sessionKey(userId));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Session;
    return parsed?.access_token && parsed?.refresh_token ? parsed : null;
  } catch {
    return null;
  }
}

export async function dropAccountSession(userId: string): Promise<void> {
  try {
    await secureStorage.removeItem(sessionKey(userId));
  } catch {
    // yok say
  }
  useAccountStore.getState().setSessionFlag(userId, false);
}

export async function accountHasSession(userId: string): Promise<boolean> {
  return (await loadAccountSession(userId)) !== null;
}

// ---------------------------------------------------------------------------
// Auth-state senkronu
// ---------------------------------------------------------------------------

/**
 * auth-store'un `onAuthStateChange` aboneliğinden çağrılır. Bellekteki son
 * oturumu takip eder: farklı bir hesapla giriş yapıldığında (Supabase
 * deposu çoktan yeni oturumla ezilmiş olsa bile) önceki hesabın jetonu
 * kendi SecureStore anahtarına yazılır.
 */
let lastSession: Session | null = null;
let syncQueue: Promise<void> = Promise.resolve();

export function syncAccountAuth(event: AuthChangeEvent, session: Session | null): void {
  // Olaylar sırayla işlensin; eşzamanlı TOKEN_REFRESHED + SIGNED_IN
  // yazımları birbirini ezmesin.
  syncQueue = syncQueue.then(() => applyAuthEvent(event, session)).catch(() => undefined);
}

async function applyAuthEvent(event: AuthChangeEvent, session: Session | null): Promise<void> {
  const store = useAccountStore.getState();
  const uid = session?.user?.id ?? null;

  if (!session || !uid) {
    if (event === 'SIGNED_OUT' && lastSession?.user?.id) {
      // Çıkış yapılan hesabın saklı oturumu artık geçersizdir.
      await dropAccountSession(lastSession.user.id);
    }
    lastSession = session;
    return;
  }

  if (lastSession && lastSession.user.id !== uid) {
    // Hesap değişimi: önceki hesabın oturumunu kendi anahtarına koru.
    // (Supabase deposu yeni oturumla ezildi; bellekteki kopya tek kaynak.)
    await saveAccountSession(lastSession);
  }

  await saveAccountSession(session);
  store.markUsed(uid);
  lastSession = session;
  // Avatar/kullanıcı adı profiles tablosundadır; hesap aktifken kendi
  // oturumuyla zenginleştirilir, böylece hesap seçicide gerçek fotoğraf
  // görünür. Uçuşta tamamlanır, auth akışını bloklamaz.
  void enrichAccountProfile(uid);
}

async function enrichAccountProfile(userId: string): Promise<void> {
  try {
    const existing = useAccountStore
      .getState()
      .accounts.find((account) => account.userId === userId);
    if (existing?.avatarPath && existing?.username) {
      return;
    }
    const result = await fetchMyProfile();
    if (!result.ok || !result.data) {
      return;
    }
    const profile = result.data;
    useAccountStore.getState().upsert({
      userId,
      avatarPath: profile.avatar_path,
      username: profile.username ?? existing?.username ?? null,
      name:
        [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() ||
        existing?.name ||
        '',
      lastUsedAt: existing?.lastUsedAt,
    });
  } catch {
    // Zenginleştirme en iyi çabadır; hesap listesi etkilenmez.
  }
}

/** Soğuk açılışta mevcut oturumu da kayıt defterine işler. */
export function primeAccountAuth(session: Session | null): void {
  void useAccountStore.getState().hydrate();
  void hydrateAccountProfiles();
  if (!session?.user?.id) {
    return;
  }
  void applyAuthEvent('INITIAL_SESSION', session);
}

// ---------------------------------------------------------------------------
// Hesap geçişi
// ---------------------------------------------------------------------------

export type SwitchResult = { ok: true } | { ok: false; reason: 'no_session' | 'failed' };

/**
 * Kayıtlı bir hesaba geçer. Aktif oturum önce kendi anahtarına yazılır;
 * ardından hedef hesabın saklı oturumu `setSession` ile yüklenir.
 * Başarılı geçişte tüm sorgular başlangıç durumuna döndürülüp açık
 * olanları yeni oturumla yeniden çekilir — önceki hesabın akışı/profili
 * yeni ekranda bir an bile görünmez.
 */
export async function switchToAccount(
  userId: string,
  queryClient?: QueryClient,
): Promise<SwitchResult> {
  // Üç IO (aktif oturum oku, aktif oturumu yedekle, hedef oturumu oku)
  // bağımsızdır; sırayla beklemek geçişi hissedilir ölçüde yavaşlatıyordu.
  const [current, target] = await Promise.all([
    supabase.auth.getSession(),
    loadAccountSession(userId),
  ]);
  const active = current.data.session;

  if (!target) {
    return { ok: false, reason: 'no_session' };
  }

  // Aktif oturum setSession'dan ÖNCE kendi anahtarına yazılmalı; ama hedef
  // okumasıyla paralel başlatılabilir.
  const backup = active?.user?.id && active.user.id !== userId
    ? saveAccountSession(active)
    : Promise.resolve();
  await backup;

  const { error } = await supabase.auth.setSession({
    access_token: target.access_token,
    refresh_token: target.refresh_token,
  });
  if (error) {
    // Yenileme jetonu ölmüş olabilir; hesabı "oturumsuz" işaretle.
    await dropAccountSession(userId);
    return { ok: false, reason: 'failed' };
  }

  useAccountStore.getState().markUsed(userId);
  // onAuthStateChange → syncAccountAuth hedef hesabın oturumunu da tazeler.
  if (queryClient) {
    queryClient.getMutationCache().clear();
    // clear() sorgu nesnelerini yok eder ama açık ekranların observer'larına
    // haber vermez — profil, elle yenileyene kadar eski hesabın verisiyle
    // takılı kalıyordu. resetQueries tüm sorguları başlangıç durumuna
    // döndürüp observer'ları uyarır ve açık sorguları yeni oturumla yeniden
    // çeker; profil bir sonraki karede hedef hesabın önbelleğe alınmış
    // verisiyle boyanır (useMyProfile.placeholderData).
    void queryClient.resetQueries();
    // Bellek sıfırlanır (özel veriler gider) ama diskteki önbellek yalnızca
    // herkese açık içerik taşır (feed/haber/story listeleri —
    // query-persistence'in shouldPersistKey süzgeci). Geri yüklenirse yeni
    // hesapta ekranlar iskelet yerine son ortak içeriği anında gösterir ve
    // arka planda kendi verisiyle tazeler.
    void restoreQueryCache(queryClient);
  }
  return { ok: true };
}

/**
 * Bir hesabı listeden çıkarır. Hesap aktifse önce tam çıkış yapılır
 * (push token sunucudan silinir); pasif hesapların oturumu doğrudan
 * SecureStore'dan kaldırılır.
 */
export async function removeLinkedAccount(userId: string): Promise<void> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user?.id === userId) {
    // Aktif hesap çıkışı auth-store üzerinden yapılır: push token sunucudan
    // silinir, ana oturum deposu kapanır, sorgu önbelleği temizlenir.
    // Döngüsel importu önlemek için çalışma anında yüklenir.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const store = require('@/stores/auth-store') as typeof import('@/stores/auth-store');
    await store.useAuthStore.getState().signOut();
    useAccountStore.getState().remove(userId);
    return;
  }
  await dropAccountSession(userId);
  useAccountStore.getState().remove(userId);
}

/**
 * Alt çubuktaki profil sekmesine çift dokunuşla hesabı değiştirir.
 * Kayıt defteri `lastUsedAt`'a göre sıralıdır; aktif hesaptan sonraki
 * oturumu açık hesap döner, liste başa sarar. Yalnızca tek oturumlu hesap
 * varsa `null` döner (çağıran hesap seçiciyi açar).
 */
export function nextSwitchableAccountId(activeUserId: string | null): string | null {
  const accounts = useAccountStore
    .getState()
    .accounts.filter((account) => account.hasSession && account.userId !== activeUserId);
  if (accounts.length === 0) {
    return null;
  }
  if (!activeUserId) {
    return accounts[0]!.userId;
  }
  const ordered = [...useAccountStore.getState().accounts];
  const activeIndex = ordered.findIndex((account) => account.userId === activeUserId);
  // Aktif hesaptan sonraki oturumlu hesabı bul; bulunamazsa başa sar.
  for (let step = 1; step <= ordered.length; step += 1) {
    const candidate = ordered[(activeIndex + step + ordered.length) % ordered.length];
    if (candidate?.hasSession && candidate.userId !== activeUserId) {
      return candidate.userId;
    }
  }
  return null;
}

/** Tüm hesapların oturumlarını ve kayıt defterini temizler (tam çıkış). */
export async function clearAllLinkedAccounts(): Promise<void> {
  const accounts = useAccountStore.getState().accounts;
  await Promise.all(accounts.map((account) => dropAccountSession(account.userId)));
  useAccountStore.getState().clearAll();
}
