import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useRef, useState } from 'react';
import { Linking, Modal, Platform, StyleSheet, View } from 'react-native';
import type { WebViewNavigation } from 'react-native-webview';

import { AppText, Button, IconButton } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

import { loadWebView, type WebViewHandle } from './native';
import { useInAppOAuthStore, type InAppOAuthResult } from './oauth-store';

const NativeWebView = loadWebView();

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Sağlayıcının dönüş adresine ulaşıldı mı?
 *
 * `trabzone://auth/callback` hem sorgu hem parça parametreleriyle gelebilir;
 * Android WebView bazı sürümlerde şemayı tek eğik çizgiye indirdiği için
 * `trabzone:` önekli `auth/callback` yolu da eşleşme sayılır.
 */
function isOAuthRedirect(url: string, redirectUrl: string): boolean {
  const candidate = url.trim().toLowerCase();
  const target = redirectUrl.trim().toLowerCase().replace(/\/+$/, '');
  if (
    candidate === target ||
    candidate.startsWith(`${target}?`) ||
    candidate.startsWith(`${target}#`)
  ) {
    return true;
  }
  return candidate.startsWith('trabzone:') && /\/auth\/callback(?:[?#]|$)/.test(candidate);
}

/**
 * Uygulama içi sosyal giriş kartı. Kök düzende bir kez bağlanır; Google/Apple
 * yetkilendirmesi tarayıcıya çıkmadan burada tamamlanır.
 */
export function InAppOAuthHost() {
  const request = useInAppOAuthStore((state) => state.request);
  const settle = useInAppOAuthStore((state) => state.settle);

  if (!request || !NativeWebView) {
    return null;
  }

  const isIos = Platform.OS === 'ios';

  return (
    <Modal
      visible
      animationType="slide"
      // iOS'ta sayfa kartı; Android'de tam ekran. Android'de tam ekran olması
      // klavye açıldığında görünümün yeniden boyutlanmasını sağlar (şifre alanı
      // klavyenin altında kalmaz).
      presentationStyle={isIos ? 'pageSheet' : undefined}
      onRequestClose={() => settle({ type: 'cancel' })}
    >
      <OAuthCard
        key={request.key}
        url={request.url}
        redirectUrl={request.redirectUrl}
        title={request.title}
        onSettle={settle}
      />
    </Modal>
  );
}

type OAuthCardProps = {
  url: string;
  redirectUrl: string;
  title: string;
  onSettle: (result: InAppOAuthResult) => void;
};

function OAuthCard({ url, redirectUrl, title, onSettle }: OAuthCardProps) {
  const { theme } = useTheme();
  const webRef = useRef<WebViewHandle>(null);
  const finished = useRef(false);
  const [currentUrl, setCurrentUrl] = useState(url);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);

  const finish = useCallback(
    (result: InAppOAuthResult) => {
      // WebView aynı dönüş adresini birkaç kez isteyebilir; sonuç tek kez yazılır.
      if (finished.current) {
        return;
      }
      finished.current = true;
      onSettle(result);
    },
    [onSettle],
  );

  const onShouldStart = useCallback(
    (request: WebViewNavigation): boolean => {
      if (isOAuthRedirect(request.url, redirectUrl)) {
        finish({ type: 'success', url: request.url });
        // Adresi WebView'a yükletmeyiz: aksi halde Android bilinmeyen şema
        // hatası gösterir ya da bağlantıyı dış tarayıcıya devreder.
        return false;
      }
      return true;
    },
    [finish, redirectUrl],
  );

  const reload = useCallback(() => {
    setFailed(false);
    webRef.current?.reload();
  }, []);

  const openExternally = useCallback(() => {
    void Linking.openURL(url).catch(() => undefined);
  }, [url]);

  const close = useCallback(() => finish({ type: 'cancel' }), [finish]);
  const secure = currentUrl.startsWith('https://');

  // Modül yoksa kart hiç çizilmez (üst bileşen de aynı kontrolü yapar).
  if (!NativeWebView) {
    return null;
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <View style={[styles.header, { borderBottomColor: theme.colors.divider }]}>
        <IconButton name="close" accessibilityLabel="Kapat" onPress={close} />
        <View style={styles.titleBlock}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {title}
          </AppText>
          <View style={styles.hostRow}>
            <Ionicons
              name={secure ? 'lock-closed' : 'warning-outline'}
              size={11}
              color={secure ? theme.colors.textTertiary : theme.colors.warning}
            />
            <AppText variant="caption" color="textTertiary" numberOfLines={1} style={styles.flex}>
              {hostOf(currentUrl)}
            </AppText>
          </View>
        </View>
      </View>

      <View style={[styles.progressTrack, { opacity: progress > 0 && progress < 1 ? 1 : 0 }]}>
        <View
          style={[
            styles.progressBar,
            { width: `${Math.round(progress * 100)}%`, backgroundColor: theme.colors.primary },
          ]}
        />
      </View>

      <View style={styles.flex}>
        <NativeWebView
          ref={webRef}
          source={{ uri: url }}
          style={[styles.flex, { backgroundColor: theme.colors.background }]}
          onShouldStartLoadWithRequest={onShouldStart}
          onNavigationStateChange={(nav) => {
            if (nav.url) {
              setCurrentUrl(nav.url);
            }
          }}
          onLoadStart={() => setFailed(false)}
          onLoadProgress={({ nativeEvent }) => setProgress(nativeEvent.progress)}
          onError={() => setFailed(true)}
          // Sağlayıcılar `window.open` ile yeni pencere açmaz; açılırsa aynı
          // görünümde sürsün diye çoklu pencere kapalı.
          setSupportMultipleWindows={false}
          javaScriptEnabled
          domStorageEnabled
          thirdPartyCookiesEnabled
          allowsInlineMediaPlayback
        />
        {failed ? (
          <View style={[styles.error, { backgroundColor: theme.colors.surface }]}>
            <Ionicons name="cloud-offline-outline" size={36} color={theme.colors.textTertiary} />
            <AppText variant="bodyStrong" align="center">
              Giriş sayfası yüklenemedi
            </AppText>
            <AppText variant="caption" color="textSecondary" align="center">
              Bağlantını kontrol edip tekrar dene.
            </AppText>
            <View style={styles.errorActions}>
              <Button label="Tekrar dene" size="sm" fullWidth={false} onPress={reload} />
              <Button
                label="Tarayıcıda aç"
                size="sm"
                variant="outline"
                fullWidth={false}
                onPress={openExternally}
              />
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleBlock: { flex: 1, gap: 1, paddingHorizontal: 4 },
  hostRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  progressTrack: { height: 2 },
  progressBar: { height: 2 },
  error: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 28,
  },
  errorActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
});
