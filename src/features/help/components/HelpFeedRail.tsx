import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { HelpRequestCard } from '@/features/help/components/HelpRequestCard';
import type { HelpRequest } from '@/features/help/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/**
 * Akış gönderilerinin arasına yerleşen Dost Zorda rayı: Check-insRail ile
 * birebir aynı pencere dili — başlık + "Tümü" ve sağa/sola kaydırılan
 * yatay canlı-pencere hücreleri. Veriyi feed çeker; çağrı yoksa satır
 * hiç kurulmaz.
 */
export function HelpFeedRail({ items }: { items: HelpRequest[] }) {
  const { theme } = useTheme();
  const router = useRouter();

  if (items.length === 0) {
    return null;
  }

  const open = (request: HelpRequest, offer = false) => {
    haptics.tap();
    router.push(`/help/request/${request.id}${offer ? '?offer=1' : ''}` as never);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <LinearGradient
            colors={theme.gradients.primary}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.badge}
          >
            <Ionicons name="hand-left" size={14} color={theme.colors.onPrimary} />
          </LinearGradient>
          <View>
            <AppText variant="bodyStrong">Dost Zorda</AppText>
            <AppText variant="caption" color="textTertiary">
              Yakınındaki yardım çağrıları
            </AppText>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tüm çağrılar"
          onPress={() => {
            haptics.tap();
            router.push('/help/discover' as never);
          }}
          hitSlop={8}
          style={({ pressed }) => [
            styles.more,
            { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <AppText variant="label" color="primary">
            Tümü
          </AppText>
          <Ionicons name="chevron-forward" size={13} color={theme.colors.primary} />
        </Pressable>
      </View>
      <FlatList
        horizontal
        data={items}
        keyExtractor={(request) => request.id}
        renderItem={({ item }) => (
          <View style={styles.cell}>
            <HelpRequestCard
              request={item}
              grid
              onPress={() => open(item)}
              onHelp={item.is_mine ? undefined : () => open(item, true)}
            />
          </View>
        )}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={5}
        removeClippedSubviews
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10, paddingVertical: 12 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  badge: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  more: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  row: { gap: 10, paddingHorizontal: 20 },
  // Check-in penceresiyle aynı genişlik; kart oranıyla aynı dikey dil.
  cell: { width: 148 },
});
