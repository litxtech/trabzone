import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Card } from '@/components/ui';
import { pollShareLink, shareSnippet } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import { useVotePoll } from '../hooks/use-polls';
import type { Poll } from '../types';

export function pollTimeLeft(poll: Poll): string | null {
  if (!poll.closes_at) return null;
  const ms = new Date(poll.closes_at).getTime() - Date.now();
  if (ms <= 0) return 'Süresi doldu';
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return '1 saatten az kaldı';
  if (hours < 24) return `${hours} saat kaldı`;
  const days = Math.floor(hours / 24);
  return `${days} gün kaldı`;
}

const STATE_LABEL: Record<string, string> = {
  scheduled: 'Yakında başlıyor',
  paused: 'Duraklatıldı',
  closed: 'Sona erdi',
  cancelled: 'İptal edildi',
};

/**
 * Feed'deki genel anket kartı: seçeneklere dokunarak oy verir;
 * oy sonrası (veya sonuçlar açıksa) yüzde çubukları gösterilir.
 */
export function PollCard({ poll }: { poll: Poll }) {
  const { theme } = useTheme();
  const router = useRouter();
  const vote = useVotePoll();
  const [error, setError] = useState<string | null>(null);

  const openDetail = () => {
    router.push(`/poll/${poll.id}` as never);
  };

  const sharePoll = () => {
    haptics.selection();
    void shareContent({
      title: 'Trabzone Anketi',
      message: `${shareSnippet(poll.question, 160)}\n\n${pollShareLink(poll.id)}`,
      url: pollShareLink(poll.id),
    });
  };

  const voted = poll.my_vote != null;
  const canVote = poll.state === 'active' && (!voted || poll.allow_change);
  const showResults = poll.results_visible;
  const left = pollTimeLeft(poll);

  const castVote = (optionId: string) => {
    if (!canVote || vote.isPending) return;
    setError(null);
    haptics.selection();
    vote.mutate(
      { pollId: poll.id, optionId },
      {
        onError: (failure) => {
          const message = failure.message.toLowerCase();
          setError(
            message.includes('vote_locked') || message.includes('kilitli')
              ? 'Oyun kilitli; bu ankette oy değiştirilemez.'
              : 'Oy kaydedilemedi. Tekrar dene.',
          );
        },
      },
    );
  };

  return (
    <Card padding={14} style={styles.card}>
      <View style={styles.head}>
        <View style={[styles.iconWrap, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="stats-chart-outline" size={16} color={theme.colors.primaryDeep} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText variant="overline" color="textTertiary">
            ANKET{poll.is_mine ? ' · SENİN' : poll.created_by_name ? ` · ${poll.created_by_name}` : ''}
          </AppText>
          {poll.state !== 'active' ? (
            <AppText variant="caption" color="textSecondary">
              {STATE_LABEL[poll.state] ?? poll.state}
            </AppText>
          ) : null}
        </View>
        {left ? (
          <View style={styles.timePill}>
            <Ionicons name="time-outline" size={11} color={theme.colors.textTertiary} />
            <AppText variant="caption" color="textTertiary">
              {left}
            </AppText>
          </View>
        ) : null}
        {poll.is_mine ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Anketi yönet"
            onPress={openDetail}
            hitSlop={8}
            style={({ pressed }) => [styles.headAction, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="settings-outline" size={16} color={theme.colors.textTertiary} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Anketi paylaş"
          onPress={sharePoll}
          hitSlop={8}
          style={({ pressed }) => [styles.headAction, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="share-social-outline" size={16} color={theme.colors.textTertiary} />
        </Pressable>
      </View>

      <Pressable accessibilityRole="button" onPress={openDetail}>
        <AppText variant="bodyStrong" style={styles.question}>
          {poll.question}
        </AppText>
      </Pressable>

      <View style={styles.options}>
        {poll.options.map((option) => {
          const mine = option.mine || poll.my_vote === option.id;
          const pct = showResults ? option.pct : null;
          const tappable = canVote && poll.state === 'active';
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              disabled={!tappable || vote.isPending}
              onPress={() => castVote(option.id)}
              style={({ pressed }) => [
                styles.option,
                {
                  borderColor: mine ? theme.colors.primary : theme.colors.border,
                  backgroundColor: mine ? theme.colors.primarySoft : theme.colors.surface,
                  opacity: pressed && tappable ? 0.75 : 1,
                },
              ]}
            >
              {pct != null ? (
                <View
                  style={[
                    styles.bar,
                    {
                      width: `${Math.max(2, Math.min(100, pct))}%`,
                      backgroundColor: mine
                        ? theme.colors.primary
                        : theme.colors.primarySoft,
                    },
                  ]}
                />
              ) : null}
              <View style={styles.optionRow}>
                {mine ? (
                  <Ionicons
                    name="checkmark-circle"
                    size={15}
                    color={theme.colors.primary}
                    style={styles.check}
                  />
                ) : (
                  <View style={[styles.radio, { borderColor: theme.colors.border }]} />
                )}
                <AppText variant="label" style={styles.optionLabel} numberOfLines={2}>
                  {option.label}
                </AppText>
                {pct != null ? (
                  <AppText variant="caption" color="textSecondary" style={styles.pct}>
                    %{pct}
                    {option.votes != null ? ` · ${option.votes}` : ''}
                  </AppText>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.footer}>
        <AppText variant="caption" color="textTertiary">
          {poll.total_votes > 0
            ? `${poll.total_votes} oy`
            : 'İlk oy senin olsun'}
          {voted && poll.allow_change && poll.state === 'active'
            ? ' · Oyunuzu değiştirebilirsiniz'
            : ''}
        </AppText>
        {!showResults && voted ? (
          <AppText variant="caption" color="textTertiary">
            Sonuçlar oy verince görünür
          </AppText>
        ) : null}
      </View>

      {error ? (
        <AppText variant="caption" color="danger" style={styles.error}>
          {error}
        </AppText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  question: { lineHeight: 21 },
  options: { gap: 7 },
  option: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    minHeight: 44,
    justifyContent: 'center',
  },
  bar: { position: 'absolute', top: 0, bottom: 0, left: 0, opacity: 0.28 },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  radio: { width: 15, height: 15, borderRadius: 8, borderWidth: 1.5 },
  check: { marginLeft: -2 },
  optionLabel: { flex: 1 },
  pct: { fontVariant: ['tabular-nums'] },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  headAction: { padding: 4 },
  error: { marginTop: 2 },
});
