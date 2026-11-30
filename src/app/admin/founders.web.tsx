import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar, Button, TextField } from '@/components/ui';
import { AdminPage, AdminSection } from '@/features/admin/components/AdminPage';
import { DataTable, type Column } from '@/features/admin/components/DataTable';
import { ReasonDialog } from '@/features/admin/components/ReasonDialog';
import { StatCard } from '@/features/admin/components/StatCard';
import { useFoundersOverview, useFounderAction } from '@/features/admin/hooks/use-admin';
import type { FounderMember } from '@/features/admin/types';
import { FounderBadgeMark } from '@/features/founder/FounderBadgeMark';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTr } from '@/utils/date';

type DialogState =
  | { kind: 'badge_on' | 'badge_off' | 'revoke'; member: FounderMember }
  | { kind: 'transfer'; member: FounderMember }
  | { kind: 'assign' }
  | null;

const displayName = (m: FounderMember) =>
  `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim() || `@${m.username}`;

export default function AdminFoundersScreen() {
  const { theme } = useTheme();
  const overview = useFoundersOverview();
  const action = useFounderAction();

  const [dialog, setDialog] = useState<DialogState>(null);
  const [targetInput, setTargetInput] = useState('');
  const [assignInput, setAssignInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const data = overview.data;
  const members = useMemo(() => data?.items ?? [], [data?.items]);

  const closeDialog = () => {
    setDialog(null);
    setTargetInput('');
    setAssignInput('');
  };

  const runAction = (input: { reason: string }) => {
    if (!dialog) {
      return;
    }
    const reason = input.reason.trim();
    const onSuccess = (text: string) => {
      setNotice(text);
      closeDialog();
    };
    const onError = (error: unknown) => {
      setNotice(error instanceof Error ? error.message : 'İşlem başarısız.');
    };

    if (dialog.kind === 'badge_on' || dialog.kind === 'badge_off') {
      action.mutate(
        {
          kind: 'badge',
          userId: dialog.member.user_id,
          active: dialog.kind === 'badge_on',
          reason,
        },
        { onSuccess: () => onSuccess('Rozet durumu güncellendi.'), onError },
      );
    } else if (dialog.kind === 'revoke') {
      action.mutate(
        { kind: 'revoke', userId: dialog.member.user_id, reason },
        { onSuccess: () => onSuccess('Kurucu üyelik kaldırıldı.'), onError },
      );
    } else if (dialog.kind === 'transfer') {
      const toUserId = targetInput.trim();
      if (toUserId.length < 8) {
        setNotice('Hedef kullanıcı kimliği (UUID) gir.');
        return;
      }
      action.mutate(
        { kind: 'transfer', fromUserId: dialog.member.user_id, toUserId, reason },
        {
          onSuccess: (result) =>
            onSuccess(
              `Üyelik taşındı. Kurucu numarası: #${String(
                (result as { founder_number?: number }).founder_number ?? 0,
              ).padStart(3, '0')}`,
            ),
          onError,
        },
      );
    } else if (dialog.kind === 'assign') {
      const userId = assignInput.trim();
      if (userId.length < 8) {
        setNotice('Kullanıcı kimliği (UUID) gir.');
        return;
      }
      action.mutate(
        { kind: 'assign', userId, reason },
        {
          onSuccess: (result) => {
            const num = (result as { founder_number?: number | null }).founder_number;
            onSuccess(
              num != null
                ? `Atama yapıldı. Kurucu numarası: #${String(num).padStart(3, '0')}`
                : 'Atama yapılamadı (kontenjan dolu veya kullanıcı uygun değil).',
            );
          },
          onError,
        },
      );
    }
  };

  const columns: Column<FounderMember>[] = [
    {
      key: 'number',
      label: 'No',
      width: 0.5,
      render: (row) => (
        <FounderBadgeMark size={18} />
      ),
    },
    {
      key: 'member',
      label: 'Üye',
      width: 2,
      render: (row) => (
        <View style={styles.memberCell}>
          <Avatar
            uri={mediaPublicUrl('avatar', row.avatar_path)}
            name={displayName(row)}
            size={34}
          />
          <View style={{ gap: 1 }}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {displayName(row)}
            </AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              @{row.username}
            </AppText>
          </View>
        </View>
      ),
    },
    {
      key: 'status',
      label: 'Hesap',
      width: 0.8,
      render: (row) => (
        <AppText variant="caption" color="textSecondary">
          {row.account_status}
        </AppText>
      ),
    },
    {
      key: 'joined',
      label: 'Katılım',
      width: 0.9,
      render: (row) => (
        <AppText variant="caption" color="textSecondary">
          {row.founder_joined_at ? formatDateTr(row.founder_joined_at) : '—'}
        </AppText>
      ),
    },
    {
      key: 'badge',
      label: 'Rozet',
      width: 0.9,
      render: (row) => (
        <AppText
          variant="caption"
          color={row.founder_badge_active ? 'success' : 'textTertiary'}
        >
          {row.founder_badge_active ? 'Görünür' : 'Gizli'}
        </AppText>
      ),
    },
    {
      key: 'actions',
      label: 'İşlemler',
      width: 1.4,
      render: (row) => (
        <View style={styles.actionsCell}>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              setDialog({
                kind: row.founder_badge_active ? 'badge_off' : 'badge_on',
                member: row,
              })
            }
            style={[
              styles.actionBtn,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface,
              },
            ]}
          >
            <AppText variant="caption" color="primaryDeep">
              {row.founder_badge_active ? 'Gizle' : 'Göster'}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setDialog({ kind: 'transfer', member: row })}
            style={[
              styles.actionBtn,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface,
              },
            ]}
          >
            <AppText variant="caption" color="textSecondary">
              Taşı
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setDialog({ kind: 'revoke', member: row })}
            style={[
              styles.actionBtn,
              {
                borderColor: theme.colors.danger,
                backgroundColor: theme.colors.surface,
              },
            ]}
          >
            <AppText variant="caption" color="danger">
              Kaldır
            </AppText>
          </Pressable>
        </View>
      ),
    },
  ];

  const quota = data?.quota ?? 100;
  const assigned = data?.assigned ?? 0;
  const remaining = data?.remaining ?? quota - assigned;

  const dialogConfig = useMemo(() => {
    if (!dialog) {
      return null;
    }
    switch (dialog.kind) {
      case 'badge_on':
        return {
          title: 'Kurucu Üye rozetini göster',
          description: `${displayName(dialog.member)} (@${dialog.member.username}) için rozet tekrar görünür olacak.`,
          confirmLabel: 'Göster',
        };
      case 'badge_off':
        return {
          title: 'Kurucu Üye rozetini gizle',
          description: `${displayName(dialog.member)} (@${dialog.member.username}) için rozet tüm yüzeylerde gizlenir; üyelik ve numara korunur.`,
          confirmLabel: 'Gizle',
        };
      case 'revoke':
        return {
          title: 'Kurucu üyeliği kaldır',
          description: `${displayName(dialog.member)} (@${dialog.member.username}) kurucu üye kaydı silinir; numara serbest kalır. Bu işlem geri alınamaz.`,
          confirmLabel: 'Kaldır',
          destructive: true,
        };
      case 'transfer':
        return {
          title: 'Üyeliği başka kullanıcıya taşı',
          description: `${displayName(dialog.member)} (@${dialog.member.username}) kurucu üyeliği ve numarası hedef kullanıcıya aktarılır.`,
          confirmLabel: 'Taşı',
        };
      case 'assign':
        return {
          title: 'Manuel kurucu üye ataması',
          description: 'Boş kontenjan varsa belirtilen kullanıcıya sıradaki numara atanır.',
          confirmLabel: 'Ata',
        };
    }
  }, [dialog]);

  return (
    <AdminPage
      title="Kurucu Üyeler"
      subtitle="İlk 100 üyeye verilen kalıcı lacivert-altın rozetin yönetimi"
      onRefresh={() => overview.refetch()}
      refreshing={overview.isRefetching}
      actions={
        <Button
          variant="primary"
          size="sm"
          label="Manuel Atama"
          leftIcon={<Ionicons name="person-add-outline" size={15} color="#fff" />}
          onPress={() => setDialog({ kind: 'assign' })}
        />
      }
    >
      <View style={styles.statsRow}>
        <StatCard
          label="Kontenjan"
          value={String(quota)}
          icon="ribbon-outline"
          tone="accent"
        />
        <StatCard
          label="Atanan"
          value={String(assigned)}
          icon="people-outline"
          tone="primary"
        />
        <StatCard
          label="Aktif Rozet"
          value={String(data?.badge_active ?? 0)}
          icon="shield-checkmark-outline"
          tone="success"
        />
        <StatCard
          label="Kalan"
          value={String(remaining)}
          icon="hourglass-outline"
          tone={remaining > 0 ? 'warning' : 'danger'}
        />
      </View>

      {notice ? (
        <AppText variant="caption" color="textSecondary">
          {notice}
        </AppText>
      ) : null}

      <AdminSection
        title="Üye Listesi"
        subtitle="Numaraya göre sıralı; tüm atama ve düzeltmeler audit loglarına yazılır."
      >
        <DataTable
          columns={columns}
          rows={members}
          keyExtractor={(row) => row.user_id}
          loading={overview.isLoading}
          empty={
            <AppText variant="body" color="textTertiary" align="center">
              Henüz kurucu üye yok.
            </AppText>
          }
        />
      </AdminSection>

      {dialogConfig ? (
        <ReasonDialog
          visible={dialog !== null}
          title={dialogConfig.title}
          description={dialogConfig.description}
          confirmLabel={dialogConfig.confirmLabel}
          destructive={dialogConfig.destructive}
          loading={action.isPending}
          onCancel={closeDialog}
          onConfirm={runAction}
          extra={
            dialog?.kind === 'transfer' ? (
              <TextField
                label="Hedef kullanıcı kimliği (UUID)"
                value={targetInput}
                onChangeText={setTargetInput}
                placeholder="00000000-0000-0000-0000-000000000000"
                autoCapitalize="none"
              />
            ) : dialog?.kind === 'assign' ? (
              <TextField
                label="Kullanıcı kimliği (UUID)"
                value={assignInput}
                onChangeText={setAssignInput}
                placeholder="00000000-0000-0000-0000-000000000000"
                autoCapitalize="none"
              />
            ) : null
          }
        />
      ) : null}
    </AdminPage>
  );
}

const styles = StyleSheet.create({
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  memberCell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  actionsCell: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
  },
  actionBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
});

