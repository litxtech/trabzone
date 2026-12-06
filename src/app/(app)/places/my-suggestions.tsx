import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText, Button, Card, Screen, ScreenHeader } from '@/components/ui';
import { useMySuggestions, useRespondSuggestion } from '@/features/explore/hooks/use-explore';
import type { MySuggestionRow } from '@/features/explore/types';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

type StatusKey = MySuggestionRow['status'];

const STATUS_META: Record<
  StatusKey,
  {
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    tone: 'warning' | 'success' | 'danger' | 'info' | 'neutral';
  }
> = {
  pending: { label: 'İnceleme bekliyor', icon: 'time-outline', tone: 'warning' },
  reviewing: { label: 'İnceleniyor', icon: 'search-outline', tone: 'info' },
  approved: { label: 'Yayında', icon: 'checkmark-circle-outline', tone: 'success' },
  rejected: { label: 'Reddedildi', icon: 'close-circle-outline', tone: 'danger' },
  duplicate: { label: 'Mükerrer kayıt', icon: 'copy-outline', tone: 'neutral' },
  needs_information: { label: 'Ek bilgi isteniyor', icon: 'help-circle-outline', tone: 'info' },
};

function toneColor(
  tone: (typeof STATUS_META)[StatusKey]['tone'],
  theme: ReturnType<typeof useTheme>['theme'],
) {
  switch (tone) {
    case 'success':
      return { fg: theme.colors.success, bg: theme.colors.successSoft };
    case 'danger':
      return { fg: theme.colors.danger, bg: theme.colors.dangerSoft };
    case 'warning':
      return { fg: theme.colors.warning, bg: theme.colors.warningSoft };
    case 'info':
      return { fg: theme.colors.info, bg: theme.colors.info + '1F' };
    default:
      return { fg: theme.colors.textSecondary, bg: theme.colors.surfaceMuted };
  }
}

export default function MySuggestionsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const query = useMySuggestions();
  const respond = useRespondSuggestion();
  const [respondFor, setRespondFor] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [info, setInfo] = useState('');

  const items = useMemo(() => query.data?.items ?? [], [query.data]);

  const sendResponse = (id: string) => {
    respond.mutate(
      {
        id,
        updates: {
          description: info.trim() || undefined,
          response_note: note.trim() || undefined,
        },
      },
      {
        onSuccess: () => {
          haptics.success();
          setRespondFor(null);
          setNote('');
          setInfo('');
        },
      },
    );
  };

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader
        title="Önerilerim"
        subtitle="Trabzone'a eklediğin mekânların durumu"
        onBack={router.canGoBack() ? () => router.back() : undefined}
      />
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshing={query.isRefetching}
        onRefresh={() => void query.refetch()}
        ListEmptyComponent={
          query.isLoading ? (
            <ActivityIndicator color={theme.colors.primary} style={styles.loader} />
          ) : (
            <View style={styles.empty}>
              <Ionicons name="map-outline" size={34} color={theme.colors.textTertiary} />
              <AppText variant="body" color="textSecondary" align="center">
                Henüz mekân önerin yok.
              </AppText>
              <AppText variant="caption" color="textTertiary" align="center">
                Check-in sırasında “Mekân öner” ile Trabzone haritasını büyütebilirsin.
              </AppText>
            </View>
          )
        }
        renderItem={({ item }) => {
          const meta = STATUS_META[item.status] ?? STATUS_META.pending;
          const colors = toneColor(meta.tone, theme);
          const payload = item.payload;
          const canRespond = item.status === 'needs_information';
          const open = respondFor === item.id;
          return (
            <Card style={styles.card} padding={14}>
              <View style={styles.cardHead}>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {payload.name}
                  </AppText>
                  <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                    {payload.address ?? 'Adres girilmedi'} · {formatRelativeTr(item.created_at)}
                  </AppText>
                </View>
                <View style={[styles.statusChip, { backgroundColor: colors.bg }]}>
                  <Ionicons name={meta.icon} size={12} color={colors.fg} />
                  <AppText variant="caption" style={{ color: colors.fg }}>
                    {meta.label}
                  </AppText>
                </View>
              </View>

              {item.review_note ? (
                <View style={[styles.noteBox, { backgroundColor: theme.colors.surfaceMuted }]}>
                  <AppText variant="caption" color="textSecondary">
                    {item.review_note}
                  </AppText>
                </View>
              ) : null}

              {item.status === 'approved' && item.created_place_id ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(`/places/${item.created_place_id}` as never)}
                  style={styles.linkRow}
                >
                  <Ionicons name="location-outline" size={14} color={theme.colors.primary} />
                  <AppText variant="caption" color="primary">
                    {item.place_name ?? 'Mekânı aç'}
                  </AppText>
                </Pressable>
              ) : null}

              {canRespond ? (
                open ? (
                  <View style={styles.respondBox}>
                    <TextInput
                      value={info}
                      onChangeText={setInfo}
                      placeholder="İstenen bilgiyi yaz (açıklama, telefon, adres...)"
                      placeholderTextColor={theme.colors.textTertiary}
                      multiline
                      style={[
                        styles.input,
                        {
                          color: theme.colors.text,
                          borderColor: theme.colors.border,
                          backgroundColor: theme.colors.inputBackground,
                        },
                      ]}
                    />
                    <TextInput
                      value={note}
                      onChangeText={setNote}
                      placeholder="Not (isteğe bağlı)"
                      placeholderTextColor={theme.colors.textTertiary}
                      style={[
                        styles.input,
                        {
                          color: theme.colors.text,
                          borderColor: theme.colors.border,
                          backgroundColor: theme.colors.inputBackground,
                        },
                      ]}
                    />
                    <Button
                      label="Bilgiyi gönder"
                      onPress={() => sendResponse(item.id)}
                      loading={respond.isPending}
                      disabled={!info.trim() || respond.isPending}
                    />
                  </View>
                ) : (
                  <Button
                    label="Ek bilgi gönder"
                    variant="outline"
                    leftIcon={
                      <Ionicons name="create-outline" size={16} color={theme.colors.primary} />
                    }
                    onPress={() => setRespondFor(item.id)}
                  />
                )
              ) : null}
            </Card>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: 14, gap: 10, flexGrow: 1 },
  loader: { marginTop: 40 },
  empty: { alignItems: 'center', gap: 8, paddingTop: 60, paddingHorizontal: 30 },
  card: { gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  flex: { flex: 1, gap: 2 },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  noteBox: { borderRadius: 10, padding: 10 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  respondBox: { gap: 8 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
});
