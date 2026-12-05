import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Avatar, Skeleton } from '@/components/ui';
import type { MutualPreview, SuggestedProfile } from '@/features/discovery/services/suggestions-service';
import { useSuggestedPeople } from '@/features/discovery/hooks/use-suggestions';
import { useFollowingIds, useToggleFollow } from '@/features/profile/hooks/use-follow';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

const TILE_WIDTH = 158;
const MUTUAL_AVATAR = 20;
const MUTUAL_OVERLAP = 7;

function personName(person: { first_name: string | null; last_name: string | null; username: string }) {
  return (
    `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() || person.username
  );
}

/** Üst üste binen ortak arkadaş avatarları; yüzey rengiyle ayrıştırılır. */
function MutualAvatarStack({
  mutuals,
  extra,
}: {
  mutuals: MutualPreview[];
  extra: number;
}) {
  const { theme } = useTheme();
  const shown = mutuals.slice(0, 3);
  return (
    <View style={styles.stack}>
      {shown.map((person, index) => {
        const name = personName(person);
        return (
          <View
            key={`${person.username}-${index}`}
            style={[
              styles.stackItem,
              {
                marginLeft: index === 0 ? 0 : -MUTUAL_OVERLAP,
                borderColor: theme.colors.surface,
                backgroundColor: theme.colors.surface,
              },
            ]}
          >
            <Avatar
              uri={mediaPublicUrl('avatar', person.avatar_path)}
              name={name}
              size={MUTUAL_AVATAR - 4}
            />
          </View>
        );
      })}
      {extra > 0 ? (
        <View
          style={[
            styles.stackItem,
            styles.stackMore,
            {
              marginLeft: -MUTUAL_OVERLAP,
              borderColor: theme.colors.surface,
              backgroundColor: theme.colors.surfaceMuted,
            },
          ]}
        >
          <AppText variant="caption" color="textSecondary">
            +{extra}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function SuggestionTile({
  person,
  following,
  pending,
  onFollow,
  onOpen,
}: {
  person: SuggestedProfile;
  following: boolean;
  pending: boolean;
  onFollow: (person: SuggestedProfile) => void;
  onOpen: (person: SuggestedProfile) => void;
}) {
  const { theme } = useTheme();
  const name = personName(person);
  const avatarUri = mediaPublicUrl('avatar', person.avatar_path);
  const mutualCount = person.mutual_count;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} profilini aç`}
      onPress={() => onOpen(person)}
      style={({ pressed }) => [
        styles.tile,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <View style={styles.tileTop}>
        <Avatar uri={avatarUri} name={name} size={46} />
        <View style={styles.tileNames}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.name}>
              {name}
            </AppText>
            {person.is_verified ? (
              <VerifiedBadge name="checkmark-circle" size={13} color={theme.colors.primary} />
            ) : null}
          </View>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            @{person.username}
          </AppText>
        </View>
      </View>

      {mutualCount > 0 ? (
        <View style={styles.mutualRow}>
          <MutualAvatarStack mutuals={person.mutuals ?? []} extra={mutualCount - 3} />
          <AppText variant="caption" color="textSecondary" numberOfLines={1} style={styles.mutualText}>
            {mutualCount === 1 ? '1 ortak arkadaş' : `${mutualCount} ortak arkadaş`}
          </AppText>
        </View>
      ) : (
        <AppText variant="caption" color="textTertiary" numberOfLines={1} style={styles.mutualText}>
          {person.city ?? 'Yeni üye'}
        </AppText>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={following ? `${name} bağlantısını kaldır` : `${name} ile bağlantı kur`}
        accessibilityState={{ selected: following, busy: pending }}
        disabled={pending}
        onPress={() => onFollow(person)}
        style={({ pressed }) => [
          styles.followButton,
          {
            backgroundColor: following ? 'transparent' : theme.colors.primarySoft,
            borderColor: following ? theme.colors.border : theme.colors.primarySoft,
            opacity: pending ? 0.5 : pressed ? 0.75 : 1,
          },
        ]}
      >
        <Ionicons
          name={following ? 'checkmark' : 'person-add-outline'}
          size={13}
          color={following ? theme.colors.textSecondary : theme.colors.primaryDeep}
        />
        <AppText variant="caption" color={following ? 'textSecondary' : 'primaryDeep'}>
          {following ? 'Bağlantı' : 'Bağlantı kur'}
        </AppText>
      </Pressable>
    </Pressable>
  );
}

function SuggestionsSkeleton() {
  const { theme } = useTheme();
  return (
    <View style={styles.row}>
      {[0, 1, 2].map((key) => (
        <View
          key={key}
          style={[
            styles.tile,
            styles.skeletonTile,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <Skeleton height={46} width={46} radius={23} />
          <Skeleton height={13} width="70%" style={styles.skeletonGap} />
          <Skeleton height={11} width="45%" />
          <Skeleton height={30} width="100%" radius={999} style={styles.skeletonGap} />
        </View>
      ))}
    </View>
  );
}

/**
 * Akıştaki modern öneri kartı: 10 kişilik karıştırılmış liste, her kartta
 * ortak arkadaş avatar yığını + sayısı ve "Bağlantı kur" eylemi.
 * Liste boşsa hiçbir şey çizmez.
 */
export function SuggestedPeopleCard() {
  const { theme } = useTheme();
  const router = useRouter();
  const { people, reshuffle, isLoading, isError } = useSuggestedPeople();
  const { data: followingIds } = useFollowingIds();
  const toggleFollow = useToggleFollow();

  const following = useMemo(() => new Set(followingIds ?? []), [followingIds]);

  // RPC henüz uygulanmamışsa veya havuz boşsa kart hiç çizilmez; akış
  // öneri kartı olmadan normal akar.
  if (!isLoading && (isError || people.length === 0)) {
    return null;
  }

  const openProfile = (person: SuggestedProfile) => {
    haptics.tap();
    router.push(`/profile/${person.username}` as never);
  };

  const follow = (person: SuggestedProfile) => {
    haptics.tap();
    toggleFollow.mutate({ userId: person.id, follow: !following.has(person.id) });
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.headerTitle}>
          <Ionicons name="sparkles" size={15} color={theme.colors.primaryDeep} />
          <AppText variant="bodyStrong">Tanış</AppText>
        </View>
        {!isLoading && people.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Farklı öneriler göster"
            onPress={() => {
              haptics.selection();
              reshuffle();
            }}
            hitSlop={8}
            style={({ pressed }) => [styles.shuffleButton, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="refresh" size={15} color={theme.colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      {isLoading ? (
        <SuggestionsSkeleton />
      ) : isError ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.row}
          keyboardShouldPersistTaps="handled"
        >
          {people.map((person) => (
            <SuggestionTile
              key={person.id}
              person={person}
              following={following.has(person.id)}
              pending={
                toggleFollow.isPending && toggleFollow.variables?.userId === person.id
              }
              onFollow={follow}
              onOpen={openProfile}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 20,
    marginBottom: 12,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shuffleButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(127,127,127,0.12)',
  },
  row: { gap: 10, paddingVertical: 2, paddingRight: 8 },
  tile: {
    width: TILE_WIDTH,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 8,
  },
  skeletonTile: { gap: 8 },
  skeletonGap: { marginTop: 8 },
  tileTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tileNames: { flex: 1, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  name: { flexShrink: 1 },
  mutualRow: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 20 },
  mutualText: { flex: 1 },
  stack: { flexDirection: 'row', alignItems: 'center' },
  stackItem: {
    width: MUTUAL_AVATAR,
    height: MUTUAL_AVATAR,
    borderRadius: MUTUAL_AVATAR / 2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  stackMore: {},
  followButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
