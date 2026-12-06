import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { ActionSheet, AppText, Badge, Button, Card, IconButton, Screen, type ActionSheetItem } from '@/components/ui';
import { POLL_STATE_META } from '@/features/polls/constants';
import { useMyPolls, usePollAction } from '@/features/polls/hooks/use-polls';
import type { Poll } from '@/features/polls/types';
import { pollShareLink, shareSnippet } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

/** "Anketlerim": kullanıcının oluşturduğu anketlerin yönetim listesi. */
export default function MyPollsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const polls = useMyPolls();
  const action = usePollAction();

  const [sheetPoll, setSheetPoll] = useState<Poll | null>(null);
  const [error, setError] = useState<string | null>(null);

  const items = useMemo(() => polls.data ?? [], [polls.data]);

  const sharePoll = (poll: Poll) => {
    haptics.selection();
    void shareContent({
      title: 'Trabzone Anketi',
      message: `${shareSnippet(poll.question, 160)}\n\n${pollShareLink(poll.id)}`,
      url: pollShareLink(poll.id),
    });
  };

  const runAction = (key: string) => {
    if (!sheetPoll) return;
    const poll = sheetPoll;
    setSheetPoll(null);
    if (key === 'edit') {
      router.push(`/polls/compose?id=${poll.id}` as never);
      return;
    }
    if (key === 'share') {
      sharePoll(poll);
      return;
    }
    if (key === 'stats') {
      router.push(`/poll/${poll.id}` as never);
      return;
    }
    action.mutate(
      { pollId: poll.id, action: key as never },
      { onError: (failure) => setError(failure.message || 'İşlem başarısız.') },
    );
  };

  const sheetItems = useMemo(() => {
    if (!sheetPoll) return [];
    const editable = ['draft', 'active', 'paused', 'scheduled'].includes(sheetPoll.state);
    const items: ActionSheetItem[] = [
      { key: 'stats', label: 'İstatistikler ve oy verenler', icon: 'stats-chart-outline' },
      { key: 'share', label: 'Paylaş', icon: 'share-social-outline' },
    ];
    if (editable) {
      items.push({ key: 'edit', label: 'Düzenle', icon: 'create-outline' });
    }
    if (sheetPoll.state === 'active') {
      items.push({ key: 'pause', label: 'Duraklat', icon: 'pause-outline' });
    }
    if (sheetPoll.state === 'paused') {
      items.push({ key: 'resume', label: 'Yeniden başlat', icon: 'play-outline' });
    }
    if (sheetPoll.state === 'draft' || sheetPoll.state === 'scheduled') {
      items.push({ key: 'activate', label: 'Yayınla', icon: 'rocket-outline' });
    }
    if (['active', 'paused', 'draft', 'scheduled'].includes(sheetPoll.state)) {
      items.push({ key: 'close', label: 'Kapat', icon: 'lock-closed-outline' });
    }
    items.push({ key: 'delete', label: 'Sil', icon: 'trash-outline', destructive: true });
    return items;
  }, [sheetPoll]);

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <View style={styles.header}>
        <IconButton name="chevron-back" accessibilityLabel="Geri" variant="surface" size={20} onPress={() => router.back()} />
        <AppText variant="h3">Anketlerim</AppText>
        <IconButton
          name="add"
          accessibilityLabel="Yeni anket"
          variant="surface"
          size={20}
          onPress={() => router.push('/polls/compose' as never)}
        />
      </View>

      {error ? (
        <AppText variant="caption" color="danger" style={styles.error}>{error}</AppText>
      ) : null}

      <FlatList
        data={items}
        keyExtractor={(poll) => poll.id}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          polls.isLoading ? (
            <AppText variant="body" color="textSecondary" align="center" style={styles.empty}>
              Yükleniyor…
            </AppText>
          ) : (
            <View style={styles.center}>
              <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="stats-chart-outline" size={26} color={theme.colors.primaryDeep} />
              </View>
              <AppText variant="bodyStrong" align="center">Henüz anketin yok</AppText>
              <AppText variant="body" color="textSecondary" align="center">
                İlk anketini oluştur; herkes oy verebilsin, sonuçları sen takip et.
              </AppText>
              <View style={styles.emptyAction}>
                <Button label="Anket oluştur" onPress={() => router.push('/polls/compose' as never)} />
              </View>
            </View>
          )
        }
        renderItem={({ item }) => {
          const meta = POLL_STATE_META[item.state] ?? { label: item.state, tone: 'neutral' as const };
          return (
            <Card padding={0} style={styles.rowCard}>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(`/poll/${item.id}` as never)}
                style={({ pressed }) => [styles.row, { opacity: pressed ? 0.8 : 1 }]}
              >
                <View style={[styles.rowIcon, { backgroundColor: theme.colors.primarySoft }]}>
                  <Ionicons name="stats-chart-outline" size={15} color={theme.colors.primaryDeep} />
                </View>
                <View style={styles.rowText}>
                  <AppText variant="label" numberOfLines={2}>{item.question}</AppText>
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    {item.options.length} seçenek · {item.total_votes} oy · {formatRelativeTr(item.created_at)}
                  </AppText>
                </View>
                <Badge label={meta.label} tone={meta.tone} />
                <IconButton
                  name="ellipsis-horizontal"
                  accessibilityLabel="İşlemler"
                  variant="plain"
                  size={18}
                  onPress={() => setSheetPoll(item)}
                />
              </Pressable>
            </Card>
          );
        }}
      />

      <ActionSheet
        visible={sheetPoll != null}
        title={sheetPoll?.question}
        message={sheetPoll ? `${sheetPoll.total_votes} oy · ${POLL_STATE_META[sheetPoll.state]?.label ?? ''}` : undefined}
        items={sheetItems}
        onSelect={runAction}
        onClose={() => setSheetPoll(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 8 },
  list: { padding: 12, gap: 8, paddingBottom: 40 },
  rowCard: { overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  rowIcon: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 3, minWidth: 0 },
  empty: { paddingVertical: 40 },
  emptyIcon: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24, paddingTop: 60 },
  emptyAction: { marginTop: 8, alignSelf: 'stretch' },
  error: { paddingHorizontal: 16, paddingTop: 4 },
});
