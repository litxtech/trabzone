import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ActionSheet, AppText, Avatar, Badge, Button, Card, Screen, type ActionSheetItem } from '@/components/ui';
import { PollCard, pollTimeLeft } from '@/features/polls/components/PollCard';
import { POLL_STATE_META } from '@/features/polls/constants';
import { usePoll, usePollAction, usePollVoters } from '@/features/polls/hooks/use-polls';
import type { Poll, PollVoter } from '@/features/polls/types';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { pollShareLink, shareSnippet } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

/**
 * Anket detayı (`/poll/{id}`): paylaşım bağlantısının uygulama içi hedefi.
 * Herkes oy verir; sahip ayrıca istatistik, oy veren listesi ve yönetim
 * aksiyonlarını görür.
 */
export default function PollDetailScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const pollId = typeof params.id === 'string' ? params.id : '';

  const poll = usePoll(pollId || undefined);
  const data = poll.data ?? null;
  const mine = data?.is_mine === true;
  const voters = usePollVoters(pollId || undefined, mine);
  const action = usePollAction();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sharePoll = () => {
    if (!data) return;
    haptics.selection();
    void shareContent({
      title: 'Trabzone Anketi',
      message: `${shareSnippet(data.question, 160)}\n\n${pollShareLink(data.id)}`,
      url: pollShareLink(data.id),
    });
  };

  const runAction = (key: string) => {
    setSheetOpen(false);
    if (!data) return;
    if (key === 'edit') {
      router.push(`/polls/compose?id=${data.id}` as never);
      return;
    }
    if (key === 'share') {
      sharePoll();
      return;
    }
    action.mutate(
      { pollId: data.id, action: key as never },
      {
        onSuccess: () => {
          if (key === 'delete') router.replace('/polls' as never);
        },
        onError: (failure) => setError(failure.message || 'İşlem başarısız.'),
      },
    );
  };

  const sheetItems = useMemo<ActionSheetItem[]>(() => {
    if (!data) return [];
    const editable = ['draft', 'active', 'paused', 'scheduled'].includes(data.state);
    const items: ActionSheetItem[] = [
      { key: 'share', label: 'Paylaş', icon: 'share-social-outline' },
    ];
    if (editable) {
      items.push({ key: 'edit', label: 'Düzenle', icon: 'create-outline' });
    }
    if (data.state === 'active') {
      items.push({ key: 'pause', label: 'Duraklat', icon: 'pause-outline' });
    }
    if (data.state === 'paused') {
      items.push({ key: 'resume', label: 'Yeniden başlat', icon: 'play-outline' });
    }
    if (data.state === 'draft' || data.state === 'scheduled') {
      items.push({ key: 'activate', label: 'Yayınla', icon: 'rocket-outline' });
    }
    if (['active', 'paused', 'draft', 'scheduled'].includes(data.state)) {
      items.push({ key: 'close', label: 'Kapat', icon: 'lock-closed-outline' });
      items.push({ key: 'cancel', label: 'İptal et', icon: 'close-circle-outline', destructive: true });
    }
    items.push({ key: 'delete', label: 'Sil', icon: 'trash-outline', destructive: true });
    return items;
  }, [data]);

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <ScreenHeaderLite
        title="Anket"
        onBack={() => router.back()}
        right={
          data ? (
            <View style={styles.headerActions}>
              {mine ? (
                <HeaderBtn icon="create-outline" label="Düzenle" onPress={() => router.push(`/polls/compose?id=${data.id}` as never)} />
              ) : null}
              <HeaderBtn icon="share-social-outline" label="Paylaş" onPress={sharePoll} />
            </View>
          ) : null
        }
      />

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {poll.isLoading ? (
          <AppText variant="body" color="textSecondary" align="center" style={styles.empty}>
            Yükleniyor…
          </AppText>
        ) : !data ? (
          <View style={styles.center}>
            <Ionicons name="alert-circle-outline" size={28} color={theme.colors.textTertiary} />
            <AppText variant="body" color="textSecondary" align="center">
              Anket bulunamadı ya da kaldırıldı.
            </AppText>
          </View>
        ) : (
          <>
            <PollCard poll={data} />

            <StatsCard poll={data} />

            {mine ? (
              <Card padding={14} style={styles.manage}>
                <View style={styles.manageHead}>
                  <AppText variant="overline" color="textTertiary">YÖNETİM</AppText>
                  <Badge
                    label={POLL_STATE_META[data.state]?.label ?? data.state}
                    tone={POLL_STATE_META[data.state]?.tone ?? 'neutral'}
                  />
                </View>
                <View style={styles.manageActions}>
                  <Button label="Anketi yönet" variant="secondary" onPress={() => setSheetOpen(true)} />
                </View>
              </Card>
            ) : null}

            {mine ? <VotersCard poll={data} voters={voters.data?.voters ?? []} loading={voters.isLoading} /> : null}

            {error ? (
              <AppText variant="caption" color="danger" style={styles.error}>{error}</AppText>
            ) : null}
          </>
        )}
      </ScrollView>

      <ActionSheet
        visible={sheetOpen}
        title={data?.question}
        message={data ? `${data.total_votes} oy · ${POLL_STATE_META[data.state]?.label ?? ''}` : undefined}
        items={sheetItems}
        onSelect={runAction}
        onClose={() => setSheetOpen(false)}
      />
    </Screen>
  );
}

function StatsCard({ poll }: { poll: Poll }) {
  const { theme } = useTheme();
  const visible = poll.results_visible;
  return (
    <Card padding={14} style={styles.stats}>
      <View style={styles.manageHead}>
        <AppText variant="overline" color="textTertiary">İSTATİSTİK</AppText>
        <AppText variant="caption" color="textSecondary">
          {poll.total_votes} kişi oy verdi
        </AppText>
      </View>
      {poll.options.map((option) => {
        const pct = visible ? option.pct ?? 0 : null;
        return (
          <View key={option.id} style={styles.statRow}>
            <View style={styles.statLabels}>
              <AppText variant="label" numberOfLines={1} style={{ flex: 1 }}>
                {option.label}
                {option.mine ? '  ✓' : ''}
              </AppText>
              {pct != null ? (
                <AppText variant="caption" color="textSecondary" style={styles.statPct}>
                  %{pct} · {option.votes ?? 0} oy
                </AppText>
              ) : (
                <AppText variant="caption" color="textTertiary">gizli</AppText>
              )}
            </View>
            <View style={[styles.statBar, { backgroundColor: theme.colors.surfaceMuted }]}>
              {pct != null ? (
                <View
                  style={[
                    styles.statFill,
                    {
                      width: `${Math.max(2, pct)}%`,
                      backgroundColor: option.mine ? theme.colors.primary : theme.colors.primarySoft,
                    },
                  ]}
                />
              ) : null}
            </View>
          </View>
        );
      })}
      <AppText variant="caption" color="textTertiary" style={styles.statFoot}>
        {formatRelativeTr(poll.created_at)} oluşturuldu
        {poll.closes_at ? ` · ${pollTimeLeft(poll) ?? 'süresi doldu'}` : ' · Süresiz'}
      </AppText>
    </Card>
  );
}

function VotersCard({ poll, voters, loading }: { poll: Poll; voters: PollVoter[]; loading: boolean }) {
  const { theme } = useTheme();
  return (
    <Card padding={14} style={styles.voters}>
      <View style={styles.manageHead}>
        <AppText variant="overline" color="textTertiary">OY VERENLER</AppText>
        <AppText variant="caption" color="textSecondary">{poll.total_votes} kişi</AppText>
      </View>
      {loading ? (
        <AppText variant="caption" color="textSecondary">Yükleniyor…</AppText>
      ) : voters.length === 0 ? (
        <AppText variant="caption" color="textSecondary">Henüz oy veren yok.</AppText>
      ) : (
        voters.map((voter) => (
          <VoterRow key={`${voter.user_id}-${voter.voted_at}`} voter={voter} />
        ))
      )}
      {voters.length < poll.total_votes ? (
        <AppText variant="caption" color="textTertiary" style={styles.statFoot}>
          İlk {voters.length} oy gösteriliyor.
        </AppText>
      ) : null}
      <View style={[styles.privacyNote, { borderTopColor: theme.colors.border }]}>
        <Ionicons name="lock-closed-outline" size={12} color={theme.colors.textTertiary} />
        <AppText variant="caption" color="textTertiary">
          Oy verenler yalnızca anket sahibine gösterilir.
        </AppText>
      </View>
    </Card>
  );
}

function VoterRow({ voter }: { voter: PollVoter }) {
  const { theme } = useTheme();
  const uri = useMemo(() => mediaPublicUrl('avatar', voter.avatar_path), [voter.avatar_path]);
  return (
    <View style={styles.voterRow}>
      <Avatar uri={uri} name={voter.display_name} size={34} />
      <View style={styles.voterText}>
        <View style={styles.voterNameRow}>
          <AppText variant="label" numberOfLines={1}>{voter.display_name}</AppText>
          {voter.is_verified ? (
            <Ionicons name="checkmark-circle" size={13} color={theme.colors.primary} />
          ) : null}
        </View>
        <AppText variant="caption" color="textSecondary" numberOfLines={1}>
          @{voter.username} · {formatRelativeTr(voter.voted_at)}
        </AppText>
      </View>
      <View style={[styles.voterChoice, { backgroundColor: theme.colors.primarySoft }]}>
        <AppText variant="caption" color="primary" numberOfLines={1} style={{ maxWidth: 120 }}>
          {voter.option_label}
        </AppText>
      </View>
    </View>
  );
}

function ScreenHeaderLite({ title, onBack, right }: { title: string; onBack: () => void; right?: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Geri"
        onPress={onBack}
        style={[styles.backBtn, { backgroundColor: theme.colors.surface }]}
      >
        <Ionicons name="chevron-back" size={20} color={theme.colors.text} />
      </Pressable>
      <AppText variant="h3" style={{ flex: 1 }} numberOfLines={1}>{title}</AppText>
      {right}
    </View>
  );
}

function HeaderBtn({ icon, label, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.headerBtn, { backgroundColor: theme.colors.surface, opacity: pressed ? 0.7 : 1 }]}
    >
      <Ionicons name={icon} size={18} color={theme.colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  backBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  headerActions: { flexDirection: 'row', gap: 8 },
  headerBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  body: { padding: 12, gap: 12, paddingBottom: 48 },
  empty: { paddingVertical: 40 },
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24, paddingTop: 60 },
  stats: { gap: 10 },
  statRow: { gap: 5 },
  statLabels: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statPct: { fontVariant: ['tabular-nums'] },
  statBar: { height: 8, borderRadius: 4, overflow: 'hidden' },
  statFill: { height: 8, borderRadius: 4 },
  statFoot: { marginTop: 2 },
  manage: { gap: 10 },
  manageHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  manageActions: { gap: 8 },
  voters: { gap: 10 },
  voterRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  voterText: { flex: 1, minWidth: 0, gap: 1 },
  voterNameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  voterChoice: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  privacyNote: { flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  error: { marginTop: 2 },
});
