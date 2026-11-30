import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useWeeklyMembers } from '../hooks/use-welcome';

/**
 * Keşfet ekranının üstündeki "Haftanın yeni üyeleri" rayı.
 * `welcome.weekly_members` bayrağı kapalıyken veya liste boşken hiçbir şey
 * çizmez; ray yalnızca public bayraklar açıksa RPC'yi çalıştırır.
 */
export function WeeklyMembersRail() {
  const { theme } = useTheme();
  const router = useRouter();
  const flags = useFeatureFlags().data;
  const enabled =
    flags?.['welcome.enabled'] !== false && flags?.['welcome.weekly_members'] !== false;
  const members = useWeeklyMembers(enabled);

  if (!enabled) {
    return null;
  }
  const items = members.data ?? [];
  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.titleRow}>
        <Ionicons name="sparkles-outline" size={14} color={theme.colors.primaryDeep} />
        <AppText variant="overline" color="textTertiary">
          HAFTANIN YENİ ÜYELERİ
        </AppText>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {items.map((member) => {
          const name =
            `${member.first_name ?? ''} ${member.last_name ?? ''}`.trim() ||
            member.username;
          return (
            <Pressable
              key={member.id}
              accessibilityRole="button"
              accessibilityLabel={`${name} profilini aç`}
              onPress={() => {
                haptics.tap();
                router.push(`/profile/${member.username}` as never);
              }}
              style={({ pressed }) => [styles.item, { opacity: pressed ? 0.7 : 1 }]}
            >
              <Avatar
                uri={mediaPublicUrl('avatar', member.avatar_path)}
                name={name}
                size={56}
              />
              <AppText variant="caption" numberOfLines={1} style={styles.name}>
                {name.split(' ')[0]}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  row: { gap: 14, paddingVertical: 10, paddingRight: 8 },
  item: { alignItems: 'center', gap: 5, width: 64 },
  name: { textAlign: 'center' },
});
