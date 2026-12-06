import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';

import { AppImage, AppText, Button, Logo } from '@/components/ui';
import { openUrl } from '@/features/in-app-browser';
import { publicMediaUrl } from '@/features/media/media-service';
import { useNewsPublicList } from '@/features/news/hooks/use-news-reader';
import type { NewsPublicListItem } from '@/features/news/types';
import {
  generateNewsVideo,
  newsVideoSupported,
  shareNewsVideo,
} from '@/features/news/utils/news-video';
import { useWebMeta } from '@/features/web/use-web-meta';
import { env } from '@/config/env';
import { formatDateTimeTr, formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

const RED = '#E5322D';
const BG = '#0B1020';
const PANEL = '#121A30';
const LINE = '#22304F';
const MUTED = '#93A3C4';

function articleUrl(item: NewsPublicListItem): string {
  return `${env.appUrl.replace(/\/+$/, '')}/haber/${encodeURIComponent(item.slug)}`;
}

function imageUrl(item: NewsPublicListItem): string | null {
  return publicMediaUrl('posts', item.media_path);
}

function LiveClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    <AppText style={styles.clock}>
      {pad(now.getHours())}:{pad(now.getMinutes())}:{pad(now.getSeconds())}
    </AppText>
  );
}

/** Başlıkları sürekli akan TV bandı. İçerik iki kez çizilir, yarısı kadar kayar. */
function NewsTicker({ items }: { items: NewsPublicListItem[] }) {
  const translateX = useRef(new Animated.Value(0)).current;
  const halfWidth = useRef(0);

  const titles = useMemo(
    () => items.map((item) => item.title).filter(Boolean).slice(0, 12),
    [items],
  );

  useEffect(() => {
    if (titles.length === 0 || halfWidth.current <= 0) return;
    translateX.setValue(0);
    const anim = Animated.loop(
      Animated.timing(translateX, {
        toValue: -halfWidth.current,
        duration: Math.max(18_000, titles.length * 2600),
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== 'web',
      }),
    );
    anim.start();
    return () => anim.stop();
  }, [titles, translateX]);

  if (titles.length === 0) return null;

  const row = (
    <View style={styles.tickerRow}>
      {titles.map((title, index) => (
        <View key={index} style={styles.tickerItem}>
          <View style={styles.tickerDot} />
          <AppText style={styles.tickerText} numberOfLines={1}>
            {title}
          </AppText>
        </View>
      ))}
    </View>
  );

  return (
    <View style={styles.ticker}>
      <View style={styles.tickerBadge}>
        <AppText style={styles.tickerBadgeText}>AKIŞ</AppText>
      </View>
      <View style={styles.tickerViewport}>
        <Animated.View
          style={{ flexDirection: 'row', transform: [{ translateX }] }}
          onLayout={(event) => {
            // Çift kopyanın tamamı ölçülür; kayan mesafe yarısıdır.
            const width = event.nativeEvent.layout.width;
            if (width > 0 && halfWidth.current !== width / 2) {
              halfWidth.current = width / 2;
            }
          }}
        >
          {row}
          {row}
        </Animated.View>
      </View>
    </View>
  );
}

type VideoState = 'idle' | 'working' | 'done' | 'error' | 'unsupported';

function NewsVideoButton({ item }: { item: NewsPublicListItem }) {
  const [state, setState] = useState<VideoState>('idle');
  const supported = Platform.OS === 'web' && newsVideoSupported();

  if (!supported) return null;

  const onPress = async () => {
    if (state === 'working') return;
    haptics.tap();
    setState('working');
    try {
      const blob = await generateNewsVideo({
        imageUrl: imageUrl(item),
        title: item.title,
        category: item.category_name,
        district: item.district,
        siteUrl: 'trabzoneapp.com',
      });
      await shareNewsVideo(blob, item.title);
      setState('done');
      setTimeout(() => setState('idle'), 4000);
    } catch {
      setState('error');
      setTimeout(() => setState('idle'), 4000);
    }
  };

  const label =
    state === 'working'
      ? 'Video hazırlanıyor…'
      : state === 'done'
        ? 'Paylaşıma hazır ✓'
        : state === 'error'
          ? 'Tekrar dene'
          : '3 sn video';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title} için 3 saniyelik video oluştur`}
      onPress={() => void onPress()}
      style={({ pressed }) => [
        styles.videoButton,
        pressed && styles.videoButtonPressed,
        state === 'error' && styles.videoButtonError,
      ]}
    >
      {state === 'working' ? (
        <ActivityIndicator size="small" color="#FFFFFF" />
      ) : (
        <Ionicons name="sparkles" size={14} color="#FFFFFF" />
      )}
      <AppText style={styles.videoButtonText}>{label}</AppText>
    </Pressable>
  );
}

function ShareButton({ item }: { item: NewsPublicListItem }) {
  const [copied, setCopied] = useState(false);

  const onPress = async () => {
    haptics.tap();
    const url = articleUrl(item);
    const nav = navigator as Navigator & {
      share?: (data: { url?: string; title?: string; text?: string }) => Promise<void>;
    };
    try {
      if (Platform.OS === 'web' && nav.share) {
        await nav.share({ url, title: item.title, text: item.title });
        return;
      }
    } catch {
      // paylaşım iptal edildi — panoya düş
    }
    try {
      await Clipboard.setStringAsync(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      void Linking.openURL(url);
    }
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Haber bağlantısını paylaş"
      onPress={() => void onPress()}
      style={({ pressed }) => [styles.iconAction, pressed && styles.pressed]}
    >
      <Ionicons name={copied ? 'checkmark' : 'share-social-outline'} size={16} color={MUTED} />
      <AppText style={styles.iconActionText}>{copied ? 'Kopyalandı' : 'Paylaş'}</AppText>
    </Pressable>
  );
}

function HeroCard({ item, wide }: { item: NewsPublicListItem; wide: boolean }) {
  const src = imageUrl(item);
  return (
    <View style={[styles.hero, wide && styles.heroWide]}>
      <Pressable
        accessibilityRole="link"
        onPress={() => void openUrl(articleUrl(item))}
        style={({ pressed }) => [pressed && styles.pressed]}
      >
        <View style={[styles.heroMedia, wide && styles.heroMediaWide]}>
          {src ? (
            <AppImage source={{ uri: src }} style={styles.heroImage} contentFit="cover" />
          ) : (
            <View style={[styles.heroImage, styles.imageFallback]}>
              <Ionicons name="newspaper-outline" size={44} color={MUTED} />
            </View>
          )}
          <View style={styles.heroShade} />
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <AppText style={styles.liveBadgeText}>CANLI</AppText>
          </View>
          {item.category_name ? (
            <View style={styles.categoryChip}>
              <AppText style={styles.categoryChipText}>{item.category_name}</AppText>
            </View>
          ) : null}
        </View>
        <View style={styles.heroBody}>
          <AppText style={styles.heroTitle}>{item.title}</AppText>
          {item.spot ? (
            <AppText style={styles.heroSpot} numberOfLines={3}>
              {item.spot}
            </AppText>
          ) : null}
          <View style={styles.heroMeta}>
            <AppText style={styles.metaText}>
              {formatRelativeTr(item.published_at) || formatDateTimeTr(item.published_at)}
              {item.district ? ` · ${item.district}` : ''}
            </AppText>
          </View>
        </View>
      </Pressable>
      <View style={styles.cardActions}>
        <NewsVideoButton item={item} />
        <ShareButton item={item} />
        <View style={styles.actionSpacer} />
      </View>
    </View>
  );
}

function NewsCard({ item, wide }: { item: NewsPublicListItem; wide: boolean }) {
  const src = imageUrl(item);
  return (
    <View style={[styles.card, wide && styles.cardWide]}>
      <Pressable
        accessibilityRole="link"
        onPress={() => void openUrl(articleUrl(item))}
        style={({ pressed }) => [pressed && styles.pressed]}
      >
        <View style={styles.cardMedia}>
          {src ? (
            <AppImage source={{ uri: src }} style={styles.cardImage} contentFit="cover" />
          ) : (
            <View style={[styles.cardImage, styles.imageFallback]}>
              <Ionicons name="newspaper-outline" size={30} color={MUTED} />
            </View>
          )}
          {item.category_name ? (
            <View style={styles.cardCategory}>
              <AppText style={styles.categoryChipText}>{item.category_name}</AppText>
            </View>
          ) : null}
        </View>
        <View style={styles.cardBody}>
          <AppText style={styles.cardTitle} numberOfLines={3}>
            {item.title}
          </AppText>
          <AppText style={styles.metaText} numberOfLines={1}>
            {formatRelativeTr(item.published_at) || formatDateTimeTr(item.published_at)}
            {item.district ? ` · ${item.district}` : ''}
          </AppText>
        </View>
      </Pressable>
      <View style={styles.cardActions}>
        <NewsVideoButton item={item} />
        <ShareButton item={item} />
      </View>
    </View>
  );
}

export default function SonDakikaScreen() {
  return (
    <FeatureGate feature="module.live_news" title="Son Dakika">
      <SonDakikaScreenInner />
    </FeatureGate>
  );
}

function SonDakikaScreenInner() {
  const { width } = useWindowDimensions();
  const wide = width >= 860;
  const list = useNewsPublicList('trabzon', 24);
  const items = useMemo(() => list.data?.items ?? [], [list.data]);
  const [hero, ...rest] = items;

  useWebMeta({
    title: 'Trabzon Son Dakika Haberleri | Trabzone',
    description:
      'Trabzon ve ilçelerinden en güncel son dakika haberleri. Kaynaklarıyla doğrulanmış, anlık gelişme akışı.',
    path: '/son-dakika',
  });

  return (
    <View style={styles.page}>
      {/* Üst bülten bandı */}
      <View style={styles.topbar}>
        <View style={styles.brand}>
          <Logo size={30} />
          <View style={styles.brandText}>
            <AppText style={styles.brandName}>TRABZONE</AppText>
            <AppText style={styles.brandSub}>Haber Merkezi</AppText>
          </View>
        </View>
        <View style={styles.topRight}>
          <View style={styles.livePill}>
            <View style={styles.liveDot} />
            <AppText style={styles.livePillText}>CANLI</AppText>
          </View>
          <LiveClock />
        </View>
      </View>

      <NewsTicker items={items} />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.headerRow}>
          <View>
            <AppText style={styles.pageTitle}>Son Dakika</AppText>
            <AppText style={styles.pageSub}>
              Trabzon gündeminden doğrulanmış anlık gelişmeler
            </AppText>
          </View>
          <Button
            variant="outline"
            size="sm"
            label="Tüm haberler"
            onPress={() => void openUrl(`${env.appUrl.replace(/\/+$/, '')}/trabzon/haberler`)}
          />
        </View>

        {list.isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={RED} />
            <AppText style={styles.metaText}>Haber akışı yükleniyor…</AppText>
          </View>
        ) : list.isError ? (
          <View style={styles.loading}>
            <Ionicons name="cloud-offline-outline" size={30} color={MUTED} />
            <AppText style={styles.metaText}>Haber akışına şu an ulaşılamıyor.</AppText>
            <Button
              variant="outline"
              size="sm"
              label="Tekrar dene"
              onPress={() => void list.refetch()}
            />
          </View>
        ) : items.length === 0 ? (
          <View style={styles.loading}>
            <Ionicons name="newspaper-outline" size={30} color={MUTED} />
            <AppText style={styles.metaText}>Şu an yayında haber yok.</AppText>
          </View>
        ) : (
          <>
            {hero ? <HeroCard item={hero} wide={wide} /> : null}
            <View style={[styles.grid, wide && styles.gridWide]}>
              {rest.map((item) => (
                <NewsCard key={item.slug || item.post_id} item={item} wide={wide} />
              ))}
            </View>
          </>
        )}

        <View style={styles.footer}>
          <AppText style={styles.footerText}>
            Haberler Trabzone editoryal akışıyla derlenir; her haberde kaynaklar ve son kontrol
            zamanı belirtilir. 3 saniyelik videolar tarayıcınızda, aynı görselle üretilir ve
            hiçbir dosya sunucuya yüklenmez.
          </AppText>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: BG },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: LINE,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandText: {},
  brandName: { color: '#FFFFFF', fontWeight: '800', fontSize: 15, letterSpacing: 1.4 },
  brandSub: { color: MUTED, fontSize: 11, fontWeight: '600' },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: RED,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  livePillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#FFFFFF' },
  clock: { color: MUTED, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },

  ticker: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: '#0E1530',
    borderBottomWidth: 1,
    borderBottomColor: LINE,
    overflow: 'hidden',
  },
  tickerBadge: {
    backgroundColor: RED,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  tickerBadgeText: { color: '#FFFFFF', fontWeight: '900', fontSize: 12, letterSpacing: 1.5 },
  tickerViewport: { flex: 1, overflow: 'hidden', justifyContent: 'center' },
  tickerRow: { flexDirection: 'row', alignItems: 'center' },
  tickerItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18 },
  tickerDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: RED, marginRight: 10 },
  tickerText: { color: '#DCE4F7', fontSize: 13, fontWeight: '600', maxWidth: 460 },

  scroll: { padding: 20, paddingBottom: 56, maxWidth: 1180, width: '100%', alignSelf: 'center' },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 16,
    marginBottom: 18,
    flexWrap: 'wrap',
  },
  pageTitle: { color: '#FFFFFF', fontSize: 34, fontWeight: '900', letterSpacing: -0.6 },
  pageSub: { color: MUTED, fontSize: 14, marginTop: 4 },

  loading: { alignItems: 'center', gap: 12, paddingVertical: 64 },

  hero: {
    backgroundColor: PANEL,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: LINE,
    overflow: 'hidden',
    marginBottom: 22,
  },
  heroWide: { flexDirection: 'row' },
  heroMedia: { height: 240, backgroundColor: '#0A0F22' },
  heroMediaWide: { width: '52%', height: '100%', minHeight: 320 },
  heroImage: { width: '100%', height: '100%' },
  imageFallback: { alignItems: 'center', justifyContent: 'center' },
  heroShade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(5,8,15,0.28)',
  },
  liveBadge: {
    position: 'absolute',
    top: 14,
    left: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: RED,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  liveBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900', letterSpacing: 1 },
  categoryChip: {
    position: 'absolute',
    left: 14,
    bottom: 14,
    backgroundColor: 'rgba(11,16,32,0.82)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  categoryChipText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  heroBody: { padding: 18 },
  heroTitle: { color: '#FFFFFF', fontSize: 24, fontWeight: '800', lineHeight: 30 },
  heroSpot: { color: '#C6D2EC', fontSize: 14, lineHeight: 21, marginTop: 8 },
  heroMeta: { marginTop: 10 },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  gridWide: { flexDirection: 'row' },
  card: {
    width: '100%',
    backgroundColor: PANEL,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: LINE,
    overflow: 'hidden',
  },
  cardWide: { width: '31.5%' },
  cardMedia: { height: 170, backgroundColor: '#0A0F22' },
  cardImage: { width: '100%', height: '100%' },
  cardCategory: {
    position: 'absolute',
    left: 10,
    top: 10,
    backgroundColor: 'rgba(11,16,32,0.82)',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  cardBody: { padding: 14 },
  cardTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700', lineHeight: 20 },
  metaText: { color: MUTED, fontSize: 12, marginTop: 6, fontWeight: '600' },

  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 2,
  },
  videoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: RED,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  videoButtonPressed: { opacity: 0.85 },
  videoButtonError: { backgroundColor: '#7A1F1C' },
  videoButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  iconAction: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 6 },
  iconActionText: { color: MUTED, fontSize: 12, fontWeight: '700' },
  actionSpacer: { flex: 1 },
  pressed: { opacity: 0.75 },

  footer: { marginTop: 34, paddingTop: 18, borderTopWidth: 1, borderTopColor: LINE },
  footerText: { color: MUTED, fontSize: 12, lineHeight: 18 },
});
