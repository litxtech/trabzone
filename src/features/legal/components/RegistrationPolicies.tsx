import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { buildLegalDirectory, legalPath } from '@/features/legal/catalog';
import { useLegalDocuments } from '@/features/legal/hooks/use-legal';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter, type Href } from '@/utils/router';

/**
 * Yayındaki tüm sözleşme ve politikaların bağlantısı.
 *
 * Kayıt ekranında onay kutusunun altında (`inline`), giriş ekranında ise
 * başlıklı bir panel içinde (`panel`) gösterilir. Belgeler nokta ile ayrılmış
 * sade metin bağlantıları olarak listelenir; web'de üzerine gelindiğinde
 * altı çizilir. Metinler sunucudan sürümlenir; panelden eklenen yeni belgeler
 * liste yenilenmeden görünür.
 */
export function PolicyLinks({
  align = 'flex-start',
  variant = 'inline',
}: {
  align?: 'flex-start' | 'center';
  variant?: 'inline' | 'panel';
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const { data: documents } = useLegalDocuments('tr');
  const items = useMemo(() => buildLegalDirectory(documents), [documents]);
  const [hovered, setHovered] = useState<string | null>(null);

  const open = (slug: string) => {
    const path = legalPath(slug);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(path, '_blank', 'noopener,noreferrer');
      return;
    }
    router.push(path as Href);
  };

  if (items.length === 0) {
    return null;
  }

  const chips = (
    <View style={[styles.links, align === 'center' && styles.linksCenter]}>
      {items.flatMap((item, index) => {
        const isHovered = hovered === item.slug;
        const link = (
          <Pressable
            key={item.slug}
            accessibilityRole="link"
            accessibilityLabel={`${item.shortTitle} belgesini aç`}
            onHoverIn={() => setHovered(item.slug)}
            onHoverOut={() => setHovered((current) => (current === item.slug ? null : current))}
            onPress={() => open(item.slug)}
            style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}
          >
            <AppText
              variant="caption"
              style={{
                color: isHovered ? theme.colors.primary : theme.colors.primaryDeep,
                textDecorationLine: isHovered ? 'underline' : 'none',
              }}
            >
              {item.shortTitle}
            </AppText>
          </Pressable>
        );
        if (index === 0) {
          return [link];
        }
        return [
          <AppText
            key={`sep-${item.slug}`}
            variant="caption"
            color="textTertiary"
            style={styles.linkSep}
          >
            ·
          </AppText>,
          link,
        ];
      })}
    </View>
  );

  if (variant === 'inline') {
    return chips;
  }

  return (
    <View
      style={[
        styles.panel,
        { borderColor: theme.colors.border, backgroundColor: theme.colors.surface },
      ]}
    >
      <View style={styles.panelHead}>
        <View style={[styles.panelIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="shield-checkmark-outline" size={15} color={theme.colors.primaryDeep} />
        </View>
        <View style={styles.flex}>
          <AppText variant="caption" color="text" style={styles.panelTitle}>
            Sözleşmeler ve politikalar
          </AppText>
          <AppText variant="caption" color="textTertiary" style={styles.panelHint}>
            Belgeyi yeni sekmede açabilirsin
          </AppText>
        </View>
        <View style={[styles.countPill, { backgroundColor: theme.colors.surfaceMuted }]}>
          <AppText variant="caption" color="textSecondary" style={styles.countText}>
            {items.length}
          </AppText>
        </View>
      </View>
      {chips}
    </View>
  );
}

/**
 * Kayıt ekranındaki tek onay kutusu: hem Kullanım Koşullarını hem de
 * yayındaki diğer tüm politikaları kapsar.
 *
 * Onay yalnızca burada alınır; kayıt tamamlandığında sunucuya her belge için
 * ayrı kabul kaydı yazılır ve sonraki ekranlarda tekrar sorulmaz.
 */
export function RegistrationConsentBox({
  checked,
  onChange,
  error,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  error?: string;
}) {
  const { theme } = useTheme();

  return (
    <View style={styles.box}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel="Tüm sözleşme ve politikaların onayı"
        onPress={() => onChange(!checked)}
        style={({ pressed }) => [
          styles.consentCard,
          {
            borderColor: error
              ? theme.colors.danger
              : checked
                ? theme.colors.primary
                : theme.colors.border,
            backgroundColor: checked ? theme.colors.primarySoft : theme.colors.surfaceMuted,
            opacity: pressed ? 0.86 : 1,
          },
        ]}
      >
        <View
          style={[
            styles.checkbox,
            {
              borderColor: error
                ? theme.colors.danger
                : checked
                  ? theme.colors.primary
                  : theme.colors.borderStrong,
              backgroundColor: checked ? theme.colors.primary : theme.colors.surface,
            },
          ]}
        >
          {checked ? <Ionicons name="checkmark" size={12} color={theme.colors.onPrimary} /> : null}
        </View>
        <AppText variant="caption" color="textSecondary" style={[styles.flex, styles.consentText]}>
          Kullanım Koşullarını ve aşağıdaki tüm sözleşme, politika ve kuralları okudum; kabul
          ediyorum.
        </AppText>
        {checked ? (
          <View style={[styles.donePill, { backgroundColor: theme.colors.primary }]}>
            <Ionicons name="checkmark-circle" size={11} color={theme.colors.onPrimary} />
            <AppText variant="caption" color="onPrimary" style={styles.doneText}>
              Onaylandı
            </AppText>
          </View>
        ) : null}
      </Pressable>

      <PolicyLinks />

      <AppText variant="caption" color="textTertiary" style={styles.note}>
        Onayın kayıt sırasında bir kez alınır ve hesabına kaydedilir; girişte ve sonraki ekranlarda
        tekrar sorulmaz. Zorunlu olmayan tercihleri ayarlardan yönetebilirsin.
      </AppText>

      {error ? (
        <AppText variant="caption" color="danger">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  links: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 4,
    rowGap: 2,
  },
  linksCenter: { justifyContent: 'center' },
  link: {
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
  linkSep: { marginHorizontal: 2 },
  panel: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 12,
    gap: 10,
  },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  panelIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelTitle: { fontFamily: 'Manrope_700Bold', letterSpacing: 0.1 },
  panelHint: { fontSize: 11, lineHeight: 15 },
  countPill: {
    minWidth: 24,
    height: 20,
    borderRadius: 999,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: { fontSize: 10.5, fontFamily: 'Manrope_700Bold' },
  box: { gap: 10 },
  consentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderWidth: 1,
    borderRadius: 12,
  },
  consentText: { lineHeight: 17 },
  checkbox: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
  },
  donePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
  },
  doneText: { fontSize: 10, fontFamily: 'Manrope_700Bold', lineHeight: 13 },
  note: { lineHeight: 17 },
});
