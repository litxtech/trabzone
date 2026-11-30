import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { AppText, Avatar, Button } from '@/components/ui';
import { PremiumSheet } from '@/features/overlay/PremiumSheet';
import { useProfileView } from '@/features/profile/hooks/use-profile-view';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { formatDateTr } from '@/utils/date';
import { useTheme } from '@/theme/ThemeProvider';

import { FounderBadgeMark, FOUNDER_GOLD } from './FounderBadgeMark';

export type FounderMemberHint = {
  number?: number | null;
  joinedAt?: string | null;
};

type Props = {
  visible: boolean;
  onClose: () => void;
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  member?: FounderMemberHint | null;
};

/**
 * Kurucu Üye bilgi kartı — rozetin her göründüğü yerden aynı bileşenle açılır.
 * Üye numarası ve katılım tarihi için profil görünümü çekilir; çevrimdışı veya
 * kısıtlı durumlarda prop'tan gelen ipuçları kullanılır.
 */
export function FounderInfoSheet({
  visible,
  onClose,
  username,
  displayName,
  avatarUrl,
  member,
}: Props) {
  const { theme } = useTheme();
  const handle = (username ?? '').trim().toLowerCase();
  const { data: profile, isLoading } = useProfileView(visible ? handle : '');

  const resolved = useMemo(() => {
    const name =
      displayName ??
      (profile
        ? `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() ||
          `@${profile.username}`
        : username
          ? `@${username}`
          : 'Kurucu Üye');
    const avatar =
      avatarUrl ??
      (profile ? mediaPublicUrl('avatar', profile.avatar_path) : null);
    const number = profile?.founder_number ?? member?.number ?? null;
    const joinedAt = profile?.founder_joined_at ?? member?.joinedAt ?? null;
    return { name, avatar, number, joinedAt };
  }, [displayName, avatarUrl, member, profile, username]);

  const header = (
    <View style={styles.header}>
      <View style={styles.headerSide} />
      <View style={styles.headerCenter}>
        <AppText variant="label" color="textTertiary">
          KURUCU ÜYE
        </AppText>
      </View>
      <Pressable
        onPress={onClose}
        hitSlop={10}
        style={styles.closeButton}
        accessibilityRole="button"
        accessibilityLabel="Bilgi kartını kapat"
      >
        <Ionicons name="close" size={19} color={theme.colors.textSecondary} />
      </Pressable>
    </View>
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <PremiumSheet
          onClose={onClose}
          header={header}
          collapsedRatio={0.52}
          expandedRatio={0.78}
          surfaceColor={
            theme.scheme === 'dark' ? 'rgba(16,23,41,0.98)' : 'rgba(255,255,255,0.99)'
          }
          borderColor={theme.colors.border}
          grabberColor={theme.colors.borderStrong}
          backdropColor="rgba(3,7,14,0.55)"
          headerAccessibilityLabel="Kurucu Üye kartını kapat"
        >
          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            <FounderBadgeMark size={84} />

            <AppText
              variant="h3"
              align="center"
              style={{ color: FOUNDER_GOLD, letterSpacing: 1.5 }}
            >
              TRABZONE KURUCU ÜYESİ
            </AppText>

            <AppText
              variant="body"
              color="textSecondary"
              align="center"
              style={styles.intro}
            >
              Trabzone&apos;un ilk 100 üyesi arasında yer alarak şehrimizin dijital
              topluluğunun kuruluşuna katkıda bulunmuştur.
            </AppText>

            <View
              style={[
                styles.memberCard,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Avatar uri={resolved.avatar} name={resolved.name} size={52} />
              <View style={styles.memberText}>
                <AppText variant="label" numberOfLines={1}>
                  {resolved.name}
                </AppText>
                {username ? (
                  <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                    @{username}
                  </AppText>
                ) : null}
                <View style={styles.memberMeta}>
                  {resolved.number != null ? (
                    <AppText
                      variant="caption"
                      style={{ color: FOUNDER_GOLD, fontWeight: '800' }}
                    >
                      #{String(resolved.number).padStart(3, '0')}
                    </AppText>
                  ) : null}
                  {resolved.joinedAt ? (
                    <AppText variant="caption" color="textTertiary">
                      Katılım: {formatDateTr(resolved.joinedAt)}
                    </AppText>
                  ) : null}
                </View>
              </View>
              <View
                style={[
                  styles.statusChip,
                  { backgroundColor: theme.colors.primarySoft },
                ]}
              >
                <AppText
                  variant="caption"
                  color="primary"
                  style={{ fontWeight: '800' }}
                >
                  Kalıcı Kurucu Üye
                </AppText>
              </View>
            </View>

            {isLoading ? (
              <ActivityIndicator
                color={theme.colors.primary}
                style={{ marginTop: 8 }}
              />
            ) : null}

            <View style={styles.notes}>
              <AppText variant="label" color="textSecondary">
                İlk 100 üyeden biri
              </AppText>
              <AppText variant="caption" color="textTertiary" align="center">
                Bu rozet Trabzone&apos;un ilk döneminde topluluğun kuruluşuna
                katkıda bulunan üyelerimize verilmiştir.
              </AppText>
            </View>

            <Button
              variant="outline"
              size="md"
              label="Kapat"
              onPress={onClose}
              fullWidth
              style={{ marginTop: 18 }}
            />
          </ScrollView>
        </PremiumSheet>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  headerSide: { width: 32 },
  headerCenter: { flex: 1, alignItems: 'center' },
  closeButton: { width: 32, alignItems: 'flex-end' },
  content: {
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingTop: 8,
    paddingBottom: 28,
    gap: 10,
  },
  intro: { maxWidth: 420 },
  memberCard: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 14,
    gap: 12,
    marginTop: 6,
  },
  memberText: { flex: 1, gap: 2 },
  memberMeta: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 3 },
  statusChip: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  notes: { alignItems: 'center', gap: 6, marginTop: 8 },
});
