import { StyleSheet, View } from 'react-native';

import { useActivePolls } from '../hooks/use-polls';
import { PollCard } from './PollCard';

const MAX_CARDS = 3;

/**
 * Feed başlığındaki genel anket bölümü: en fazla 3 aktif anket kartı.
 * Aktif anket yoksa hiçbir şey çizmez; oluşturma/yönetim girişi
 * hamburger menüdeki "Anketler" satırındadır.
 */
export function PollsSection() {
  const polls = useActivePolls(MAX_CARDS);
  const items = (polls.data ?? []).slice(0, MAX_CARDS);
  if (items.length === 0) {
    return null;
  }
  return (
    <View style={styles.wrap}>
      {items.map((poll) => (
        <PollCard key={poll.id} poll={poll} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10, marginTop: 10 },
});
