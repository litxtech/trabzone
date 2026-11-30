import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import type { Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText, Button } from '@/components/ui';
import { prefetchPostLoginData } from '@/features/auth/post-login-prefetch';
import { finishSocialSignUp } from '@/features/auth/social-signup';
import { completeOAuthRedirect } from '@/services/supabase/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter } from '@/utils/router';

import { useWebMeta } from '../use-web-meta';
import { OAUTH_CALLBACK_PATH } from '../use-oauth-return-guard';
import { WebAuthLayout } from './WebAuthLayout';

/**
 * Aynı yetki kodu ikinci kez değiştirilemez (Supabase kodu tek kullanımlık
 * sayar). React geliştirme modunda bileşen yeniden bağlanırsa `useRef`
 * sıfırlanacağı için koruma modül düzeyinde tutulur.
 */
let exchangeStarted = false;

/**
 * Web'de sosyal giriş dönüş sayfası (`/auth/callback`).
 *
 * Sağlayıcı (Google/Apple) kullanıcıyı Supabase üzerinden bu adrese
 * `?code=...` ile geri gönderir. Kod burada oturuma çevrilir, giriş sonrası
 * veriler ön belleğe yazılır ve kullanıcı doğrudan akışa (feed, onay kapısı
 * ya da profil tamamlama) alınır.
 */
export function WebAuthCallbackPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme } = useTheme();
  const [error, setError] = useState<string | null>(null);

  useWebMeta({
    title: 'Giriş tamamlanıyor | Trabzone',
    description: 'Trabzone sosyal giriş dönüşü.',
    path: OAUTH_CALLBACK_PATH,
    noIndex: true,
  });

  useEffect(() => {
    if (typeof window === 'undefined' || exchangeStarted) {
      return;
    }
    exchangeStarted = true;

    void (async () => {
      const result = await completeOAuthRedirect(window.location.href);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }

      // Kod artık kullanıldı; adres çubuğunda kalırsa sayfa yenilemesi
      // başarısız bir ikinci deneme başlatır.
      window.history.replaceState({}, '', OAUTH_CALLBACK_PATH);

      const { profile, pending } = await prefetchPostLoginData(queryClient);
      const completed = profile.ok && profile.data?.onboarding_completed;
      if (!completed) {
        // Sağlayıcıdan gelen ad-soyad yeterliyse profil kayıt ekranı
        // gösterilmeden tamamlanır (native akışla aynı davranış).
        const destination = await finishSocialSignUp({
          prefetch: { profile, pending },
          queryClient,
        });
        router.replace(destination as Href);
        return;
      }
      if (pending.ok && pending.data.length > 0) {
        router.replace('/legal/consent');
        return;
      }
      router.replace('/feed');
    })();
  }, [queryClient, router]);

  return (
    <WebAuthLayout
      eyebrow="GÜVENLİ GİRİŞ"
      title={error ? 'Giriş tamamlanamadı' : 'Giriş tamamlanıyor'}
      subtitle={
        error
          ? 'Sağlayıcıdan dönen bilgi doğrulanamadı. E-posta ve şifre ile giriş yapabilirsin.'
          : 'Trabzone hesabın hazırlanıyor, birkaç saniye sürer.'
      }
      footer={
        <View style={styles.footer}>
          <AppText variant="caption" color="textSecondary">
            {error ? 'Tekrar denemek için giriş sayfasına dön.' : 'Sorun devam ederse'}
          </AppText>
          <Button
            label="Giriş sayfasına dön"
            size="sm"
            variant="secondary"
            fullWidth={false}
            onPress={() => router.replace('/login')}
          />
        </View>
      }
    >
      <View
        style={[
          styles.card,
          { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
        ]}
      >
        {error ? (
          <>
            <Ionicons name="alert-circle-outline" size={30} color={theme.colors.danger} />
            <AppText variant="caption" color="danger" align="center">
              {error}
            </AppText>
          </>
        ) : (
          <>
            <ActivityIndicator color={theme.colors.primary} />
            <AppText variant="caption" color="textSecondary" align="center">
              Oturum doğrulanıyor…
            </AppText>
          </>
        )}
      </View>
    </WebAuthLayout>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 28,
    paddingHorizontal: 22,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
