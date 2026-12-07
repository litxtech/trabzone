import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  Easing,
} from 'react-native-reanimated';

import { AppText, ActionSheet, Avatar } from '@/components/ui';
import { useKonseyMembers } from '@/features/konsey/hooks/use-konsey';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useKonseyName, useKonseyNameUpper } from '@/features/konsey/hooks/use-konsey-name';
import { useKonseyPrefs, useKonseySession } from '@/features/konsey/konsey-store';
import {
  joinKonseySession,
  leaveKonseySession,
  setKonseyDeafened,
  setKonseyHidden,
} from '@/features/konsey/session/konsey-session';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { KonseyEqualizer } from './KonseyEqualizer';
import { KonseyInfoSheet } from './KonseyInfoSheet';
import { KonseyMemberMenu } from './KonseyMemberMenu';
import { KonseyReportSheet } from './KonseyReportSheet';
import { FeedTalkMic } from './FeedTalkMic';
import { konseyDisplayName, type KonseyMember } from '../types';

const MAX_RAIL_AVATARS = 30;

/** Başlıktaki canlı gösterge: yumuşak nabız atan küçük nokta. */
function LiveDot({ color, active }: { color: string; active: boolean }) {
  const screenActive = useScreenActive();
  const pulse = useSharedValue(0);
  useEffect(() => {
    pulse.value = active && screenActive
      ? withRepeat(withTiming(1, { duration: 1600, easing: Easing.ease }), -1, false)
      : 0;
    return () => {
      pulse.value = 0;
    };
  }, [pulse, active, screenActive]);
  const halo = useAnimatedStyle(() => ({
    opacity: pulse.value <= 0 ? 0 : 0.5 - pulse.value * 0.45,
    transform: [{ scale: 1 + pulse.value * 1.6 }],
  }));
  return (
    <View style={styles.dotWrap}>
      <Animated.View
        pointerEvents="none"
        style={[styles.dotHalo, { backgroundColor: color }, halo]}
      />
      <View style={[styles.dot, { backgroundColor: color }]} />
    </View>
  );
}

/** Konuşan üyenin etrafında nabız atan halka — avatar çerçevesi İÇİNDE
    kalır, kart sınırından taşmaz. */
function SpeakingRing({ color }: { color: string }) {
  const active = useScreenActive();
  const pulse = useSharedValue(0);
  useEffect(() => {
    pulse.value = active
      ? withRepeat(withTiming(1, { duration: 1400, easing: Easing.ease }), -1, false)
      : 0;
    return () => {
      pulse.value = 0;
    };
  }, [pulse, active]);
  const style = useAnimatedStyle(() => ({
    opacity: 1 - pulse.value * 0.8,
    transform: [{ scale: 1 + pulse.value * 0.1 }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.ring, { borderColor: color }, style]}
    />
  );
}

function MemberCell({
  member,
  onPress,
  onLongPress,
}: {
  member: KonseyMember;
  onPress: (member: KonseyMember) => void;
  onLongPress: (member: KonseyMember) => void;
}) {
  const { theme } = useTheme();
  const name = konseyDisplayName(member);
  // Kalıcı üyelik: kalp atışı kesik üye listede kalır ama sönük görünür.
  const away = member.active === false;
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
        styles.cell,
        { opacity: pressed ? 0.75 : away ? 0.45 : 1 },
      ]}
    >
      <View style={styles.avatarFrame}>
        {member.speaking ? <SpeakingRing color={theme.colors.success} /> : null}
        <Avatar
          uri={mediaPublicUrl('avatar', member.avatar_path)}
          name={name}
          size={50}
          recycleKey={member.user_id}
          borderColor={member.speaking ? theme.colors.success : theme.colors.border}
          ring={member.speaking}
        />
        {member.speaking ? (
          // Hafif waveform: konuşanın sesi çubuklarla canlı görünür.
          <View style={[styles.speakingTag, { backgroundColor: theme.colors.success }]}>
            <KonseyEqualizer color={theme.colors.onPrimary} height={8} barWidth={2} />
          </View>
        ) : null}
      </View>
      <AppText variant="caption" color="textSecondary" numberOfLines={1} style={styles.cellName}>
        {name}
      </AppText>
    </Pressable>
  );
}

/**
 * KONSEY — akış içine gömülü tek canlı topluluk alanı.
 *
 *  - Katılmayanlar da kimlerin konuştuğunu görür (avatar + animasyon);
 *    ses yalnızca "Katıl"a basınca bağlanır.
 *  - Üyelik görünümü sunucu listesinden türetilir: listede görünüyorsan
 *    ray katıl yerine konuşma kontrollerini gösterir.
 *  - Avatara dokunma → profil; uzun basılı tutma → işlem menüsü
 *    (bildir/engelle; yetkilide sustur/at/engelle).
 *  - Menüde: sesi kapat (dinlemeyi kes, animasyon kalır), Konsey'i gizle
 *    (rail tek satırlık "Göster" çubuğuna küçülür), ses bildir, ayrıl.
 */
export function KonseyRail() {
  const { theme } = useTheme();
  const router = useRouter();
  const members = useKonseyMembers();
  const uid = useAuthStore((state) => state.session?.user?.id);
  const hidden = useKonseyPrefs((state) => state.hidden);
  const deafened = useKonseyPrefs((state) => state.deafened);
  const status = useKonseySession((state) => state.status);
  const konseyName = useKonseyName();
  const konseyUpper = useKonseyNameUpper();

  const [selected, setSelected] = useState<KonseyMember | null>(null);
  const [reportMember, setReportMember] = useState<KonseyMember | null>(null);
  const [reportCommunity, setReportCommunity] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);

  const list = (members.data ?? []).slice(0, MAX_RAIL_AVATARS);
  // Üyelik sunucu kaydından türetilir: oturum düşse/kalp atışı gecikse
  // bile kullanıcı listede göründüğü sürece "Katıl" yerine konuşma
  // kontrolleri gösterilir; basılı tutunca gerekirse yeniden bağlanır.
  const selfInList = Boolean(uid) && (members.data ?? []).some((m) => m.user_id === uid);
  const joined = status === 'joined' || selfInList;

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

  // Gizli durum: ray tamamen kaybolmaz — tek satırlık geri açma çubuğu
  // kalır; hamburger menüdeki satır da aynı işi yapar.
  if (hidden) {
    return (
      <View style={styles.hiddenBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${konseyName}'i göster`}
          onPress={() => {
            haptics.tap();
            setKonseyHidden(false);
          }}
          style={({ pressed }) => [
            styles.hiddenChip,
            {
              backgroundColor: pressed ? theme.colors.surfaceMuted : theme.colors.inputBackground,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Ionicons name="people-outline" size={14} color={theme.colors.textSecondary} />
          <AppText variant="caption" color="textSecondary">
            {konseyUpper} gizli
          </AppText>
          <AppText variant="caption" color="primary">
            Göster
          </AppText>
        </Pressable>
      </View>
    );
  }

  const optionItems = [
    {
      key: 'deafen',
      label: deafened ? 'Sesi aç' : 'Sesi kapat',
      icon: (deafened ? 'volume-high-outline' : 'volume-off-outline') as never,
      description: 'Animasyonlar görünmeye devam eder',
    },
    {
      key: 'hide',
      label: `${konseyName}'i gizle`,
      icon: 'eye-off-outline' as never,
      description: 'Tek satır çubuğa küçülür; menüden de açabilirsin',
    },
    { key: 'report', label: 'Sesi bildir', icon: 'flag-outline' as never },
    ...(joined
      ? [
          {
            key: 'leave',
            label: 'Topluluktan ayrıl',
            icon: 'exit-outline' as never,
            destructive: true,
          },
        ]
      : []),
  ];

  const onOption = (key: string) => {
    setOptionsOpen(false);
    if (key === 'deafen') {
      setKonseyDeafened(!deafened);
    } else if (key === 'hide') {
      setKonseyHidden(true);
    } else if (key === 'report') {
      setReportCommunity(true);
    } else if (key === 'leave') {
      void leaveKonseySession();
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <LiveDot
            color={joined ? theme.colors.success : theme.colors.primary}
            active={members.data ? members.data.length > 0 : joined}
          />
          <AppText variant="label">{konseyUpper}</AppText>
          <AppText variant="caption" color="textTertiary">
            {members.data?.length ? `${members.data.length} üye` : 'canlı topluluk'}
          </AppText>
        </View>
        <View style={styles.titleActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${konseyName} hakkında bilgi`}
            onPress={() => {
              haptics.tap();
              setInfoOpen(true);
            }}
            hitSlop={8}
            style={styles.iconButton}
          >
            <Ionicons name="information-circle-outline" size={18} color={theme.colors.textSecondary} />
          </Pressable>
          {joined ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={deafened ? 'Sesi aç' : 'Sesi kapat'}
              onPress={() => {
                haptics.tap();
                setKonseyDeafened(!deafened);
              }}
              hitSlop={8}
              style={styles.iconButton}
            >
              <Ionicons
                name={deafened ? 'volume-off' : 'volume-high-outline'}
                size={18}
                color={deafened ? theme.colors.danger : theme.colors.textSecondary}
              />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${konseyName} seçenekleri`}
            onPress={() => {
              haptics.tap();
              setOptionsOpen(true);
            }}
            hitSlop={8}
            style={styles.iconButton}
          >
            <Ionicons name="ellipsis-horizontal" size={17} color={theme.colors.textSecondary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${konseyName} üyelerinin tümü`}
            onPress={() => {
              haptics.tap();
              router.push('/konsey' as never);
            }}
            hitSlop={8}
          >
            <AppText variant="label" color="primary">
              Tümü
            </AppText>
          </Pressable>
        </View>
      </View>

      <View style={styles.memberStrip}>
        <View style={styles.memberViewport}>
          {list.length > 0 ? (
            <FlatList
              horizontal
              data={list}
              keyExtractor={(member) => member.user_id}
              renderItem={({ item }) => (
                <MemberCell member={item} onPress={openProfile} onLongPress={setSelected} />
              )}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.row, joined && styles.rowWithMic]}
              removeClippedSubviews
              initialNumToRender={10}
              maxToRenderPerBatch={10}
              windowSize={5}
            />
          ) : (
            <View style={styles.emptyRow}>
              <AppText variant="caption" color="textTertiary">
                Şu an sessiz — ilk katılan sen ol.
              </AppText>
            </View>
          )}
          {joined && list.length > 0 ? (
            <LinearGradient
              pointerEvents="none"
              accessible={false}
              colors={[`${theme.colors.background}00`, theme.colors.background]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={styles.avatarEdgeFade}
            />
          ) : null}
        </View>
        {joined ? (
          <View style={styles.talkDock}>
            <FeedTalkMic />
          </View>
        ) : null}
      </View>

      {!joined && (
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Konseye katıl"
            disabled={status === 'joining' || status === 'leaving'}
            onPress={() => {
              haptics.press();
              void joinKonseySession();
            }}
            style={({ pressed }) => [
              styles.joinButton,
              {
                backgroundColor: theme.colors.primary,
                borderColor: theme.colors.primary,
                opacity: pressed || status === 'joining' ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons name="people" size={18} color={theme.colors.onPrimary} />
            <AppText variant="label" color="onPrimary">
              {status === 'joining' ? 'Katılınıyor…' : 'Konseye katıl'}
            </AppText>
          </Pressable>
        </View>
      )}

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
      <ActionSheet
        visible={optionsOpen}
        title="Konsey"
        message="Canlı topluluk tercihleri"
        items={optionItems}
        onSelect={onOption}
        onClose={() => setOptionsOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 4, paddingBottom: 12, gap: 10 },
  hiddenBar: { paddingHorizontal: 20, paddingBottom: 10 },
  hiddenChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 9,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titleActions: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  iconButton: { padding: 2 },
  dotWrap: { width: 10, height: 10, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotHalo: { position: 'absolute', width: 8, height: 8, borderRadius: 4 },
  row: { paddingHorizontal: 20, gap: 14, alignItems: 'center' },
  cell: { alignItems: 'center', width: 62, gap: 4, paddingTop: 2 },
  cellName: { maxWidth: 62 },
  avatarFrame: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    top: 1,
    left: 1,
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 2,
  },
  speakingTag: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyRow: { paddingHorizontal: 20, paddingVertical: 4 },
  memberStrip: { flexDirection: 'row', alignItems: 'center' },
  memberViewport: { flex: 1, minWidth: 0 },
  talkDock: { paddingLeft: 12, marginRight: 20, justifyContent: 'center' },
  avatarEdgeFade: { position: 'absolute', top: 0, bottom: 0, right: 0, width: 32 },
  rowWithMic: { paddingRight: 32 },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 20,
  },
  joinButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
