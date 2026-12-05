import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { useMemo, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Badge, Button, GlassSheet } from '@/components/ui';
import { usePublicSettings } from '@/features/flags/hooks/use-feature-flags';
import { APP_STORE_URL, PLAY_STORE_URL } from '@/features/navigation/drawer-menu';
import { compareVersions, getCurrentAppVersion } from '@/features/updates/version-utils';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/** `app_settings['app.release']` değerinin beklenen biçimi. */
type ReleaseInfo = {
  version: string;
  notes: string[];
};

const RELEASE_SETTING_KEY = 'app.release';

function parseRelease(raw: unknown): ReleaseInfo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as { version?: unknown; notes?: unknown };
  const version = typeof record.version === 'string' ? record.version.trim() : '';
  if (!version) return null;
  const notes = Array.isArray(record.notes)
    ? record.notes.filter((note): note is string => typeof note === 'string' && note.trim().length > 0)
    : [];
  return { version, notes };
}

/**
 * Hamburger menünün altındaki sürüm kartı.
 *
 * Sunucudaki `app.release` ayarıyla karşılaştırır:
 *  - kurulu sürüm güncelse "Güncel" rozeti,
 *  - daha yeni sürüm yayınlanmışsa "Yeni sürüm var" + Güncelle butonu
 *    (mağaza bağlantısına gider) gösterir.
 *
 * Karta dokununca bu sürümle gelen yenilikleri listeleyen cam panel açılır.
 * `app.release` yönetici tarafından güncellendiği için yeni sürüm bildirimi
 * yapı derlemesi gerektirmez.
 */
export function DrawerVersionCard() {
  const { theme } = useTheme();
  const { data: settings } = usePublicSettings();
  const [notesOpen, setNotesOpen] = useState(false);

  const installed = getCurrentAppVersion();
  const build = Constants.expoConfig?.ios?.buildNumber ?? Constants.expoConfig?.android?.versionCode ?? null;
  const release = useMemo(() => parseRelease(settings?.[RELEASE_SETTING_KEY]), [settings]);
  const updateAvailable = release !== null && compareVersions(installed, release.version) < 0;

  const storeUrl = Platform.select({ ios: APP_STORE_URL, default: PLAY_STORE_URL });

  const openStore = () => {
    haptics.tap();
    void Linking.openURL(storeUrl).catch(() => undefined);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          updateAvailable
            ? `Yeni sürüm var: v${release?.version}. Yenilikleri gör`
            : `Trabzone sürüm ${installed}. Yenilikleri gör`
        }
        onPress={() => {
          haptics.tap();
          setNotesOpen(true);
        }}
        style={({ pressed }) => [
          styles.card,
          theme.shadows.xs,
          {
            backgroundColor: updateAvailable
              ? theme.colors.primarySoft
              : theme.colors.surfaceMuted,
            borderColor: updateAvailable ? theme.colors.primary : theme.colors.border,
            transform: [{ scale: pressed ? 0.98 : 1 }],
            opacity: pressed ? 0.92 : 1,
          },
        ]}
      >
        <View
          style={[
            styles.iconChip,
            {
              backgroundColor: updateAvailable
                ? theme.colors.primary
                : theme.colors.surface,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Ionicons
            name={updateAvailable ? 'arrow-up-circle' : 'sparkles-outline'}
            size={19}
            color={updateAvailable ? theme.colors.onPrimary : theme.colors.primaryDeep}
          />
        </View>

        <View style={styles.textCol}>
          <View style={styles.titleRow}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              Trabzone v{installed}
            </AppText>
            {updateAvailable ? (
              <Badge tone="primary" label="Yeni" />
            ) : (
              <Badge tone="neutral" label="Güncel" />
            )}
          </View>
          <AppText
            variant="caption"
            color={updateAvailable ? 'primaryDeep' : 'textTertiary'}
            numberOfLines={1}
          >
            {updateAvailable
              ? `Yeni sürüm var: v${release?.version} — yenilikleri gör`
              : build
                ? `Yapı ${build} · yenilikler için dokun`
                : 'Bu sürümdeki yenilikler için dokun'}
          </AppText>
        </View>

        {updateAvailable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mağazada güncelle"
            onPress={openStore}
            hitSlop={6}
            style={({ pressed }) => [
              styles.updatePill,
              { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <AppText variant="caption" color="onPrimary" style={styles.updatePillText}>
              Güncelle
            </AppText>
          </Pressable>
        ) : (
          <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
        )}
      </Pressable>

      <GlassSheet
        visible={notesOpen}
        onClose={() => setNotesOpen(false)}
        title={updateAvailable ? `v${release?.version} yenilikleri` : `v${installed} yenilikleri`}
        subtitle={
          updateAvailable
            ? 'Yeni sürümde seni bekleyenler'
            : 'Bu sürümde gelen değişiklikler'
        }
      >
        <ScrollView style={styles.notesList} showsVerticalScrollIndicator={false}>
          {release && release.notes.length > 0 ? (
            release.notes.map((note, index) => (
              <View key={index} style={styles.noteRow}>
                <View
                  style={[
                    styles.noteDot,
                    { backgroundColor: theme.colors.primarySoft },
                  ]}
                >
                  <Ionicons name="sparkles" size={11} color={theme.colors.primaryDeep} />
                </View>
                <AppText variant="body" style={styles.noteText}>
                  {note}
                </AppText>
              </View>
            ))
          ) : (
            <AppText variant="body" color="textTertiary">
              Bu sürüm için yenilik notu henüz girilmedi.
            </AppText>
          )}
        </ScrollView>

        {updateAvailable ? (
          <View style={styles.sheetAction}>
            <Button label="Mağazada güncelle" onPress={openStore} />
          </View>
        ) : null}
      </GlassSheet>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  iconChip: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  updatePill: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  updatePillText: { fontWeight: '700' },
  notesList: { maxHeight: 320 },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 7,
  },
  noteDot: {
    width: 22,
    height: 22,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  noteText: { flex: 1 },
  sheetAction: { paddingTop: 14 },
});
