import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { AppText, Avatar, Badge, Button, IconButton } from '@/components/ui';
import { AdminPage, AdminSection, FilterChips, Pager } from '@/features/admin/components/AdminPage';
import { DataTable, type Column } from '@/features/admin/components/DataTable';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import {
  useAdminFeatureBanMutations,
  useAdminFeatureBans,
} from '@/features/admin/hooks/use-admin';
import type { AdminFeatureBan, FeatureBanStatus } from '@/features/admin/types';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTr } from '@/utils/date';

const PAGE_SIZE = 25;

const STATUS_OPTIONS = [
  { key: 'all', label: 'Tümü' },
  { key: 'active', label: 'Aktif' },
  { key: 'expired', label: 'Süresi dolmuş' },
  { key: 'lifted', label: 'Kaldırılmış' },
] as const;

type StatusKey = (typeof STATUS_OPTIONS)[number]['key'];

const statusMeta = (
  status: FeatureBanStatus,
): { label: string; tone: 'danger' | 'warning' | 'success' | 'neutral' } => {
  switch (status) {
    case 'active':
      return { label: 'Aktif', tone: 'danger' };
    case 'expired':
      return { label: 'Süresi doldu', tone: 'neutral' };
    case 'lifted':
      return { label: 'Kaldırıldı', tone: 'success' };
  }
};

const featureLabel = (feature: string) => {
  switch (feature) {
    case 'checkin':
      return 'Check-in (Ben Buradayım)';
    default:
      return feature;
  }
};

/** Otomatik kademeler: 1 = 1 saat, 2 = 1 gün, 3 = 30 gün, 4 = kalıcı. */
const levelLabel = (ban: AdminFeatureBan) => {
  if (ban.source === 'admin') {
    return 'Manuel';
  }
  switch (ban.level) {
    case 1:
      return '1 saat';
    case 2:
      return '1 gün';
    case 3:
      return '30 gün';
    case 4:
      return 'Kalıcı';
    default:
      return `Kademe ${ban.level}`;
  }
};

const sourceLabel = (source: AdminFeatureBan['source']) =>
  source === 'auto' ? 'Otomatik' : 'Yönetici';

export default function AdminBansScreen() {
  const { theme } = useTheme();
  const toast = useAdminToast();

  const [status, setStatus] = useState<StatusKey>('active');
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<AdminFeatureBan | null>(null);
  const [liftTarget, setLiftTarget] = useState<AdminFeatureBan | null>(null);
  const [liftNote, setLiftNote] = useState('');

  const filters = useMemo(
    () => ({
      status: status === 'all' ? 'all' : (status as FeatureBanStatus | 'all'),
      limit: PAGE_SIZE,
      offset,
    }),
    [status, offset],
  );

  const bans = useAdminFeatureBans(filters);
  const mutations = useAdminFeatureBanMutations();

  const applyStatus = (value: StatusKey) => {
    setStatus(value);
    setOffset(0);
  };

  const confirmLift = async () => {
    if (!liftTarget) {
      return;
    }
    try {
      await mutations.lift.mutateAsync({
        banId: liftTarget.id,
        note: liftNote.trim() || null,
      });
      toast.success('Kısıtlama kaldırıldı; kullanıcıya bildirim gönderildi.');
      setLiftTarget(null);
      setLiftNote('');
      setSelected(null);
      void bans.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Kısıtlama kaldırılamadı.');
    }
  };

  const columns: Column<AdminFeatureBan>[] = [
    {
      key: 'user',
      label: 'Kullanıcı',
      width: 2,
      render: (row) => (
        <View style={styles.userCell}>
          <Avatar
            uri={mediaPublicUrl('avatar', row.avatar_path)}
            name={row.display_name ?? row.username ?? '—'}
            size={32}
          />
          <View style={{ minWidth: 0 }}>
            <AppText variant="caption" numberOfLines={1} style={{ fontWeight: '700' }}>
              {row.display_name || row.username || '—'}
            </AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              @{row.username ?? row.user_id.slice(0, 8)}
            </AppText>
          </View>
        </View>
      ),
    },
    {
      key: 'feature',
      label: 'Özellik',
      width: 1.2,
      render: (row) => (
        <AppText variant="caption" color="textSecondary">
          {featureLabel(row.feature)}
        </AppText>
      ),
    },
    {
      key: 'source',
      label: 'Kaynak / Kademe',
      width: 1,
      render: (row) => (
        <View style={{ gap: 3 }}>
          <Badge
            label={sourceLabel(row.source)}
            tone={row.source === 'auto' ? 'warning' : 'primary'}
          />
          <AppText variant="caption" color="textTertiary">
            {levelLabel(row)}
          </AppText>
        </View>
      ),
    },
    {
      key: 'reason',
      label: 'Gerekçe',
      width: 1.8,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textSecondary" numberOfLines={2}>
          {row.reason}
        </AppText>
      ),
    },
    {
      key: 'status',
      label: 'Durum',
      width: 0.9,
      render: (row) => {
        const meta = statusMeta(row.status);
        return <Badge label={meta.label} tone={meta.tone} />;
      },
    },
    {
      key: 'created',
      label: 'Başlangıç',
      width: 0.9,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {formatDateTr(row.created_at)}
        </AppText>
      ),
    },
    {
      key: 'end',
      label: 'Bitiş / Kaldırılma',
      width: 1,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {row.is_permanent && row.status === 'active'
            ? 'Kalıcı'
            : row.lifted_at
              ? `${formatDateTr(row.lifted_at)}${row.lifted_by_username ? ` · @${row.lifted_by_username}` : ''}`
              : row.banned_until
                ? formatDateTr(row.banned_until)
                : '—'}
        </AppText>
      ),
    },
    {
      key: 'action',
      label: '',
      width: 0.5,
      render: (row) =>
        row.status === 'active' ? (
          <Button
            label="Kaldır"
            size="sm"
            variant="outline"
            fullWidth={false}
            onPress={() => {
              setLiftTarget(row);
              setLiftNote('');
            }}
          />
        ) : null,
    },
  ];

  return (
    <AdminPage
      title="Yaptırımlar ve Banlar"
      subtitle="Check-in korumasının otomatik ve manuel kısıtlamaları. Kaldırılan her ceza kullanıcıya bildirilir."
      refreshing={bans.isRefetching}
      onRefresh={() => void bans.refetch()}
      actions={
        <Badge
          label={`${bans.data?.total ?? 0} kayıt`}
          tone={(bans.data?.total ?? 0) > 0 ? 'danger' : 'neutral'}
        />
      }
    >
      <AdminSection title="Durum filtresi">
        <FilterChips
          options={STATUS_OPTIONS.map((option) => ({ key: option.key, label: option.label }))}
          value={status}
          onChange={(value) => applyStatus(value as StatusKey)}
        />
      </AdminSection>

      {bans.isError ? (
        <View style={[styles.errorCard, { backgroundColor: theme.colors.dangerSoft }]}>
          <Ionicons name="alert-circle-outline" size={19} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={{ flex: 1 }}>
            Kısıtlama listesi yüklenemedi. Yetkinizi kontrol edin.
          </AppText>
          <Button
            label="Yenile"
            size="sm"
            variant="outline"
            fullWidth={false}
            onPress={() => void bans.refetch()}
          />
        </View>
      ) : null}

      <DataTable
        columns={columns}
        rows={bans.data?.items ?? []}
        keyExtractor={(row) => row.id}
        loading={bans.isLoading}
        onRowPress={(row) => setSelected(row)}
        empty={
          <View style={[styles.empty, { borderColor: theme.colors.border }]}>
            <Ionicons name="ban-outline" size={22} color={theme.colors.textTertiary} />
            <AppText variant="body" color="textSecondary">
              Bu durumda kısıtlama kaydı yok.
            </AppText>
          </View>
        }
      />

      {bans.data ? <Pager total={bans.data.total} limit={bans.data.limit} offset={bans.data.offset} onChange={setOffset} /> : null}

      <BanDetailModal
        ban={selected}
        onClose={() => setSelected(null)}
        onLift={(ban) => {
          setSelected(null);
          setLiftTarget(ban);
          setLiftNote('');
        }}
      />

      <Modal
        visible={Boolean(liftTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setLiftTarget(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            accessibilityLabel="Kapat"
            style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]}
            onPress={() => setLiftTarget(null)}
          />
          <View
            style={[
              styles.dialog,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <View style={styles.dialogHead}>
              <AppText variant="h3">Kısıtlamayı kaldır</AppText>
              <IconButton
                accessibilityLabel="Kapat"
                name="close"
                size={18}
                onPress={() => setLiftTarget(null)}
              />
            </View>
            <AppText variant="body" color="textSecondary">
              {liftTarget
                ? `${liftTarget.display_name || liftTarget.username || 'Kullanıcı'} (@${
                    liftTarget.username ?? liftTarget.user_id.slice(0, 8)
                  }) için ${featureLabel(liftTarget.feature)} kısıtlaması kaldırılacak. Kullanıcıya "daha dikkatli ol" bildirimi gider.`
                : ''}
            </AppText>
            <TextInput
              value={liftNote}
              onChangeText={setLiftNote}
              placeholder="Not (isteğe bağlı) — denetim kaydına yazılır"
              placeholderTextColor={theme.colors.textTertiary}
              multiline
              style={[
                styles.noteInput,
                {
                  backgroundColor: theme.colors.inputBackground,
                  borderColor: theme.colors.border,
                  color: theme.colors.text,
                },
              ]}
            />
            <View style={styles.dialogActions}>
              <Button
                label="Vazgeç"
                variant="outline"
                fullWidth={false}
                onPress={() => setLiftTarget(null)}
              />
              <Button
                label={mutations.lift.isPending ? 'Kaldırılıyor…' : 'Kısıtlamayı kaldır'}
                variant="primary"
                fullWidth={false}
                disabled={mutations.lift.isPending}
                onPress={() => void confirmLift()}
              />
            </View>
          </View>
        </View>
      </Modal>
    </AdminPage>
  );
}

function BanDetailModal({
  ban,
  onClose,
  onLift,
}: {
  ban: AdminFeatureBan | null;
  onClose: () => void;
  onLift: (ban: AdminFeatureBan) => void;
}) {
  const { theme } = useTheme();
  if (!ban) {
    return null;
  }
  const meta = statusMeta(ban.status);
  const evidence = ban.evidence ?? {};

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <Pressable
          accessibilityLabel="Kapat"
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.dialog,
            styles.dialogWide,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <View style={styles.dialogHead}>
            <AppText variant="h3">Kısıtlama detayı</AppText>
            <IconButton accessibilityLabel="Kapat" name="close" size={18} onPress={onClose} />
          </View>

          <ScrollView style={{ maxHeight: 420 }}>
            <View style={styles.detailGrid}>
              <DetailRow label="Kullanıcı" value={`${ban.display_name || '—'} (@${ban.username ?? '—'})`} />
              <DetailRow label="Özellik" value={featureLabel(ban.feature)} />
              <DetailRow label="Kaynak" value={sourceLabel(ban.source)} />
              <DetailRow label="Kademe / Süre" value={levelLabel(ban)} />
              <DetailRow
                label="Durum"
                value={`${meta.label}${ban.is_permanent && ban.status === 'active' ? ' (kalıcı)' : ''}`}
              />
              <DetailRow label="Başlangıç" value={formatDateTr(ban.created_at)} />
              <DetailRow
                label="Bitiş"
                value={
                  ban.is_permanent
                    ? 'Kalıcı'
                    : ban.banned_until
                      ? formatDateTr(ban.banned_until)
                      : '—'
                }
              />
              {ban.lifted_at ? (
                <DetailRow
                  label="Kaldırılma"
                  value={`${formatDateTr(ban.lifted_at)}${ban.lifted_by_username ? ` · @${ban.lifted_by_username}` : ' · sistem'}${ban.lift_note ? ` — ${ban.lift_note}` : ''}`}
                />
              ) : null}
              {ban.created_by_username ? (
                <DetailRow label="Uygulayan" value={`@${ban.created_by_username}`} />
              ) : null}
            </View>

            <View style={[styles.reasonBox, { backgroundColor: theme.colors.surfaceMuted }]}>
              <AppText variant="caption" color="textTertiary">
                Gerekçe
              </AppText>
              <AppText variant="body" color="textPrimary">
                {ban.reason}
              </AppText>
            </View>

            {Object.keys(evidence).length > 0 ? (
              <View style={[styles.reasonBox, { backgroundColor: theme.colors.surfaceMuted }]}>
                <AppText variant="caption" color="textTertiary">
                  Kanıt / teknik detay
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  {JSON.stringify(evidence)}
                </AppText>
              </View>
            ) : null}
          </ScrollView>

          {ban.status === 'active' ? (
            <View style={styles.dialogActions}>
              <Button label="Kapat" variant="outline" fullWidth={false} onPress={onClose} />
              <Button
                label="Kısıtlamayı kaldır"
                variant="primary"
                fullWidth={false}
                onPress={() => onLift(ban)}
              />
            </View>
          ) : (
            <View style={styles.dialogActions}>
              <Button label="Kapat" variant="outline" fullWidth={false} onPress={onClose} />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <AppText variant="caption" color="textTertiary">
        {label}
      </AppText>
      <AppText variant="caption" color="textPrimary" style={{ flex: 1, textAlign: 'right' }}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  userCell: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  empty: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 36,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 14,
  },
  modalRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  dialog: {
    width: '100%',
    maxWidth: 460,
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  dialogWide: { maxWidth: 560 },
  dialogHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 72,
    textAlignVertical: 'top',
    fontSize: 14,
  },
  dialogActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    flexWrap: 'wrap',
  },
  detailGrid: { gap: 8, marginBottom: 12 },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  reasonBox: {
    borderRadius: 10,
    padding: 12,
    gap: 4,
    marginBottom: 10,
  },
});
