import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useMemo } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Screen, ScreenHeader } from '@/components/ui';
import { useCommunityName } from '@/features/community/hooks/use-community-name';
import {
  confirmCancelShare,
  confirmDiscardShare,
  editShare,
  formatBytes,
  formatClock,
  formatEta,
  retryShareWithTap,
  viewShareResult,
} from '@/features/share-center/share-actions';
import { discardShare } from '@/features/share-center/share-runner';
import { useShareCenter } from '@/features/share-center/share-store';
import {
  isActiveStatus,
  shareJobLabel,
  SHARE_STATUS_LABEL,
  type ShareJob,
} from '@/features/share-center/share-types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

function kindIcon(job: ShareJob): IconName {
  if (job.payload.kind === 'reel') {
    return 'film-outline';
  }
  if (job.payload.kind === 'video') {
    return 'videocam-outline';
  }
  if (job.payload.surface === 'community') {
    return 'chatbubbles-outline';
  }
  return 'newspaper-outline';
}

function Thumb({ job }: { job: ShareJob }) {
  const { theme } = useTheme();
  return (
    <View style={[styles.thumb, { backgroundColor: theme.colors.surfaceMuted }]}>
      {job.thumbnailUri ? (
        <Image source={{ uri: job.thumbnailUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <Ionicons name={kindIcon(job)} size={20} color={theme.colors.textTertiary} />
      )}
    </View>
  );
}

function ActionPill({
  label,
  icon,
  tone,
  onPress,
}: {
  label: string;
  icon: IconName;
  tone: 'primary' | 'muted' | 'danger';
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const color =
    tone === 'danger'
      ? theme.colors.danger
      : tone === 'primary'
        ? theme.colors.primary
        : theme.colors.textSecondary;
  const bg =
    tone === 'danger'
      ? theme.colors.dangerSoft
      : tone === 'primary'
        ? theme.colors.primarySoft
        : theme.colors.surfaceMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        { backgroundColor: bg, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <Ionicons name={icon} size={13} color={color} />
      <AppText variant="caption" color={color}>
        {label}
      </AppText>
    </Pressable>
  );
}

function ProgressBar({ ratio }: { ratio: number }) {
  const { theme } = useTheme();
  return (
    <View style={[styles.track, { backgroundColor: theme.colors.surfaceMuted }]}>
      <View
        style={[
          styles.fill,
          { backgroundColor: theme.colors.primary, width: `${Math.round(ratio * 100)}%` },
        ]}
      />
    </View>
  );
}

function JobCard({ job, onEdit, onView }: {
  job: ShareJob;
  onEdit: () => void;
  onView: () => void;
}) {
  const { theme } = useTheme();
  const communityName = useCommunityName();
  const active = isActiveStatus(job.status);
  const progress = job.progress;
  const bytesLabel =
    progress.totalBytes && progress.uploadedBytes !== null
      ? `${formatBytes(progress.uploadedBytes)} / ${formatBytes(progress.totalBytes)}`
      : null;
  const eta = formatEta(progress.etaMs);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      <View style={styles.cardTop}>
        <Thumb job={job} />
        <View style={styles.cardBody}>
          <AppText variant="caption" color={theme.colors.primary}>
            {shareJobLabel(job, communityName).toLocaleUpperCase('tr')}
          </AppText>
          <AppText variant="label" numberOfLines={1}>
            {job.title || SHARE_STATUS_LABEL[job.status]}
          </AppText>
          <AppText variant="caption" color="textTertiary">
            {SHARE_STATUS_LABEL[job.status]}
            {job.progress.label && job.status !== 'publishing' ? ` • ${job.progress.label}` : ''}
          </AppText>
          <AppText variant="caption" color="textTertiary">
            Başlatıldı {formatClock(job.startedAt ?? job.createdAt)}
            {job.attempts > 1 ? ` • ${job.attempts}. deneme` : ''}
          </AppText>
        </View>
      </View>

      {active && job.status !== 'queued' ? (
        <View style={styles.progressBox}>
          <ProgressBar ratio={progress.ratio} />
          <View style={styles.progressRow}>
            <AppText variant="caption" color="textSecondary">
              %{Math.round(progress.ratio * 100)} tamamlandı
              {bytesLabel ? ` • ${bytesLabel}` : ''}
            </AppText>
            {eta ? (
              <AppText variant="caption" color="textTertiary">
                {eta}
              </AppText>
            ) : null}
          </View>
        </View>
      ) : null}

      {job.status === 'failed' && job.error ? (
        <View
          style={[
            styles.errorBox,
            { backgroundColor: theme.colors.dangerSoft },
          ]}
        >
          <Ionicons name="alert-circle-outline" size={14} color={theme.colors.danger} />
          <AppText variant="caption" color={theme.colors.danger} style={styles.errorText}>
            {job.error}
          </AppText>
        </View>
      ) : null}

      {job.status === 'published' ? (
        <AppText variant="caption" color="textSecondary">
          {job.finishedAt ? `${formatClock(job.finishedAt)} tarihinde yayınlandı` : 'Yayınlandı'}
        </AppText>
      ) : null}
      {job.status === 'cancelled' ? (
        <AppText variant="caption" color="textTertiary">
          İptal edildi — içeriğin taslak olarak korunuyor.
        </AppText>
      ) : null}
      {job.status === 'editing' ? (
        <AppText variant="caption" color="textTertiary">
          Düzenleme için durduruldu — içerik paylaşım ekranına aktarıldı.
        </AppText>
      ) : null}

      <View style={styles.actions}>
        {active ? (
          <>
            <ActionPill
              label="İptal Et"
              icon="close-circle-outline"
              tone="danger"
              onPress={() => confirmCancelShare(job)}
            />
            <ActionPill label="Düzenle" icon="create-outline" tone="muted" onPress={onEdit} />
          </>
        ) : null}
        {job.status === 'failed' ? (
          <>
            <ActionPill
              label="Tekrar Dene"
              icon="refresh-outline"
              tone="primary"
              onPress={() => retryShareWithTap(job)}
            />
            <ActionPill label="Düzenle" icon="create-outline" tone="muted" onPress={onEdit} />
            <ActionPill
              label="Sil"
              icon="trash-outline"
              tone="muted"
              onPress={() => confirmDiscardShare(job, communityName)}
            />
          </>
        ) : null}
        {job.status === 'published' ? (
          <>
            <ActionPill
              label="Gönderiyi görüntüle"
              icon="open-outline"
              tone="primary"
              onPress={onView}
            />
            <ActionPill
              label="Kaldır"
              icon="checkmark-done-outline"
              tone="muted"
              onPress={() => discardShare(job.id)}
            />
          </>
        ) : null}
        {job.status === 'cancelled' || job.status === 'editing' ? (
          <>
            <ActionPill label="Düzenle" icon="create-outline" tone="primary" onPress={onEdit} />
            <ActionPill
              label="Sil"
              icon="trash-outline"
              tone="danger"
              onPress={() => confirmDiscardShare(job, communityName)}
            />
          </>
        ) : null}
      </View>
    </View>
  );
}

function SectionTitle({ title, count }: { title: string; count: number }) {
  const { theme } = useTheme();
  return (
    <View style={styles.sectionTitle}>
      <AppText variant="label" color="textSecondary">
        {title}
      </AppText>
      <View style={[styles.countChip, { backgroundColor: theme.colors.surfaceMuted }]}>
        <AppText variant="caption" color="textSecondary">
          {count}
        </AppText>
      </View>
    </View>
  );
}

/**
 * PAYLAŞIMLARIM — merkezi paylaşım takip ekranı.
 *
 * Devam eden, başarısız, durdurulmuş (taslak) ve tamamlanan paylaşımları
 * gruplar hâlinde listeler; İptal Et / Düzenle / Tekrar Dene / Görüntüle
 * eylemleri `share-actions` üzerinden merkezi motora bağlanır.
 */
export default function SharesScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const jobs = useShareCenter((state) => state.jobs);
  const clearFinished = useShareCenter((state) => state.clearFinished);

  const groups = useMemo(() => {
    const ordered = [...jobs].sort((a, b) => b.createdAt - a.createdAt);
    return {
      active: ordered.filter((job) => isActiveStatus(job.status)),
      failed: ordered.filter((job) => job.status === 'failed'),
      drafts: ordered.filter((job) => job.status === 'cancelled' || job.status === 'editing'),
      done: ordered.filter((job) => job.status === 'published'),
    };
  }, [jobs]);

  const onEdit = (job: ShareJob) => void editShare(job, router);
  const onView = (job: ShareJob) => viewShareResult(job, router);

  const finishedCount = groups.drafts.length + groups.done.length;

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} padded={false}>
      <ScreenHeader
        title="Paylaşımlarım"
        subtitle="Yüklemeler ve paylaşım durumu"
        onBack={() => router.back()}
        right={
          finishedCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tamamlananları temizle"
              hitSlop={8}
              onPress={() => {
                haptics.tap();
                Alert.alert(
                  'Listeyi temizle',
                  'Tamamlanan ve iptal edilen paylaşım kayıtları silinsin mi? Taslak içerikler de kaldırılır.',
                  [
                    { text: 'Vazgeç', style: 'cancel' },
                    { text: 'Temizle', style: 'destructive', onPress: clearFinished },
                  ],
                );
              }}
              style={({ pressed }) => [styles.clearBtn, { opacity: pressed ? 0.6 : 1 }]}
            >
              <AppText variant="caption" color="textSecondary">
                Temizle
              </AppText>
            </Pressable>
          ) : undefined
        }
      />

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {jobs.length === 0 ? (
          <View style={styles.empty}>
            <View
              style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}
            >
              <Ionicons name="cloud-upload-outline" size={28} color={theme.colors.primary} />
            </View>
            <AppText variant="h3" align="center">
              Henüz paylaşım yok
            </AppText>
            <AppText variant="body" color="textSecondary" align="center">
              Bir gönderi veya Reels paylaştığında yükleme burada görünür. Paylaş butonuna
              bastıktan sonra uygulamada gezmeye devam edebilirsin.
            </AppText>
          </View>
        ) : (
          <>
            {groups.active.length > 0 ? (
              <View style={styles.section}>
                <SectionTitle title="Devam eden işlemler" count={groups.active.length} />
                {groups.active.map((job) => (
                  <JobCard key={job.id} job={job} onEdit={() => onEdit(job)} onView={() => onView(job)} />
                ))}
              </View>
            ) : null}
            {groups.failed.length > 0 ? (
              <View style={styles.section}>
                <SectionTitle title="Başarısız işlemler" count={groups.failed.length} />
                {groups.failed.map((job) => (
                  <JobCard key={job.id} job={job} onEdit={() => onEdit(job)} onView={() => onView(job)} />
                ))}
              </View>
            ) : null}
            {groups.drafts.length > 0 ? (
              <View style={styles.section}>
                <SectionTitle title="Taslaklar" count={groups.drafts.length} />
                {groups.drafts.map((job) => (
                  <JobCard key={job.id} job={job} onEdit={() => onEdit(job)} onView={() => onView(job)} />
                ))}
              </View>
            ) : null}
            {groups.done.length > 0 ? (
              <View style={styles.section}>
                <SectionTitle title="Tamamlanan işlemler" count={groups.done.length} />
                {groups.done.map((job) => (
                  <JobCard key={job.id} job={job} onEdit={() => onEdit(job)} onView={() => onView(job)} />
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32, gap: 18 },
  clearBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  section: { gap: 10 },
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  countChip: {
    minWidth: 22,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
  },
  cardTop: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  thumb: {
    width: 52,
    height: 52,
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: { flex: 1, gap: 2 },
  progressBox: { gap: 6 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  errorBox: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    padding: 8,
    borderRadius: 10,
  },
  errorText: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
  },
  empty: { alignItems: 'center', gap: 12, paddingTop: 90, paddingHorizontal: 24 },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
});
