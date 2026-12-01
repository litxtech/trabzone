import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import type { AudioRoomPoll } from '@/features/audio-rooms/types';
import { haptics } from '@/utils/haptics';

function timeLeft(endsAt: string | null): string {
  if (!endsAt) {
    return '';
  }
  const diff = new Date(endsAt).getTime() - Date.now();
  if (diff <= 0) {
    return 'Sona erdi';
  }
  const minutes = Math.floor(diff / 60000);
  if (minutes < 60) {
    return `${minutes} dk`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours} sa ${minutes % 60} dk`;
}

/**
 * Canlı anket kartı: sonuçlar anonim (yalnızca toplam + seçenek bazlı
 * oy sayıları). Oy verme sunucuda tekilleştirilir.
 */
export function AudioRoomPollCard({
  poll,
  canModerate,
  onVote,
  onClose,
}: {
  poll: AudioRoomPoll;
  canModerate: boolean;
  onVote?: (optionId: string) => void;
  onClose?: () => void;
}) {
  const [votedOptionId, setVotedOptionId] = useState<string | null>(null);
  const total = poll.total_votes;

  const vote = (optionId: string) => {
    haptics.tap();
    if (votedOptionId || poll.status !== 'active') {
      return;
    }
    setVotedOptionId(optionId);
    onVote?.(optionId);
  };

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Ionicons name="stats-chart" size={14} color="#8FB8FF" />
          <AppText variant="label" color="#FFFFFF" numberOfLines={2} style={styles.question}>
            {poll.question}
          </AppText>
        </View>
        {canModerate && poll.status === 'active' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Anketi kapat"
            onPress={() => {
              haptics.tap();
              onClose?.();
            }}
            hitSlop={8}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={16} color="rgba(255,255,255,0.6)" />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.metaRow}>
        <AppText variant="caption" color="rgba(255,255,255,0.55)">
          {total} oy{poll.status === 'active' && poll.ends_at ? ` · ${timeLeft(poll.ends_at)} kaldı` : ''}
        </AppText>
        {poll.status !== 'active' ? (
          <AppText variant="caption" color="rgba(255,255,255,0.45)">
            Anket kapandı
          </AppText>
        ) : null}
      </View>

      <View style={styles.options}>
        {poll.options.map((option) => {
          const percent = total > 0 ? Math.round((option.votes / total) * 100) : 0;
          const isVoted = votedOptionId === option.id;
          const showResults = votedOptionId !== null || poll.status !== 'active';
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              disabled={poll.status !== 'active' || votedOptionId !== null}
              onPress={() => vote(option.id)}
              style={({ pressed }) => [
                styles.option,
                isVoted && styles.optionVoted,
                pressed && { opacity: 0.85 },
              ]}
            >
              {showResults ? (
                <View
                  style={[
                    styles.optionFill,
                    { width: `${Math.max(percent, 4)}%` as `${number}%` },
                  ]}
                />
              ) : null}
              <View style={styles.optionContent}>
                <AppText variant="body" color="#FFFFFF" numberOfLines={1}>
                  {option.label}
                </AppText>
                {showResults ? (
                  <AppText variant="caption" color="rgba(255,255,255,0.75)">
                    %{percent} · {option.votes}
                  </AppText>
                ) : null}
              </View>
              {!showResults && poll.status === 'active' ? (
                <Ionicons name="ellipse-outline" size={14} color="rgba(255,255,255,0.4)" />
              ) : null}
              {isVoted ? (
                <Ionicons name="checkmark-circle" size={14} color="#8FB8FF" />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(13,19,38,0.92)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    padding: 14,
    gap: 8,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  headerLeft: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  question: { flex: 1 },
  closeButton: { padding: 2 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  options: { gap: 6 },
  option: {
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  optionVoted: {
    borderColor: 'rgba(88,166,255,0.6)',
  },
  optionFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(88,166,255,0.18)',
  },
  optionContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
});
