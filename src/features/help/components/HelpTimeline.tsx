import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

import { EVENT_LABELS } from '../constants';
import type { HelpEvent } from '../types';

function formatAt(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  return `${day} · ${time}`;
}

function eventIcon(event: string): { name: keyof typeof Ionicons.glyphMap; tone: 'done' | 'now' | 'wait' } {
  switch (event) {
    case 'resolved':
    case 'notice_sent':
      return { name: 'checkmark-circle', tone: 'done' };
    case 'confirm_conflict':
    case 'notice_failed':
      return { name: 'warning', tone: 'wait' };
    case 'awaiting_confirm':
    case 'expired':
      return { name: 'time-outline', tone: 'now' };
    case 'cancelled':
      return { name: 'close-circle-outline', tone: 'wait' };
    default:
      return { name: 'ellipse', tone: 'done' };
  }
}

/** Çağrının çözüm takip çizelgesi: her aşama zaman damgasıyla listelenir. */
export function HelpTimeline({ events }: { events: HelpEvent[] }) {
  const { theme } = useTheme();
  if (events.length === 0) {
    return null;
  }
  return (
    <View style={styles.wrap}>
      {events.map((event, index) => {
        const icon = eventIcon(event.event);
        const color =
          icon.tone === 'done'
            ? theme.colors.success
            : icon.tone === 'now'
              ? theme.colors.primary
              : theme.colors.warning;
        const last = index === events.length - 1;
        return (
          <View key={event.id} style={styles.row}>
            <View style={styles.rail}>
              <Ionicons name={icon.name} size={16} color={color} />
              {!last ? (
                <View style={[styles.connector, { backgroundColor: theme.colors.border }]} />
              ) : null}
            </View>
            <View style={styles.body}>
              <AppText variant="label">
                {EVENT_LABELS[event.event] ?? event.event}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                {formatAt(event.at)}
              </AppText>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 0 },
  row: { flexDirection: 'row', gap: 10, minHeight: 34 },
  rail: { width: 18, alignItems: 'center' },
  connector: { width: 1.5, flex: 1, marginVertical: 2 },
  body: { flex: 1, paddingBottom: 12, gap: 1 },
});
