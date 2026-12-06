import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from '@/utils/router';

import { AppText, Avatar, Badge, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';
import { useTanisCandidates } from '@/features/discovery/hooks/use-suggestions';
import type { SuggestedProfile } from '@/features/discovery/services/suggestions-service';
import { useFollowingIds, useToggleFollow } from '@/features/profile/hooks/use-follow';
import {
  useMyMatchPrefs,
  useUpdateGender,
  useUpdateSeekingGender,
} from '@/features/profile/hooks/use-profile-mutations';
import type { ProfileGender, SeekingGender } from '@/features/profile/services/profile-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { isNewMember } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

const OWN_GENDER_OPTIONS: { value: ProfileGender; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { value: 'female', label: 'Kadın', icon: 'female' },
  { value: 'male', label: 'Erkek', icon: 'male' },
  { value: 'other', label: 'Diğer', icon: 'person' },
];

const SEEKING_OPTIONS: { value: SeekingGender; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { value: 'any', label: 'Herkes', icon: 'people' },
  { value: 'female', label: 'Kadınlar', icon: 'female' },
  { value: 'male', label: 'Erkekler', icon: 'male' },
];

/** Liste tek seferde tüm havuzu çizmez: ilk 20 kişi görünür, sona
    yaklaşınca 20'şer açılır (ağır satırlar ekrana geldikçe mount edilir). */
const PAGE_SIZE = 20;

function personName(person: { first_name: string | null; last_name: string | null; username: string }) {
  return `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() || person.username;
}

/** Akış "Tanış" sayfası: aranan cinsiyete göre filtrelenmiş üye listesi.
 *  Cinsiyetini hiç belirtmemiş kullanıcıya önce kurulum kartı çıkar —
 *  kendi cinsiyeti profile_private.gender'a, aradığı cinsiyet
 *  profile_private.seeking_gender'a yazılır. */
export default function TanisScreen() {
  return (
    <FeatureGate feature="module.tanis" title="Tanış">
      <TanisScreenInner />
    </FeatureGate>
  );
}

function TanisScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const prefs = useMyMatchPrefs();
  const updateGender = useUpdateGender();
  const updateSeeking = useUpdateSeekingGender();
  const { data: followingIds } = useFollowingIds();
  const toggleFollow = useToggleFollow();
  const following = useMemo(() => new Set(followingIds ?? []), [followingIds]);

  const seeking: SeekingGender = prefs.data?.seekingGender ?? 'any';
  const needsSetup = Boolean(prefs.data) && !prefs.data?.gender;
  const list = useTanisCandidates(seeking, Boolean(prefs.data?.gender));

  // Filtre değişince görünür pencere başa döner (render-sırası durum ayarı).
  const [paging, setPaging] = useState({ seeking, count: PAGE_SIZE });
  if (paging.seeking !== seeking) {
    setPaging({ seeking, count: PAGE_SIZE });
  }
  // Yeni üyeler (son 1 hafta) her zaman listenin başına geçer; sunucunun
  // ortak-arkadaş sıralaması kendi grubunun içinde korunur.
  const candidates = useMemo(() => {
    const items = list.data ?? [];
    return [...items].sort(
      (a, b) => Number(isNewMember(b.created_at)) - Number(isNewMember(a.created_at)),
    );
  }, [list.data]);
  const visibleItems = candidates.slice(0, paging.count);
  const hasMore = paging.count < candidates.length;

  const [ownGender, setOwnGender] = useState<ProfileGender | null>(null);
  const [seekingDraft, setSeekingDraft] = useState<SeekingGender>('any');
  const saving = updateGender.isPending || updateSeeking.isPending;

  const saveSetup = async () => {
    if (!ownGender) {
      return;
    }
    haptics.tap();
    await updateGender.mutateAsync(ownGender);
    await updateSeeking.mutateAsync(seekingDraft);
  };

  const openProfile = (person: SuggestedProfile) => {
    haptics.tap();
    router.push(`/profile/${person.username}` as never);
  };

  const follow = (person: SuggestedProfile) => {
    haptics.tap();
    toggleFollow.mutate({ userId: person.id, follow: !following.has(person.id) });
  };

  const chips = (
    <View style={styles.chipRow}>
      {SEEKING_OPTIONS.map((option) => {
        const active = seeking === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityLabel={`${option.label} listele`}
            onPress={() => {
              haptics.selection();
              updateSeeking.mutate(option.value);
            }}
            style={({ pressed }) => [
              styles.chip,
              {
                backgroundColor: active ? theme.colors.primarySoft : theme.colors.inputBackground,
                borderColor: active ? theme.colors.primary : theme.colors.border,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <Ionicons
              name={option.icon}
              size={12}
              color={active ? theme.colors.primaryDeep : theme.colors.textSecondary}
            />
            <AppText variant="caption" color={active ? 'primaryDeep' : 'textSecondary'}>
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );

  const renderPerson = ({ item }: { item: SuggestedProfile }) => {
    const name = personName(item);
    const isFollowing = following.has(item.id);
    const pending = toggleFollow.isPending && toggleFollow.variables?.userId === item.id;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profilini aç`}
        onPress={() => openProfile(item)}
        style={({ pressed }) => [
          styles.row,
          {
            backgroundColor: '#000000',
            borderColor: theme.colors.border,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <Avatar uri={mediaPublicUrl('avatar', item.avatar_path)} name={name} size={46} />
        <View style={styles.rowText}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.name}>
              {name}
            </AppText>
            {item.is_verified ? (
              <VerifiedBadge name="checkmark-circle" size={13} color={theme.colors.primary} />
            ) : null}
            {item.is_supporter ? <SupporterBadge size={13} /> : null}
            {isNewMember(item.created_at) ? (
              <Badge label="Yeni" tone="success" style={styles.newBadge} />
            ) : null}
          </View>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            @{item.username}
            {item.mutual_count > 0
              ? ` · ${item.mutual_count} ortak arkadaş`
              : item.city
                ? ` · ${item.city}`
                : ''}
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isFollowing ? `${item.username} bağlantısını kaldır` : `${item.username} ile bağlantı kur`}
          disabled={pending}
          onPress={() => follow(item)}
          style={({ pressed }) => [
            styles.followButton,
            {
              backgroundColor: isFollowing ? 'transparent' : theme.colors.primarySoft,
              borderColor: isFollowing ? theme.colors.border : theme.colors.primarySoft,
              opacity: pending ? 0.5 : pressed ? 0.75 : 1,
            },
          ]}
        >
          <Ionicons
            name={isFollowing ? 'checkmark' : 'person-add-outline'}
            size={13}
            color={isFollowing ? theme.colors.textSecondary : theme.colors.primaryDeep}
          />
          <AppText variant="caption" color={isFollowing ? 'textSecondary' : 'primaryDeep'}>
            {isFollowing ? 'Bağlantı' : 'Bağlantı kur'}
          </AppText>
        </Pressable>
      </Pressable>
    );
  };

  const optionTile = (
    icon: React.ComponentProps<typeof Ionicons>['name'],
    label: string,
    active: boolean,
    onPress: () => void,
  ) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.optionTile,
        {
          backgroundColor: active ? theme.colors.primarySoft : theme.colors.inputBackground,
          borderColor: active ? theme.colors.primary : 'transparent',
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <View
        style={[
          styles.optionIcon,
          { backgroundColor: active ? theme.colors.primary : 'rgba(127,127,127,0.15)' },
        ]}
      >
        <Ionicons name={icon} size={22} color={active ? '#FFFFFF' : theme.colors.textSecondary} />
      </View>
      <AppText variant="caption" color={active ? 'primaryDeep' : 'textSecondary'}>
        {label}
      </AppText>
      {active ? (
        <View style={[styles.optionBadge, { backgroundColor: theme.colors.primary }]}>
          <Ionicons name="checkmark" size={10} color="#FFFFFF" />
        </View>
      ) : null}
    </Pressable>
  );

  const setupCard = (
    <View style={styles.setupWrap}>
      <View style={[styles.setupCard, { backgroundColor: '#000000', borderColor: theme.colors.border }]}>
        <View style={[styles.setupBadge, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="sparkles" size={26} color={theme.colors.primary} />
        </View>
        <AppText variant="h3" align="center">
          Tanış
        </AppText>
        <AppText variant="caption" color="textSecondary" align="center" style={styles.setupHint}>
          Kimleri göreceğini seçmek için cinsiyetini belirle. Bu bilgi
          profiline kaydedilir; istediğin zaman profil ayarlarından değiştirebilirsin.
        </AppText>

        <View style={styles.sectionHead}>
          <Ionicons name="person-outline" size={13} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textTertiary">
            CİNSİYETİN
          </AppText>
        </View>
        <View style={styles.optionRow}>
          {OWN_GENDER_OPTIONS.map((option) =>
            optionTile(option.icon, option.label, ownGender === option.value, () => {
              haptics.selection();
              setOwnGender(option.value);
            }),
          )}
        </View>

        <View style={styles.sectionHead}>
          <Ionicons name="heart-outline" size={13} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textTertiary">
            KİMİ GÖRMEK İSTİYORSUN?
          </AppText>
        </View>
        <View style={styles.optionRow}>
          {SEEKING_OPTIONS.map((option) =>
            optionTile(option.icon, option.label, seekingDraft === option.value, () => {
              haptics.selection();
              setSeekingDraft(option.value);
            }),
          )}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kaydet ve listeyi aç"
          disabled={!ownGender || saving}
          onPress={() => void saveSetup()}
          style={({ pressed }) => [
            styles.startButton,
            {
              backgroundColor: theme.colors.primary,
              opacity: !ownGender || saving ? 0.45 : pressed ? 0.85 : 1,
            },
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <AppText variant="bodyStrong" color="#FFFFFF">
                Kaydet ve başla
              </AppText>
              <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
            </>
          )}
        </Pressable>
      </View>
    </View>
  );

  return (
    <Screen edges={['top', 'left', 'right']} padded={false} style={styles.screen}>
      <ScreenHeader
        title="Tanış"
        subtitle="Sana uygun üyelerle bağlantı kur"
        onBack={() => router.back()}
      />
      {prefs.isLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : needsSetup ? (
        setupCard
      ) : (
        <>
          {chips}
          {list.isLoading ? (
            <View style={styles.listPad}>
              {[0, 1, 2, 3, 4].map((key) => (
                <View key={key} style={[styles.row, styles.skeletonRow, { borderColor: theme.colors.border }]}>
                  <Skeleton width={46} height={46} radius={23} />
                  <View style={styles.rowText}>
                    <Skeleton height={13} width="55%" />
                    <Skeleton height={11} width="35%" style={styles.skeletonGap} />
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <FlatList
              data={visibleItems}
              keyExtractor={(item) => item.id}
              renderItem={renderPerson}
              contentContainerStyle={styles.listPad}
              keyboardShouldPersistTaps="handled"
              onEndReachedThreshold={0.4}
              onEndReached={() => {
                if (hasMore) {
                  setPaging((p) => ({ ...p, count: p.count + PAGE_SIZE }));
                }
              }}
              ListFooterComponent={
                hasMore ? (
                  <View style={styles.footerLoad}>
                    <ActivityIndicator size="small" color={theme.colors.primary} />
                  </View>
                ) : undefined
              }
              ListEmptyComponent={
                <View style={styles.centerBox}>
                  <AppText variant="body" color="textTertiary" align="center">
                    {list.isError
                      ? 'Liste yüklenemedi.'
                      : 'Bu filtrede gösterilecek kimse kalmadı. "Herkes" seçeneği tüm üyeleri getirir.'}
                  </AppText>
                </View>
              }
            />
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  chipRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 10, paddingVertical: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  listPad: { paddingHorizontal: 10, paddingBottom: 24, gap: 8 },
  footerLoad: { paddingVertical: 14, alignItems: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
  },
  rowText: { flex: 1, gap: 2, minWidth: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { flexShrink: 1 },
  newBadge: { paddingHorizontal: 6, paddingVertical: 1 },
  followButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  setupWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  setupCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 22,
    gap: 8,
    alignItems: 'center',
  },
  setupBadge: {
    width: 56,
    height: 56,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  setupHint: { marginBottom: 6 },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    marginTop: 8,
    marginBottom: 2,
  },
  optionRow: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
  optionTile: {
    flex: 1,
    alignItems: 'center',
    gap: 7,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  optionIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startButton: {
    marginTop: 14,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
  },
  skeletonRow: { backgroundColor: '#000000' },
  skeletonGap: { marginTop: 6 },
});
