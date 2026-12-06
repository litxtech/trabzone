import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { AppText, Avatar, Skeleton } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import type { SuggestedProfile } from '@/features/discovery/services/suggestions-service';
import { useSuggestedPeople } from '@/features/discovery/hooks/use-suggestions';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useFollowingIds, useToggleFollow } from '@/features/profile/hooks/use-follow';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { isNewMember } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';

// Check-in ve Dost Zorda pencereleriyle aynı kiremit ölçüsü.
const TILE_WIDTH = 148;

function personName(person: { first_name: string | null; last_name: string | null; username: string }) {
  return (
    `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() || person.username
  );
}

/** Başlıktaki canlı gösterge: havuz dakikada bir tazelenir. */
function LiveDot() {
  const { theme } = useTheme();
  const active = useScreenActive();
  const opacity = useSharedValue(1);

  useEffect(() => {
    opacity.value = active ? withRepeat(withTiming(0.3, { duration: 900 }), -1, true) : 1;
    return () => {
      opacity.value = 1;
    };
  }, [opacity, active]);

  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[styles.liveDot, { backgroundColor: theme.colors.success }, pulse]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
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
  const isNew = isNewMember(person.created_at);
  const blurTint = theme.scheme === 'dark' ? 'dark' : 'light';
  const reason =
    mutualCount > 0
      ? mutualCount === 1
        ? '1 ortak arkadaş'
        : `${mutualCount} ortak arkadaş`
      : isNew
        ? 'Yeni katıldı'
        : person.city ?? 'Sana uygun üye';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} profilini aç`}
      onPress={() => onOpen(person)}
      style={({ pressed }) => [
        styles.tile,
        theme.shadows.sm,
        { borderColor: 'rgba(255,255,255,0.12)', opacity: pressed ? 0.9 : 1 },
      ]}
    >
      {/* Buzlu pencere zemi: canlı kartlardaki degrade yerine cam katmanı. */}
      <BlurView intensity={48} tint={blurTint} style={StyleSheet.absoluteFill} />
      <LinearGradient
        colors={[theme.colors.primarySoft, `${theme.colors.surfaceMuted}99`]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Ionicons
        name="person"
        size={92}
        color="rgba(255,255,255,0.10)"
        style={styles.watermark}
      />

      {/* Üst rozetler: canlı pencere dili */}
      <View style={styles.topRow} pointerEvents="none">
        {isNew ? (
          <View style={styles.newBadge}>
            <AppText variant="caption" color="#FFFFFF" style={styles.badgeText}>
              YENİ
            </AppText>
          </View>
        ) : (
          <View />
        )}
        {mutualCount > 0 ? (
          <View style={styles.mutualChip}>
            <Ionicons name="people" size={10} color="rgba(255,255,255,0.9)" />
            <AppText variant="caption" color="rgba(255,255,255,0.9)" style={styles.badgeText}>
              {mutualCount}
            </AppText>
          </View>
        ) : null}
      </View>

      {/* Ortada büyük avatar: buzlu zeminden halka ile ayrışır. */}
      <View style={styles.avatarWrap} pointerEvents="none">
        <View style={styles.avatarRing}>
          <Avatar uri={avatarUri} name={name} size={60} />
        </View>
      </View>

      {/* Alt karartı + içerik */}
      <LinearGradient
        colors={['rgba(4,8,18,0)', 'rgba(4,8,18,0.55)', 'rgba(4,8,18,0.92)']}
        locations={[0.35, 0.7, 1]}
        style={styles.scrim}
        pointerEvents="none"
      />
      <View style={[styles.bottom, { right: 52 }]} pointerEvents="none">
        <View style={styles.nameRow}>
          <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1} style={styles.name}>
            {name}
          </AppText>
          {person.is_verified ? (
            <VerifiedBadge name="checkmark-circle" size={13} color="#7FB2FF" />
          ) : null}
          {person.is_supporter ? <SupporterBadge size={13} /> : null}
        </View>
        <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1}>
          @{person.username}
        </AppText>
        <AppText
          variant="caption"
          color={isNew && mutualCount === 0 ? '#7EE2A8' : 'rgba(255,255,255,0.7)'}
          numberOfLines={1}
        >
          {reason}
        </AppText>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={following ? `${name} bağlantısını kaldır` : `${name} ile bağlantı kur`}
        accessibilityState={{ selected: following, busy: pending }}
        disabled={pending}
        onPress={() => onFollow(person)}
        style={({ pressed }) => [
          styles.followFab,
          {
            backgroundColor: following ? 'rgba(255,255,255,0.18)' : theme.colors.primary,
            opacity: pending ? 0.5 : pressed ? 0.8 : 1,
          },
        ]}
      >
        <Ionicons
          name={following ? 'checkmark' : 'person-add'}
          size={16}
          color={following ? 'rgba(255,255,255,0.9)' : theme.colors.onPrimary}
        />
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
            { backgroundColor: '#000000', borderColor: theme.colors.border },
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
 * Akıştaki canlı öneri kartı: havuz dakikada bir tazelenir (nabız atan
 * yeşil nokta bunu işaret eder). Her kartta öneri nedeni tek satırda yazar
 * — ortak arkadaş, "yeni katıldı" veya şehir — kullanıcı listeyi neden
 * gördüğünü bilir. Liste boşsa hiçbir şey çizmez.
 */
export function SuggestedPeopleCard() {
  const { theme } = useTheme();
  const router = useRouter();
  // `module.tanis` kapalıysa öneri kartı hiç çizilmez.
  const tanisOn = useFeature('module.tanis');
  const { people, reshuffle, isLoading, isError } = useSuggestedPeople();
  const { data: followingIds } = useFollowingIds();
  const toggleFollow = useToggleFollow();

  const following = useMemo(() => new Set(followingIds ?? []), [followingIds]);

  // RPC henüz uygulanmamışsa veya havuz boşsa kart hiç çizilmez; akış
  // öneri kartı olmadan normal akar.
  if (!tanisOn || (!isLoading && (isError || people.length === 0))) {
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
    <View style={[styles.card, { borderColor: theme.colors.border }]}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tanış sayfasını aç"
          onPress={() => {
            haptics.tap();
            router.push('/tanis' as never);
          }}
          style={({ pressed }) => [styles.headerTitle, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="sparkles" size={15} color={theme.colors.primaryDeep} />
          <View style={styles.headerText}>
            <View style={styles.headerTitleLine}>
              <AppText variant="bodyStrong">Tanış</AppText>
              <LiveDot />
            </View>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              Ortak arkadaş ve yeni üyelere göre öneriler
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={14} color={theme.colors.textTertiary} />
        </Pressable>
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
  // Akışla aynı genişlik: gönderi kartları kenara sıfır oturur, "Tanış"
  // bandı da öyle — yan kenarlık yok, üst/alt ince ayırıcı çizgi kalır.
  card: {
    marginBottom: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // Gönderi başlığıyla aynı iç kenar payı.
    paddingHorizontal: 10,
  },
  headerTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerText: { flex: 1, gap: 1, minWidth: 0 },
  headerTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  shuffleButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(127,127,127,0.12)',
  },
  row: { gap: 10, paddingVertical: 2, paddingHorizontal: 10 },
  tile: {
    width: TILE_WIDTH,
    aspectRatio: 0.66,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    backgroundColor: 'rgba(11,16,32,0.4)',
  },
  skeletonTile: { gap: 8, padding: 12 },
  skeletonGap: { marginTop: 8 },
  watermark: { position: 'absolute', right: -14, top: '30%' },
  topRow: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  badgeText: { fontWeight: '700', letterSpacing: 0.5, fontSize: 9 },
  newBadge: {
    borderRadius: 6,
    backgroundColor: '#22A06B',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  mutualChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(4,8,18,0.45)',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  avatarWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    // Alt içerik alanıyla çakışmasın diye hafif yukarı taşınır.
    paddingBottom: 58,
  },
  avatarRing: {
    borderRadius: 40,
    borderWidth: 2.5,
    borderColor: 'rgba(255,255,255,0.85)',
    padding: 3,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '58%' },
  bottom: { position: 'absolute', left: 10, bottom: 10, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { flexShrink: 1 },
  followFab: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
