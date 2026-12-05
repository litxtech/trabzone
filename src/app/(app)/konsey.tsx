import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { AppText, Avatar, Screen, ScreenHeader } from '@/components/ui';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { KonseyAudioSheet } from '@/features/konsey/components/KonseyAudioSheet';
import { KonseyEqualizer } from '@/features/konsey/components/KonseyEqualizer';
import { KonseyInfoSheet } from '@/features/konsey/components/KonseyInfoSheet';
import { KonseyMemberMenu } from '@/features/konsey/components/KonseyMemberMenu';
import { KonseyReportSheet } from '@/features/konsey/components/KonseyReportSheet';
import { KonseyTalkButton } from '@/features/konsey/components/KonseyTalkButton';
import { useKonseyMembers, useKonseySpeakStats } from '@/features/konsey/hooks/use-konsey';
import { useKonseyName, useKonseyNameUpper } from '@/features/konsey/hooks/use-konsey-name';
import { useKonseyPrefs, useKonseySession } from '@/features/konsey/konsey-store';
import {
  joinKonseySession,
  leaveKonseySession,
  setKonseyDeafened,
} from '@/features/konsey/session/konsey-session';
import { konseyDisplayName, type KonseyMember } from '@/features/konsey/types';
import { useScreenActive } from '@/hooks/use-screen-active';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

/** Konuşan üyenin avatarı etrafında nabız atan halka. */
function SpeakingRing({ color, size }: { color: string; size: number }) {
  const active = useScreenActive();
  const pulse = useSharedValue(0);
  useEffect(() => {
    pulse.value = active
      ? withRepeat(withTiming(1, { duration: 1500, easing: Easing.ease }), -1, false)
      : 0;
    return () => {
      pulse.value = 0;
    };
  }, [pulse, active]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.75 - pulse.value * 0.7,
    transform: [{ scale: 1 + pulse.value * 0.14 }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ring,
        { width: size, height: size, borderRadius: size / 2, borderColor: color },
        style,
      ]}
    />
  );
}

/** "Şu an konuşuyor" şeridindeki büyük kart. */
function SpeakerCard({
  member,
  onPress,
}: {
  member: KonseyMember;
  onPress: (member: KonseyMember) => void;
}) {
  const { theme } = useTheme();
  const name = konseyDisplayName(member);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} profili, konuşuyor`}
      onPress={() => {
        haptics.tap();
        onPress(member);
      }}
      style={({ pressed }) => [
        styles.speakerCard,
        {
          backgroundColor: theme.colors.surfaceElevated,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <View style={styles.speakerAvatarWrap}>
        <SpeakingRing color={theme.colors.success} size={66} />
        <Avatar
          uri={mediaPublicUrl('avatar', member.avatar_path)}
          name={name}
          size={56}
          recycleKey={member.user_id}
          ring
          borderColor={theme.colors.success}
        />
      </View>
      <AppText variant="caption" numberOfLines={1} style={styles.speakerName}>
        {name}
      </AppText>
      <View style={[styles.livePill, { backgroundColor: theme.colors.successSoft }]}>
        <KonseyEqualizer color={theme.colors.success} />
        <AppText variant="caption" color="success">
          Canlı
        </AppText>
      </View>
    </Pressable>
  );
}

function MemberCard({
  member,
  selfId,
  hint,
  onPress,
  onLongPress,
}: {
  member: KonseyMember;
  selfId: string | null | undefined;
  /** İkinci satırda kullanıcı adı yerine gösterilecek istatistik ipucu. */
  hint?: string | null;
  onPress: (member: KonseyMember) => void;
  onLongPress: (member: KonseyMember) => void;
}) {
  const { theme } = useTheme();
  const name = konseyDisplayName(member);
  const away = member.active === false;
  const isSelf = member.user_id === selfId;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} profili${member.speaking ? ', konuşuyor' : ''}`}
      accessibilityHint="Profili açar; uzun basılı tutarsan işlem menüsü açılır"
      onPress={() => {
        haptics.tap();
        onPress(member);
      }}
      onLongPress={() => {
        haptics.press();
        onLongPress(member);
      }}
      delayLongPress={350}
      style={({ pressed }) => [
        styles.memberCard,
        {
          backgroundColor: theme.colors.surfaceElevated,
          borderColor: member.speaking ? theme.colors.success : theme.colors.border,
          opacity: pressed ? 0.85 : away ? 0.5 : 1,
        },
      ]}
    >
      <Avatar
        uri={mediaPublicUrl('avatar', member.avatar_path)}
        name={name}
        size={44}
        recycleKey={member.user_id}
        ring={member.speaking}
        borderColor={member.speaking ? theme.colors.success : theme.colors.border}
      />
      <View style={styles.memberText}>
        <View style={styles.nameLine}>
          <AppText variant="bodyStrong" numberOfLines={1} style={styles.memberName}>
            {name}
          </AppText>
          {member.is_verified ? (
            <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
          ) : null}
          {isSelf ? (
            <View style={[styles.selfChip, { backgroundColor: theme.colors.primarySoft }]}>
              <AppText variant="caption" color="primaryDeep">
                sen
              </AppText>
            </View>
          ) : null}
        </View>
        <AppText variant="caption" color="textSecondary">
          {away ? 'Bağlantısı koptu' : hint || `@${member.username}`}
        </AppText>
      </View>
      {member.speaking ? (
        <View style={[styles.livePill, { backgroundColor: theme.colors.successSoft }]}>
          <KonseyEqualizer color={theme.colors.success} />
          <AppText variant="caption" color="success">
            Konuşuyor
          </AppText>
        </View>
      ) : (
        <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
      )}
    </Pressable>
  );
}

function DockIconButton({
  icon,
  label,
  color,
  background,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color: string;
  background: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.dockSide}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => {
          haptics.tap();
          onPress();
        }}
        hitSlop={8}
        style={({ pressed }) => [
          styles.dockCircle,
          { backgroundColor: background, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Ionicons name={icon} size={20} color={color} />
      </Pressable>
      <AppText variant="caption" color="textTertiary" numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

type KonseyTab = 'all' | 'speaking' | 'recent' | 'top';

const TABS: { key: KonseyTab; label: string }[] = [
  { key: 'all', label: 'Tümü' },
  { key: 'speaking', label: 'Şu an konuşanlar' },
  { key: 'recent', label: 'Son konuşanlar' },
  { key: 'top', label: 'En çok konuşanlar' },
];

/**
 * KONSEY "Tümünü Gör" ekranı: üstte "şu an konuşanlar" şeridi, altta
 * sekmeli üye listesi ve merkezi konuşma yuvası. Üyeye dokunma → profil;
 * uzun basılı tutma → işlem menüsü (bildir/engelle; yetkilide sustur/at).
 */
export default function KonseyScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const members = useKonseyMembers();
  const uid = useAuthStore((state) => state.session?.user?.id);
  const deafened = useKonseyPrefs((state) => state.deafened);
  const status = useKonseySession((state) => state.status);
  const konseyName = useKonseyName();
  const konseyUpper = useKonseyNameUpper();

  const [selected, setSelected] = useState<KonseyMember | null>(null);
  const [reportMember, setReportMember] = useState<KonseyMember | null>(null);
  const [reportCommunity, setReportCommunity] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [audioOpen, setAudioOpen] = useState(false);
  const [tab, setTab] = useState<KonseyTab>('all');

  const list = useMemo(() => members.data ?? [], [members.data]);
  const speakers = useMemo(() => list.filter((member) => member.speaking), [list]);
  const stats = useKonseySpeakStats(list);
  // Üyelik sunucu kaydından türetilir: listede görünüyorsan katıl yerine
  // konuşma kontrolleri gösterilir (KonseyRail ile aynı kural).
  const selfInList = Boolean(uid) && list.some((m) => m.user_id === uid);
  const joined = status === 'joined' || selfInList;

  // Sekmeye göre süzülmüş üye listesi: 'son' ve 'en çok' konuşanlar
  // oturum-içi istatistikten türetilir (odadan ayrılanlar düşer).
  const visible = useMemo(() => {
    if (tab === 'speaking') {
      return speakers;
    }
    if (tab === 'recent' || tab === 'top') {
      return list
        .filter((member) => stats.has(member.user_id))
        .sort((a, b) => {
          const sa = stats.get(a.user_id)!;
          const sb = stats.get(b.user_id)!;
          if (tab === 'top' && sb.turns !== sa.turns) {
            return sb.turns - sa.turns;
          }
          return sb.lastTurnAt.localeCompare(sa.lastTurnAt);
        });
    }
    return list;
  }, [tab, list, speakers, stats]);

  const openProfile = useCallback(
    (member: KonseyMember) => {
      router.push(`/profile/${member.username}` as never);
    },
    [router],
  );

  const openReport = useCallback((member: KonseyMember) => {
    setSelected(null);
    setReportMember(member);
  }, []);

  const konseyOn = useFeature('module.konsey');
  if (!konseyOn) {
    return <FeatureDisabled title={konseyUpper} />;
  }

  return (
    <Screen padded={false}>
      <View style={styles.headerPad}>
        <ScreenHeader
          title={konseyUpper}
          subtitle={list.length ? `${list.length} çevrimiçi` : 'Canlı topluluk'}
          onBack={() => router.back()}
          right={
            <View style={styles.headerActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ses ayarları"
                onPress={() => {
                  haptics.tap();
                  setAudioOpen(true);
                }}
                hitSlop={8}
                style={styles.headerButton}
              >
                <Ionicons
                  name="options-outline"
                  size={21}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${konseyName} hakkında bilgi`}
                onPress={() => {
                  haptics.tap();
                  setInfoOpen(true);
                }}
                hitSlop={8}
                style={styles.headerButton}
              >
                <Ionicons
                  name="information-circle-outline"
                  size={21}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sesi bildir"
                onPress={() => {
                  haptics.tap();
                  setReportCommunity(true);
                }}
                hitSlop={8}
                style={styles.headerButton}
              >
                <Ionicons name="flag-outline" size={19} color={theme.colors.textSecondary} />
              </Pressable>
            </View>
          }
        />
      </View>

      <FlatList
        data={visible}
        keyExtractor={(member) => member.user_id}
        renderItem={({ item }) => {
          const stat = stats.get(item.user_id);
          return (
            <MemberCard
              member={item}
              selfId={uid}
              hint={
                tab === 'top' && stat
                  ? `${stat.turns} kez söz aldı`
                  : tab === 'recent' && stat
                    ? 'Bu oturumda konuştu'
                    : null
              }
              onPress={openProfile}
              onLongPress={setSelected}
            />
          );
        }}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <View style={styles.sectionRow}>
              <AppText variant="label" color="textSecondary">
                Şu an konuşuyor
              </AppText>
              {speakers.length > 0 ? (
                <View style={[styles.countChip, { backgroundColor: theme.colors.successSoft }]}>
                  <AppText variant="caption" color="success">
                    {speakers.length}
                  </AppText>
                </View>
              ) : null}
            </View>
            {speakers.length > 0 ? (
              <FlatList
                horizontal
                data={speakers}
                keyExtractor={(member) => member.user_id}
                renderItem={({ item }) => <SpeakerCard member={item} onPress={openProfile} />}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.speakerRow}
              />
            ) : (
              <View
                style={[
                  styles.quietCard,
                  {
                    backgroundColor: theme.colors.surfaceElevated,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <Ionicons name="mic-off-outline" size={16} color={theme.colors.textTertiary} />
                <AppText variant="caption" color="textTertiary" style={styles.quietText}>
                  {joined
                    ? 'Kimse konuşmuyor — söz almak için mikrofona basılı tut'
                    : 'Kimse konuşmuyor — katılıp ilk sözü sen al'}
                </AppText>
              </View>
            )}
            {list.length > 0 ? (
              <View style={styles.membersBlock}>
                <AppText variant="label" color="textSecondary" style={styles.membersTitle}>
                  Üyeler · {list.length}
                </AppText>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.tabRow}
                >
                  {TABS.map((item) => {
                    const on = tab === item.key;
                    return (
                      <Pressable
                        key={item.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on }}
                        accessibilityLabel={`${item.label} sekmesi`}
                        onPress={() => {
                          haptics.tap();
                          setTab(item.key);
                        }}
                        style={({ pressed }) => [
                          styles.tabChip,
                          {
                            backgroundColor: on
                              ? theme.colors.primarySoft
                              : theme.colors.inputBackground,
                            borderColor: on ? theme.colors.primary : theme.colors.border,
                            opacity: pressed ? 0.8 : 1,
                          },
                        ]}
                      >
                        <AppText variant="caption" color={on ? 'primary' : 'textSecondary'}>
                          {item.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          list.length > 0 ? (
            <View style={styles.tabEmpty}>
              <Ionicons name="mic-off-outline" size={15} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textTertiary" align="center">
                {tab === 'speaking'
                  ? 'Şu an kimse konuşmuyor'
                  : 'Bu oturumda henüz kimse konuşmadı'}
              </AppText>
            </View>
          ) : (
          <View style={styles.empty}>
            <LinearGradient
              colors={[...theme.gradients.primary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.emptyIcon}
            >
              <Ionicons name="people" size={26} color={theme.colors.onPrimary} />
            </LinearGradient>
            <AppText variant="h3" align="center">
              {konseyName} sessiz
            </AppText>
            <AppText variant="body" color="textSecondary" align="center">
              Topluluk alanı herkese açık. Katıl, basılı tutarak söz al ve
              konuşmaya başla.
            </AppText>
          </View>
          )
        }
      />

      <View
        style={[
          styles.dock,
          { borderTopColor: theme.colors.divider, backgroundColor: theme.colors.surface },
        ]}
      >
        {joined ? (
          <View style={styles.dockRow}>
            <DockIconButton
              icon={deafened ? 'volume-off' : 'volume-high-outline'}
              label={deafened ? 'Sesi aç' : 'Sesi kapat'}
              color={deafened ? theme.colors.danger : theme.colors.textSecondary}
              background={theme.colors.inputBackground}
              onPress={() => setKonseyDeafened(!deafened)}
            />
            <View style={styles.dockCenter}>
              <KonseyTalkButton width="100%" />
            </View>
            <DockIconButton
              icon="exit-outline"
              label="Ayrıl"
              color={theme.colors.danger}
              background={theme.colors.dangerSoft}
              onPress={() => void leaveKonseySession()}
            />
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${konseyName}'e katıl`}
            disabled={status === 'joining' || status === 'leaving'}
            onPress={() => {
              haptics.press();
              void joinKonseySession();
            }}
            style={({ pressed }) => [{ opacity: pressed || status === 'joining' ? 0.85 : 1 }]}
          >
            <LinearGradient
              colors={[...theme.gradients.primary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.joinButton}
            >
              <Ionicons name="people" size={19} color={theme.colors.onPrimary} />
              <AppText variant="label" color="onPrimary">
                {status === 'joining' ? 'Katılınıyor…' : `${konseyName}'e katıl`}
              </AppText>
            </LinearGradient>
          </Pressable>
        )}
      </View>

      <KonseyMemberMenu
        visible={Boolean(selected)}
        member={selected}
        selfId={uid}
        onReport={openReport}
        onClose={() => setSelected(null)}
      />
      <KonseyReportSheet
        visible={Boolean(reportMember)}
        subjectId={reportMember?.user_id ?? null}
        subjectName={reportMember ? konseyDisplayName(reportMember) : null}
        onClose={() => setReportMember(null)}
      />
      <KonseyReportSheet visible={reportCommunity} onClose={() => setReportCommunity(false)} />
      <KonseyInfoSheet visible={infoOpen} onClose={() => setInfoOpen(false)} />
      <KonseyAudioSheet visible={audioOpen} onClose={() => setAudioOpen(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerPad: { paddingHorizontal: 20 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  headerButton: { padding: 6 },
  list: { paddingHorizontal: 20, paddingBottom: 24, gap: 8 },
  headerBlock: { gap: 10, paddingTop: 2, paddingBottom: 4 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  countChip: {
    minWidth: 22,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 11,
    alignItems: 'center',
  },
  speakerRow: { gap: 10, paddingVertical: 2, paddingRight: 8 },
  speakerCard: {
    width: 96,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  speakerAvatarWrap: {
    width: 66,
    height: 66,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speakerName: { maxWidth: 80 },
  ring: {
    position: 'absolute',
    borderWidth: 2,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 11,
  },
  quietCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  quietText: { flex: 1 },
  membersTitle: { paddingTop: 6 },
  membersBlock: { gap: 8 },
  tabRow: { gap: 8, paddingVertical: 2, paddingRight: 8 },
  tabChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 18,
  },
  memberCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  memberText: { flex: 1, gap: 2, minWidth: 0 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  memberName: { flexShrink: 1 },
  selfChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  empty: { alignItems: 'center', gap: 12, paddingTop: 60, paddingHorizontal: 30 },
  emptyIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dock: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  dockRow: { flexDirection: 'row', alignItems: 'center' },
  dockSide: { width: 64, alignItems: 'center', gap: 3 },
  dockCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockCenter: { flex: 1, alignItems: 'center' },
  joinButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 18,
  },
});
