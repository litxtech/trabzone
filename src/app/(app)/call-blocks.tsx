import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar, Card, Screen, ScreenHeader, Skeleton, QuickRefreshControl } from '@/components/ui';
import { useCallBlockToggle, useCallBlocks } from '@/features/calls/hooks/use-call-history';
import type { CallBlockedUser } from '@/features/calls/services/call-history-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

export default function CallBlockedUsersScreen() {
  return (
    <FeatureGate feature="module.calls" title="Arama engelleri">
      <CallBlockedUsersScreenInner />
    </FeatureGate>
  );
}

function CallBlockedUsersScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const blocks = useCallBlocks();
  const toggle = useCallBlockToggle();

  const people = blocks.data ?? [];

  const unblock = (person: CallBlockedUser) => {
    const name = displayName(person);
    Alert.alert(
      'Arama engelini kaldır',
      `${name} yeniden seni arayabilecek.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Engeli kaldır',
          onPress: () =>
            toggle.mutate(
              { userId: person.user_id, blocked: false },
              {
                onSuccess: () => haptics.success(),
                onError: (error) => Alert.alert('İşlem tamamlanamadı', error.message),
              },
            ),
        },
      ],
    );
  };

  return (
    <Screen
      edges={['top', 'left', 'right']}
      scroll
      refreshControl={
        <QuickRefreshControl
          refreshing={blocks.isRefetching && !blocks.isLoading}
          onRefresh={() => void blocks.refetch()}
          tintColor={theme.colors.primary}
          colors={[theme.colors.primary]}
        />
      }
    >
      <ScreenHeader
        title="Arama engelleri"
        subtitle={people.length > 0 ? `${people.length} kişi engelli` : 'Engel listesi boş'}
        onBack={() => router.back()}
      />

      <Card tone="muted" elevated={false} style={[styles.intro, { borderColor: theme.colors.border }]}>
        <View style={[styles.introIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="ban-outline" size={18} color={theme.colors.primaryDeep} />
        </View>
        <AppText variant="caption" color="textSecondary" style={styles.flex}>
          Yalnızca aramaları engeller. Engellenen kişi seni arayamaz; mesaj gönderme ve profil
          görünürlüğü etkilenmez.
        </AppText>
      </Card>

      {blocks.isLoading ? (
        <View style={styles.skeleton}>
          <Skeleton height={72} radius={18} />
          <Skeleton height={72} radius={18} />
        </View>
      ) : blocks.isError ? (
        <Card style={styles.stateCard}>
          <Ionicons name="cloud-offline-outline" size={26} color={theme.colors.textSecondary} />
          <AppText variant="bodyStrong">Arama engelleri yüklenemedi</AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tekrar dene"
            onPress={() => void blocks.refetch()}
            style={[styles.retry, { backgroundColor: theme.colors.primarySoft }]}
          >
            <AppText variant="label" color="primaryDeep">
              Tekrar dene
            </AppText>
          </Pressable>
        </Card>
      ) : people.length === 0 ? (
        <Card tone="muted" elevated={false} style={styles.stateCard}>
          <Ionicons name="shield-checkmark-outline" size={26} color={theme.colors.textTertiary} />
          <AppText variant="bodyStrong">Arama engeli yok</AppText>
          <AppText variant="body" color="textSecondary" align="center">
            Arama geçmişindeki bir kaydın menüsünden “Aramayı engelle”yi seçebilirsin.
          </AppText>
        </Card>
      ) : (
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <AppText variant="h3">Engellenen aramalar</AppText>
            {toggle.isPending ? (
              <ActivityIndicator size="small" color={theme.colors.textTertiary} />
            ) : null}
          </View>

          <Card padding={0} style={styles.listCard}>
            {people.map((person, index) => (
              <BlockedRow
                key={person.user_id}
                person={person}
                last={index === people.length - 1}
                busy={toggle.isPending && toggle.variables?.userId === person.user_id}
                onUnblock={() => unblock(person)}
              />
            ))}
          </Card>
        </View>
      )}

      <View style={styles.note}>
        <Ionicons name="lock-closed-outline" size={14} color={theme.colors.textTertiary} />
        <AppText variant="caption" color="textTertiary" style={styles.flex}>
          Engellenen kişi engellendiğini göremez; arama denemesi “cevapsız” olarak sonuçlanır.
        </AppText>
      </View>
    </Screen>
  );
}

function displayName(person: CallBlockedUser): string {
  const full = `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim();
  return full || `@${person.username}`;
}

function BlockedRow({
  person,
  last,
  busy,
  onUnblock,
}: {
  person: CallBlockedUser;
  last: boolean;
  busy: boolean;
  onUnblock: () => void;
}) {
  const { theme } = useTheme();
  const name = displayName(person);

  return (
    <View
      style={[
        styles.row,
        {
          borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.divider,
        },
      ]}
    >
      <Avatar uri={mediaPublicUrl('avatar', person.avatar_path)} name={name} size={44} />

      <View style={styles.personText}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {name}
        </AppText>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          @{person.username}
        </AppText>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {formatDateTr(person.blocked_at)} tarihinden beri engelli
        </AppText>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} arama engelini kaldır`}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onUnblock}
        style={({ pressed }) => [
          styles.unblockButton,
          {
            backgroundColor: theme.colors.surfaceMuted,
            borderColor: theme.colors.border,
            opacity: pressed || busy ? 0.7 : 1,
          },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={theme.colors.textSecondary} />
        ) : (
          <AppText variant="caption" color="textSecondary">
            Engeli kaldır
          </AppText>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  intro: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginTop: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  introIcon: {
    width: 32,
    height: 32,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skeleton: { gap: 12, paddingTop: 14 },
  stateCard: { alignItems: 'center', gap: 8, marginTop: 16 },
  retry: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999 },
  section: { gap: 8, marginTop: 18 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  listCard: { overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 12 },
  personText: { flex: 1, gap: 1 },
  unblockButton: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    minWidth: 96,
    alignItems: 'center',
    justifyContent: 'center',
  },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginTop: 16 },
});
