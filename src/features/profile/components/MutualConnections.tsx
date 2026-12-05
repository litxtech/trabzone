import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar, GlassSheet, Skeleton } from '@/components/ui';
import { useMutualConnections } from '@/features/profile/hooks/use-mutual-connections';
import type { MutualConnection } from '@/features/profile/services/social-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

const PREVIEW_AVATARS = 5;
const AVATAR = 34;
const OVERLAP = 10;

function displayName(person: {
  first_name: string | null;
  last_name: string | null;
  username: string;
}) {
  return `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() || person.username;
}

function firstName(person: MutualConnection) {
  return person.first_name?.trim() || person.username;
}

/** Üst üste binen ortak arkadaş avatarları; yüzey rengiyle ayrıştırılır. */
function MutualAvatarStack({ items }: { items: MutualConnection[] }) {
  const { theme } = useTheme();
  return (
    <View style={styles.stack}>
      {items.slice(0, PREVIEW_AVATARS).map((person, index) => (
        <View
          key={person.user_id}
          style={[
            styles.stackItem,
            {
              marginLeft: index === 0 ? 0 : -OVERLAP,
              zIndex: items.length - index,
              borderColor: theme.colors.surface,
              backgroundColor: theme.colors.surface,
            },
          ]}
        >
          <Avatar
            uri={mediaPublicUrl('avatar', person.avatar_path)}
            name={displayName(person)}
            size={AVATAR - 4}
          />
        </View>
      ))}
    </View>
  );
}

function MutualRow({ person, onOpen }: { person: MutualConnection; onOpen: () => void }) {
  const { theme } = useTheme();
  const name = displayName(person);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} profilini aç`}
      onPress={onOpen}
      style={({ pressed }) => [
        styles.row,
        { opacity: pressed ? 0.75 : 1 },
      ]}
    >
      <Avatar uri={mediaPublicUrl('avatar', person.avatar_path)} name={name} size={44} />
      <View style={styles.rowText}>
        <View style={styles.rowName}>
          <AppText variant="bodyStrong" numberOfLines={1} style={styles.rowNameText}>
            {name}
          </AppText>
          {person.is_verified ? (
            <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
          ) : null}
        </View>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          @{person.username}
          {person.city ? ` · ${person.city}` : ''}
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={17} color={theme.colors.textTertiary} />
    </Pressable>
  );
}

/**
 * Profildeki ortak arkadaş şeridi: iki hesapla da arkadaş olan kullanıcıların
 * avatar yığınını ve sayısını gösterir. Dokununca tüm liste alt sayfada açılır.
 * Ortak arkadaş yoksa hiçbir şey çizmez.
 */
export function MutualConnections({ userId }: { userId: string }) {
  const { theme } = useTheme();
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);

  const preview = useMutualConnections(userId, { limit: PREVIEW_AVATARS });
  const full = useMutualConnections(userId, {
    limit: 100,
    enabled: sheetOpen,
  });

  const data = preview.data;
  const label = useMemo(() => {
    if (!data || data.count === 0) {
      return null;
    }
    if (data.count <= 2) {
      const names = data.items.slice(0, 2).map(firstName).join(', ');
      return `${names} ortak arkadaşın var`;
    }
    const names = data.items.slice(0, 2).map(firstName).join(', ');
    return `${names} +${data.count - 2} ortak arkadaşın var`;
  }, [data]);

  if (preview.isLoading) {
    return (
      <View style={styles.previewRow}>
        <Skeleton height={AVATAR} width={AVATAR * 2.4} radius={AVATAR / 2} />
        <Skeleton height={13} width={140} />
      </View>
    );
  }
  if (!data || data.count === 0 || !label) {
    return null;
  }

  const openProfile = (username: string) => {
    haptics.tap();
    setSheetOpen(false);
    router.push(`/profile/${username}` as never);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${data.count} ortak arkadaşını görüntüle`}
        onPress={() => {
          haptics.tap();
          setSheetOpen(true);
        }}
        style={({ pressed }) => [
          styles.previewRow,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            opacity: pressed ? 0.75 : 1,
          },
        ]}
      >
        <MutualAvatarStack items={data.items} />
        <AppText variant="caption" color="textSecondary" numberOfLines={1} style={styles.previewText}>
          {label}
        </AppText>
        <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
      </Pressable>

      <GlassSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Ortak arkadaşlar"
        subtitle={data.count === 1 ? '1 ortak arkadaş' : `${data.count} ortak arkadaş`}
      >
        {full.isLoading ? (
          <View style={styles.sheetLoading}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : (
          <FlatList
            data={full.data?.items ?? []}
            keyExtractor={(item) => item.user_id}
            renderItem={({ item }) => (
              <MutualRow person={item} onOpen={() => openProfile(item.username)} />
            )}
            showsVerticalScrollIndicator={false}
            style={styles.sheetList}
          />
        )}
      </GlassSheet>
    </>
  );
}

const styles = StyleSheet.create({
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  previewText: { flex: 1 },
  stack: { flexDirection: 'row', alignItems: 'center' },
  stackItem: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  sheetLoading: { paddingVertical: 40, alignItems: 'center' },
  sheetList: { maxHeight: 420 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 9,
  },
  rowText: { flex: 1, gap: 1 },
  rowName: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rowNameText: { flexShrink: 1 },
});
