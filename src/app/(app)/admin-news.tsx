import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { useRouter } from '@/utils/router';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Button, Card, Screen, ScreenHeader } from '@/components/ui';
import { useAdminMe } from '@/features/admin/hooks/use-admin';
import {
  useNewsApiItem,
  useNewsApiItemAction,
  useNewsApiPendingItems,
  type PendingNewsItem,
} from '@/features/admin/hooks/use-admin-news-api';
import { openUrl } from '@/features/in-app-browser';
import { publicMediaUrl } from '@/features/media/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTimeTr, formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { toMessage } from '@/utils/error-message';

const REJECT_REASONS = [
  { key: 'alakasız', label: 'Alakasız' },
  { key: 'hatalı bilgi', label: 'Hatalı bilgi' },
  { key: 'eski haber', label: 'Eski haber' },
  { key: 'kaynak sorunu', label: 'Kaynak sorunu' },
  { key: 'diğer', label: 'Diğer' },
] as const;

const STATUS_LABEL: Record<string, string> = {
  new: 'Yeni',
  pending_review: 'İnceleme',
  drafted: 'Taslak',
  blocked: 'Engellenen',
};

function itemImage(item: PendingNewsItem): string | null {
  if (item.image_url && /^https?:\/\//i.test(item.image_url)) return item.image_url;
  return publicMediaUrl('posts', item.image_storage_path);
}

function NewsApprovalCard({
  item,
  canManage,
  busy,
  onApprove,
  onReject,
}: {
  item: PendingNewsItem;
  canManage: boolean;
  busy: boolean;
  onApprove: (item: PendingNewsItem, includeMedia: boolean) => void;
  onReject: (item: PendingNewsItem, reason: string) => void;
}) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const detail = useNewsApiItem(expanded ? item.id : null);
  const src = itemImage(item);
  const publishable = item.publish_mode !== 'discovery';

  return (
    <Card padding={0} style={styles.card}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptics.tap();
          setExpanded((value) => !value);
        }}
        style={({ pressed }) => [pressed && { opacity: 0.8 }]}
      >
        <View style={styles.cardTop}>
          <View style={styles.thumb}>
            {src ? (
              <AppImage source={{ uri: src }} style={styles.thumbImage} contentFit="cover" />
            ) : (
              <View style={[styles.thumbImage, styles.thumbFallback]}>
                <Ionicons name="newspaper-outline" size={22} color={theme.colors.textTertiary} />
              </View>
            )}
          </View>
          <View style={styles.cardText}>
            <View style={styles.badgeRow}>
              <AppText variant="caption" color="primaryDeep" style={styles.sourceName} numberOfLines={1}>
                {item.connection_name}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                {STATUS_LABEL[item.status] ?? item.status}
              </AppText>
            </View>
            <AppText variant="bodyStrong" numberOfLines={3}>
              {item.title}
            </AppText>
            {item.summary ? (
              <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                {item.summary}
              </AppText>
            ) : null}
            <AppText variant="caption" color="textTertiary">
              {formatRelativeTr(item.first_seen_at) || formatDateTimeTr(item.first_seen_at)}
              {item.district ? ` · ${item.district}` : ''}
            </AppText>
          </View>
        </View>
      </Pressable>

      {expanded ? (
        <View style={styles.detail}>
          {detail.isLoading ? (
            <ActivityIndicator size="small" color={theme.colors.primaryDeep} />
          ) : detail.data ? (
            <>
              {detail.data.body ? (
                <AppText variant="caption" color="textSecondary" style={styles.bodyText}>
                  {detail.data.body.slice(0, 1200)}
                </AppText>
              ) : null}
              <View style={styles.detailMeta}>
                {detail.data.source_name ? (
                  <AppText variant="caption" color="textTertiary">
                    Kaynak: {detail.data.source_name}
                  </AppText>
                ) : null}
                {item.canonical_url ? (
                  <Pressable
                    accessibilityRole="link"
                    onPress={() => void openUrl(item.canonical_url)}
                    style={styles.sourceLink}
                  >
                    <Ionicons name="open-outline" size={13} color={theme.colors.primaryDeep} />
                    <AppText variant="caption" color="primaryDeep">
                      Orijinal haberi aç
                    </AppText>
                  </Pressable>
                ) : null}
              </View>
            </>
          ) : (
            <AppText variant="caption" color="danger">
              {toMessage(detail.error, 'Detay yüklenemedi.')}
            </AppText>
          )}
        </View>
      ) : null}

      {canManage ? (
        <View style={styles.actions}>
          {publishable ? (
            <>
              <Button
                label="Metin yayınla"
                size="sm"
                loading={busy}
                disabled={busy}
                onPress={() => onApprove(item, false)}
                style={styles.actionButton}
              />
              <Button
                label="Görselli yayınla"
                size="sm"
                variant="outline"
                loading={busy}
                disabled={busy}
                onPress={() => onApprove(item, true)}
                style={styles.actionButton}
              />
            </>
          ) : (
            <AppText variant="caption" color="textTertiary" style={styles.modeHint}>
              Bu kaynak keşif modunda — yayın web panelinden mod değiştirilerek açılır.
            </AppText>
          )}
          {rejectOpen ? (
            <View style={styles.rejectRow}>
              {REJECT_REASONS.map((reason) => (
                <Pressable
                  key={reason.key}
                  accessibilityRole="button"
                  onPress={() => onReject(item, reason.label)}
                  style={[styles.rejectChip, { borderColor: theme.colors.divider }]}
                >
                  <AppText variant="caption" color="danger">
                    {reason.label}
                  </AppText>
                </Pressable>
              ))}
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => setRejectOpen(true)}
              style={styles.rejectToggle}
            >
              <AppText variant="caption" color="textTertiary">
                Reddet
              </AppText>
            </Pressable>
          )}
        </View>
      ) : null}
    </Card>
  );
}

/**
 * Mobil haber onay kuyruğu. Yalnızca `news.view` izni olan yöneticiler
 * içeriği görür; yayınlama/reddetme `news.manage` izni ister (sunucu tarafı
 * `tz_admin_require` ile ayrıca zorunludur).
 */
export default function AdminNewsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const me = useAdminMe();
  const permissions = me.data?.permissions ?? [];
  const canView = me.data?.is_admin === true && permissions.includes('news.view');
  const canManage = permissions.includes('news.manage');
  const pending = useNewsApiPendingItems(canView);
  const action = useNewsApiItemAction();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const items = pending.data ?? [];

  const approve = async (item: PendingNewsItem, includeMedia: boolean) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      await action.mutateAsync({ kind: 'approve', itemId: item.id, includeMedia });
      haptics.success();
    } catch (error) {
      setNotice(toMessage(error, 'Yayınlama tamamlanamadı.'));
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (item: PendingNewsItem, reason: string) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      await action.mutateAsync({ kind: 'reject', itemId: item.id, reason });
      haptics.success();
    } catch (error) {
      setNotice(toMessage(error, 'Reddetme tamamlanamadı.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} scroll>
      <ScreenHeader
        title="Haber Onayları"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/feed' as never))}
      />

      {me.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primaryDeep} />
        </View>
      ) : !canView ? (
        <View style={styles.center}>
          <Ionicons name="lock-closed-outline" size={30} color={theme.colors.textTertiary} />
          <AppText variant="body" color="textSecondary" align="center">
            Bu alan yalnızca haber yönetimi yetkisi olan yöneticilere açıktır.
          </AppText>
        </View>
      ) : (
        <>
          <View style={styles.summaryRow}>
            <AppText variant="caption" color="textSecondary">
              Onay bekleyen: <AppText variant="caption" color="text">{items.length}</AppText>
            </AppText>
            {canManage ? null : (
              <AppText variant="caption" color="textTertiary">
                Salt okunur yetki
              </AppText>
            )}
          </View>

          {notice ? (
            <View style={[styles.notice, { backgroundColor: theme.colors.dangerSoft }]}>
              <AppText variant="caption" color="danger">
                {notice}
              </AppText>
            </View>
          ) : null}

          {pending.isLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color={theme.colors.primaryDeep} />
            </View>
          ) : items.length === 0 ? (
            <View style={styles.center}>
              <Ionicons name="checkmark-done-outline" size={30} color={theme.colors.textTertiary} />
              <AppText variant="body" color="textSecondary" align="center">
                Onay bekleyen haber yok.
              </AppText>
            </View>
          ) : (
            items.map((item) => (
              <NewsApprovalCard
                key={item.id}
                item={item}
                canManage={canManage}
                busy={busyId === item.id || action.isPending}
                onApprove={(target, includeMedia) => void approve(target, includeMedia)}
                onReject={(target, reason) => void reject(target, reason)}
              />
            ))
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 48 },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginBottom: 10,
  },
  notice: { borderRadius: 12, padding: 10, marginBottom: 10 },
  card: { marginBottom: 10 },
  cardTop: { flexDirection: 'row', gap: 12, padding: 12 },
  thumb: { width: 84, height: 84, borderRadius: 12, overflow: 'hidden' },
  thumbImage: { width: '100%', height: '100%' },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  cardText: { flex: 1, gap: 3 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sourceName: { fontWeight: '700', flexShrink: 1 },
  detail: { paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
  bodyText: { lineHeight: 18 },
  detailMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  sourceLink: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 12, flexWrap: 'wrap' },
  actionButton: { flex: 1, minWidth: 120 },
  modeHint: { flex: 1 },
  rejectToggle: { paddingVertical: 8, paddingHorizontal: 6 },
  rejectRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 },
  rejectChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
});
