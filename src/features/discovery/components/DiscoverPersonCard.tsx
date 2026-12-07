import Ionicons from '@expo/vector-icons/Ionicons';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';
import type { DiscoverProfile } from '@/features/discovery/services/discover-service';
import { FounderBadge } from '@/features/founder/FounderBadge';
import {
  SUPPORTER_BADGE_LIVE,
  SupporterBadge,
} from '@/features/subscription/SupporterBadge';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { formatCount } from '@/features/reels/utils/format';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/** Son üç hafta içinde katılanlar "Yeni" rozeti alır. */
const NEW_MEMBER_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

function personName(person: {
  first_name: string | null;
  last_name: string | null;
  username: string;
}) {
  return `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() || person.username;
}

/**
 * Keşfet kişi kartı: avatar + kimlik + bio + sosyal kanıt satırı
 * (bağlantı sayısı, şehir, yenilik) ve sağda bağlantı/mesaj eylemleri.
 * Hem "Popüler" hem "Yeni üyeler" hem "Şehir" sıralamalarında kullanılır.
 */
export const DiscoverPersonCard = memo(function DiscoverPersonCard({
  person,
  following,
  pending,
  onOpen,
  onFollow,
  onMessage,
}: {
  person: DiscoverProfile;
  following: boolean;
  pending: boolean;
  onOpen: (person: DiscoverProfile) => void;
  onFollow: (person: DiscoverProfile) => void;
  onMessage: (person: DiscoverProfile) => void;
}) {
  const { theme } = useTheme();
  const name = personName(person);
  const avatarUri = mediaPublicUrl('avatar', person.avatar_path);
  const isNew =
    Date.now() - new Date(person.created_at).getTime() < NEW_MEMBER_WINDOW_MS;
  const isPrivate = person.profile_visibility === 'private';

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      <View style={styles.topRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name} profilini aç`}
          onPress={() => {
            haptics.tap();
            onOpen(person);
          }}
          style={({ pressed }) => [styles.identity, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Avatar uri={avatarUri} name={name} size={50} />
          <View style={styles.identityText}>
            <View style={styles.nameRow}>
              <AppText variant="bodyStrong" numberOfLines={1} style={styles.name}>
                {name}
              </AppText>
              {person.is_verified ? (
                <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
              ) : null}
              {person.is_founder ? (
                <FounderBadge size={14} username={person.username} displayName={name} />
              ) : null}
              {isPrivate ? (
                <Ionicons
                  name="lock-closed"
                  size={11}
                  color={theme.colors.textTertiary}
                  accessibilityLabel="Gizli profil"
                />
              ) : null}
            </View>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              @{person.username}
              {person.city ? ` · ${person.city}` : ''}
            </AppText>
          </View>
        </Pressable>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              following ? `${name} bağlantısını kaldır` : `${name} ile bağlantı kur`
            }
            accessibilityState={{ selected: following, busy: pending }}
            disabled={pending}
            onPress={() => {
              haptics.tap();
              onFollow(person);
            }}
            style={({ pressed }) => [
              styles.followButton,
              {
                backgroundColor: following ? 'transparent' : theme.colors.primary,
                borderColor: following ? theme.colors.border : theme.colors.primary,
                opacity: pending ? 0.5 : pressed ? 0.75 : 1,
              },
            ]}
          >
            <AppText
              variant="caption"
              color={following ? 'textSecondary' : 'onPrimary'}
              style={styles.followButtonText}
            >
              {following ? 'Bağlantı' : 'Bağlantı kur'}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name} kullanıcısına mesaj gönder`}
            onPress={() => {
              haptics.tap();
              onMessage(person);
            }}
            hitSlop={6}
            style={({ pressed }) => [
              styles.iconAction,
              {
                backgroundColor: theme.colors.surfaceMuted,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="chatbubble-outline" size={15} color={theme.colors.text} />
          </Pressable>
        </View>
      </View>

      {person.bio ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name} profilini aç`}
          onPress={() => {
            haptics.tap();
            onOpen(person);
          }}
        >
          <AppText
            variant="body"
            color="textSecondary"
            numberOfLines={2}
            style={styles.bio}
          >
            {person.bio}
          </AppText>
        </Pressable>
      ) : null}

      <View style={styles.metaRow}>
        <View style={styles.metaItem}>
          <Ionicons name="people-outline" size={12} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textSecondary">
            {formatCount(person.followers_count)} bağlantı
          </AppText>
        </View>
        {SUPPORTER_BADGE_LIVE && person.is_supporter ? (
          <View
            style={[
              styles.chip,
              { backgroundColor: theme.colors.primarySoft },
            ]}
          >
            <SupporterBadge size={10} />
            <AppText variant="caption" color="primaryDeep">
              Destekçi
            </AppText>
          </View>
        ) : null}
        {isNew ? (
          <View
            style={[
              styles.chip,
              { backgroundColor: theme.colors.surfaceMuted },
            ]}
          >
            <Ionicons name="sparkles" size={10} color={theme.colors.textSecondary} />
            <AppText variant="caption" color="textSecondary">
              Yeni üye
            </AppText>
          </View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 13,
    paddingVertical: 12,
    gap: 8,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  identity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minWidth: 0,
  },
  identityText: { flex: 1, gap: 2, minWidth: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { flexShrink: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  followButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  followButtonText: { fontWeight: '700' },
  iconAction: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bio: { marginTop: 2 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
});
