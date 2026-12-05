import type { Session } from '@supabase/supabase-js';
import { create } from 'zustand';

import { rememberAccountFromSession } from '@/features/auth/saved-accounts';
import { primeAccountAuth, syncAccountAuth } from '@/features/accounts/account-sessions';
import { clearAllChatDrafts } from '@/features/messaging/drafts/draft-store';
import { unregisterPush } from '@/features/notifications/push/push-registration';
import { clearPersistedQueryCache } from '@/providers/query-persistence';
import { getCurrentSession, signOut as signOutRequest } from '@/services/supabase/auth';
import { supabase } from '@/services/supabase/client';

export type AuthStatus = 'booting' | 'authenticated' | 'unauthenticated';

type AuthState = {
  status: AuthStatus;
  session: Session | null;
  initialize: () => Promise<void>;
  signOut: () => Promise<void>;
};

let unsubscribe: (() => void) | null = null;

export const useAuthStore = create<AuthState>()((set) => ({
  status: 'booting',
  session: null,

  initialize: async () => {
    // Oturum okunamazsa (depolama hatası, ağ kesintisi) uygulama "booting"
    // durumunda kilitli kalmamalı: aksi halde AuthGate hiçbir şey çizmez ve
    // kullanıcı boş ekranda bekler.
    let session: Session | null = null;
    try {
      session = await getCurrentSession();
    } catch {
      session = null;
    }
    set({ session, status: session ? 'authenticated' : 'unauthenticated' });
    // Cihazda oturumu açık hesap, giriş ekranındaki avatarlı listede görünür.
    rememberAccountFromSession(session);
    // Çoklu hesap kaydı: mevcut oturum da hesap listesine işlenir.
    primeAccountAuth(session);

    if (unsubscribe) {
      return;
    }

    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      set({ session: nextSession, status: nextSession ? 'authenticated' : 'unauthenticated' });
      // Başka sekmede/açılışta yenilenen oturum da listeye işlenir. Çıkışta
      // kayıt silinmez: kullanıcı hesabını tek dokunuşla yeniden seçebilir.
      rememberAccountFromSession(nextSession);
      // Çoklu hesap: her hesabın oturumu ayrı SecureStore anahtarında tutulur.
      syncAccountAuth(event, nextSession);
    });
    unsubscribe = () => data.subscription.unsubscribe();
  },

  signOut: async () => {
    // Cihaz token'ı çıkıştan önce sunucudan silinir; aksi halde kapalı
    // hesaba ait push'lar bu cihaza gelmeye devam eder. Ağ yavaş/kesikse
    // çıkış takılmaz: her adım zaman aşımlı, en fazla ~4 sn beklenir ve
    // sonunda yerel oturum kesin olarak kapanır.
    const timeout = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms));
    await Promise.race([unregisterPush(), timeout(2500)]);
    try {
      await Promise.race([signOutRequest(), timeout(3000)]);
    } catch {
      // Sunucu iptali en iyi çaba; devam edilir.
    }
    try {
      // Global signOut sunucuya ulaşamadıysa yerel oturumu hemen temizler.
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // yok sayılır
    }
    set({ session: null, status: 'unauthenticated' });
    // Başka bir hesap aynı cihazda açılabilir; yarım mesajlar cihazda kalmaz.
    clearAllChatDrafts();
    // Diskteki sorgu önbelleği de temizlenir: bir sonraki açılışta başka
    // hesabın akışı/profili bir an bile görünmemeli.
    void clearPersistedQueryCache();
  },
}));

export const useSession = () => useAuthStore((state) => state.session);
export const useAuthStatus = () => useAuthStore((state) => state.status);
