import Ionicons from '@expo/vector-icons/Ionicons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  ActionSheet,
  AppText,
  Button,
  Card,
  QuickRefreshControl,
  Skeleton,
  TextField,
  type ActionSheetItem,
} from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  HelpCategoryIcon,
  HelpEmptyState,
  HelpStatusPill,
  HelpUrgencyBadge,
} from '@/features/help/components/HelpBits';
import { HelpOfferCard } from '@/features/help/components/HelpOfferCard';
import { HelpTimeline } from '@/features/help/components/HelpTimeline';
import { HELP_CATEGORY_MAP, URGENCY_META } from '@/features/help/constants';
import {
  useCancelHelpRequest,
  useConfirmHelpRequest,
  useCreateHelpOffer,
  useDeleteHelpRequest,
  useHelpAdminModeration,
  useHelpAdminPerms,
  useHelpRequest,
  useHelpTimeline,
  useReopenHelpRequest,
  useRespondHelpOffer,
  useSubmitHelpReview,
  useUpdateHelpRequest,
  useWithdrawHelpOffer,
} from '@/features/help/hooks/use-help';
import type { HelpOffer } from '@/features/help/types';
import { publicMediaUrl } from '@/features/media/media-service';
import { useStartDirectConversation } from '@/features/messaging/hooks/use-chat';
import { createReport } from '@/features/safety/services/safety-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

export default function HelpRequestDetailScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string; offer?: string }>();
  const requestId = params.id ?? '';

  const detail = useHelpRequest(requestId);
  const timeline = useHelpTimeline(requestId);
  const respondOffer = useRespondHelpOffer();
  const withdrawOffer = useWithdrawHelpOffer();
  const cancelRequest = useCancelHelpRequest();
  const reopenRequest = useReopenHelpRequest();
  const updateRequest = useUpdateHelpRequest();
  const deleteRequest = useDeleteHelpRequest();
  const adminMod = useHelpAdminModeration();
  const adminMe = useHelpAdminPerms();
  const confirm = useConfirmHelpRequest();
  const createOffer = useCreateHelpOffer(requestId);
  const submitReview = useSubmitHelpReview();
  const startChat = useStartDirectConversation();

  const [offerSheet, setOfferSheet] = useState<boolean | null>(null);
  const [offerKind, setOfferKind] = useState('general');
  const [offerMessage, setOfferMessage] = useState('');
  const [offerEta, setOfferEta] = useState('');
  const [resolveSheet, setResolveSheet] = useState(false);
  const [reviewSheet, setReviewSheet] = useState(false);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [moreSheet, setMoreSheet] = useState(false);
  const [editSheet, setEditSheet] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editUrgency, setEditUrgency] = useState<'low' | 'normal' | 'high' | 'critical'>('normal');
  // Uygulama içi moderasyon: açık işlem türü + neden/süre alanları.
  const [modKind, setModKind] = useState<
    | 'close'
    | 'review'
    | 'reopen'
    | 'resolve'
    | 'delete'
    | 'warn'
    | 'suspend'
    | 'ban'
    | 'restrict'
    | null
  >(null);
  const [modReason, setModReason] = useState('');
  const [modDays, setModDays] = useState('');
  const [error, setError] = useState<string | null>(null);

  const request = detail.data;
  const meta = request ? HELP_CATEGORY_MAP[request.category] : null;

  // "Yardım Et" ile gelindiyse teklif formu hazır açılır.
  const offerSheetVisible =
    offerSheet ??
    (params.offer === '1' &&
      !!request &&
      !request.is_mine &&
      request.status === 'open' &&
      !request.my_offer);

  const showError = useCallback((e: unknown) => {
    haptics.error();
    setError(
      e && typeof e === 'object' && 'message' in e
        ? String((e as { message: unknown }).message)
        : 'İşlem tamamlanamadı.',
    );
  }, []);

  const openChat = useCallback(
    (userId: string | null | undefined) => {
      if (!userId) return;
      startChat.mutate(userId, {
        onSuccess: ({ id }) => router.push(`/chat/${id}` as never),
        onError: showError,
      });
    },
    [startChat, router, showError],
  );

  const submitOffer = useCallback(async () => {
    try {
      const eta = offerEta.trim() ? Math.max(0, parseInt(offerEta, 10) || 0) : null;
      await createOffer.mutateAsync({
        kind: offerKind,
        message: offerMessage.trim() || undefined,
        eta_minutes: eta,
      });
      haptics.success();
      setOfferSheet(false);
      setOfferMessage('');
      setOfferEta('');
    } catch (e) {
      showError(e);
    }
  }, [createOffer, offerKind, offerMessage, offerEta, showError]);

  const doResolve = useCallback(
    async (outcome: 'resolved' | 'still_needed') => {
      try {
        await confirm.mutateAsync({ requestId, role: 'requester', outcome });
        haptics.success();
        setResolveSheet(false);
        if (outcome === 'resolved') setReviewSheet(true);
      } catch (e) {
        showError(e);
      }
    },
    [confirm, requestId, showError],
  );

  const doHelperDone = useCallback(async () => {
    try {
      await confirm.mutateAsync({ requestId, role: 'helper', outcome: 'resolved' });
      haptics.success();
    } catch (e) {
      showError(e);
    }
  }, [confirm, requestId, showError]);

  const doReport = useCallback(async () => {
    if (!request) return;
    try {
      await createReport({
        targetType: 'help_request',
        targetId: request.id,
        reasonCode: 'other',
        description: `Dost Zorda çağrısı bildirildi: ${request.title}`,
        targetUserId: request.user_id,
        snapshot: { category: request.category, title: request.title },
      });
      haptics.success();
      setError(null);
    } catch (e) {
      showError(e);
    }
  }, [request, showError]);

  const doReview = useCallback(async () => {
    try {
      await submitReview.mutateAsync({
        requestId,
        helped: true,
        rating: reviewRating > 0 ? reviewRating : null,
        comment: reviewComment.trim() || null,
      });
      haptics.success();
      setReviewSheet(false);
    } catch (e) {
      showError(e);
    }
  }, [submitReview, requestId, reviewRating, reviewComment, showError]);

  if (detail.isLoading) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="Yardım Çağrısı" onBack={() => router.back()} />
        <View style={styles.loading}>
          <Skeleton height={160} radius={18} />
          <Skeleton height={90} radius={18} />
        </View>
      </Screen>
    );
  }

  if (!request) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="Yardım Çağrısı" onBack={() => router.back()} />
        <View style={styles.loading}>
          <HelpEmptyState
            icon="alert-circle-outline"
            title="Çağrı bulunamadı"
            message="Bu yardım çağrısı kaldırılmış veya erişim iznin yok."
            action={<Button label="Geri dön" variant="outline" onPress={() => router.back()} />}
          />
        </View>
      </Screen>
    );
  }

  const isOpen = request.status === 'open';
  const inProgress = request.status === 'in_progress';
  const isResolved = request.status === 'resolved';
  const isExpired = request.status === 'expired';
  const canOffer = !request.is_mine && isOpen && !request.my_offer;
  const isHelper = request.is_accepted_helper;

  const adminPerms = adminMe.data ?? [];
  const canModerate = adminPerms.includes('help.moderate');
  const canUserAction = adminPerms.includes('user.action');

  const moreItems: ActionSheetItem[] = [
    // Sahip işlemleri
    ...(request.is_mine && (isOpen || request.status === 'review')
      ? [{ key: 'edit', label: 'Çağrıyı düzenle', icon: 'create-outline' as const }]
      : []),
    ...(request.is_mine && (isOpen || inProgress)
      ? [
          {
            key: 'cancel',
            label: 'Çağrıyı iptal et',
            icon: 'close-circle-outline' as const,
            destructive: true,
          },
        ]
      : []),
    ...(request.is_mine && isExpired
      ? [{ key: 'reopen', label: 'Yeniden yayınla', icon: 'refresh-outline' as const }]
      : []),
    ...(request.my_offer && request.my_offer.status === 'pending'
      ? [{ key: 'withdraw', label: 'Teklifimi geri çek', icon: 'arrow-undo-outline' as const }]
      : []),
    ...(request.is_mine && !isResolved
      ? [
          {
            key: 'delete',
            label: 'Çağrıyı kalıcı sil',
            icon: 'trash-outline' as const,
            destructive: true,
          },
        ]
      : []),
    ...(!request.is_mine
      ? [
          {
            key: 'report',
            label: 'Çağrıyı bildir',
            icon: 'flag-outline' as const,
            destructive: true,
          },
        ]
      : []),
    // Uygulama içi moderasyon — help.moderate yetkili hesap panele gitmeden işler.
    ...(canModerate && (isOpen || inProgress) && !request.is_mine
      ? [{ key: 'mod_review', label: 'İncelemeye al', icon: 'eye-outline' as const }]
      : []),
    ...(canModerate && (isOpen || inProgress || request.status === 'review')
      ? [
          {
            key: 'mod_close',
            label: 'Yayından kaldır',
            icon: 'remove-circle-outline' as const,
            destructive: true,
          },
        ]
      : []),
    ...(canModerate &&
    (request.status === 'review' || request.status === 'admin_closed' || isExpired)
      ? [{ key: 'mod_reopen', label: 'Yeniden aç', icon: 'refresh-outline' as const }]
      : []),
    ...(canModerate
      ? [
          {
            key: 'mod_delete',
            label: 'Kalıcı sil (admin)',
            icon: 'trash-bin-outline' as const,
            destructive: true,
          },
        ]
      : []),
    // Kullanıcı yaptırımları — user.action yetkisi gerektirir.
    ...(canUserAction && !request.is_mine
      ? [
          { key: 'u_warn', label: 'Kullanıcıyı uyar', icon: 'warning-outline' as const },
          { key: 'u_restrict', label: 'Kullanıcıyı kısıtla', icon: 'lock-closed-outline' as const },
          {
            key: 'u_suspend',
            label: 'Hesabı askıya al',
            icon: 'pause-circle-outline' as const,
            destructive: true,
          },
          {
            key: 'u_ban',
            label: 'Kullanıcıyı yasakla',
            icon: 'ban-outline' as const,
            destructive: true,
          },
        ]
      : []),
  ];

  const openMod = (kind: NonNullable<typeof modKind>) => {
    setModReason('');
    setModDays('');
    setModKind(kind);
  };

  const onMore = (key: string) => {
    setMoreSheet(false);
    if (key === 'cancel') {
      cancelRequest.mutate(requestId, { onError: showError });
    } else if (key === 'reopen') {
      reopenRequest.mutate(requestId, { onError: showError });
    } else if (key === 'withdraw' && request.my_offer) {
      withdrawOffer.mutate(request.my_offer.id, { onError: showError });
    } else if (key === 'report') {
      void doReport();
    } else if (key === 'edit') {
      setEditTitle(request.title);
      setEditDesc(request.description ?? '');
      setEditUrgency(request.urgency);
      setEditSheet(true);
    } else if (key === 'delete') {
      Alert.alert(
        'Çağrıyı sil',
        'Çağrı ve bağlı tüm kayıtlar kalıcı olarak silinecek. Emin misin?',
        [
          { text: 'Vazgeç', style: 'cancel' },
          {
            text: 'Kalıcı sil',
            style: 'destructive',
            onPress: () =>
              deleteRequest.mutate(requestId, {
                onSuccess: () => router.back(),
                onError: showError,
              }),
          },
        ],
      );
    } else if (key === 'mod_review') {
      openMod('review');
    } else if (key === 'mod_close') {
      openMod('close');
    } else if (key === 'mod_reopen') {
      openMod('reopen');
    } else if (key === 'mod_delete') {
      openMod('delete');
    } else if (key === 'u_warn') {
      openMod('warn');
    } else if (key === 'u_restrict') {
      openMod('restrict');
    } else if (key === 'u_suspend') {
      openMod('suspend');
    } else if (key === 'u_ban') {
      openMod('ban');
    }
  };

  const doEdit = async () => {
    try {
      await updateRequest.mutateAsync({
        requestId,
        patch: {
          title: editTitle.trim(),
          description: editDesc.trim() || null,
          urgency: editUrgency,
        },
      });
      haptics.success();
      setEditSheet(false);
    } catch (e) {
      showError(e);
    }
  };

  const MOD_META: Record<
    NonNullable<typeof modKind>,
    { title: string; cta: string; needReason: boolean; hasDays?: boolean }
  > = {
    review: { title: 'İncelemeye al', cta: 'İncelemeye al', needReason: false },
    close: { title: 'Yayından kaldır', cta: 'Kaldır', needReason: true },
    reopen: { title: 'Yeniden aç', cta: 'Aç', needReason: false },
    resolve: { title: 'Çözüldü işaretle', cta: 'İşaretle', needReason: false },
    delete: { title: 'Çağrıyı kalıcı sil', cta: 'Kalıcı sil', needReason: true },
    warn: { title: 'Kullanıcıyı uyar', cta: 'Uyar', needReason: true },
    restrict: { title: 'Kullanıcıyı kısıtla', cta: 'Kısıtla', needReason: true, hasDays: true },
    suspend: { title: 'Hesabı askıya al', cta: 'Askıya al', needReason: true, hasDays: true },
    ban: { title: 'Kullanıcıyı yasakla', cta: 'Yasakla', needReason: true },
  };

  const modBusy =
    adminMod.requestAction.isPending ||
    adminMod.requestDelete.isPending ||
    adminMod.userAction.isPending;

  const runMod = async () => {
    if (!modKind) return;
    const reason = modReason.trim() || undefined;
    const days = modDays.trim() ? Math.max(1, parseInt(modDays, 10) || 0) : null;
    try {
      if (modKind === 'delete') {
        await adminMod.requestDelete.mutateAsync({ requestId, reason });
      } else if (
        modKind === 'warn' ||
        modKind === 'restrict' ||
        modKind === 'suspend' ||
        modKind === 'ban'
      ) {
        await adminMod.userAction.mutateAsync({
          userId: request.user_id,
          action: modKind,
          reason: reason ?? 'Dost Zorda moderasyonu',
          days,
        });
      } else {
        await adminMod.requestAction.mutateAsync({ requestId, action: modKind, reason });
      }
      haptics.success();
      setModKind(null);
      if (modKind === 'delete') {
        router.back();
      }
    } catch (e) {
      showError(e);
    }
  };

  return (
    <Screen edges={['top', 'left', 'right']} keyboardAware={false}>
      <ScreenHeader
        title="Yardım Çağrısı"
        onBack={() => router.back()}
        right={
          moreItems.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Diğer işlemler"
              onPress={() => setMoreSheet(true)}
              hitSlop={10}
            >
              <Ionicons name="ellipsis-horizontal" size={20} color={theme.colors.text} />
            </Pressable>
          ) : undefined
        }
      />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        refreshControl={
          <QuickRefreshControl
            refreshing={detail.isRefetching}
            onRefresh={() => void detail.refetch()}
          />
        }
      >
        {/* Başlık kartı */}
        <Card padding={16} style={styles.card}>
          <View style={styles.headRow}>
            <HelpCategoryIcon category={request.category} size={48} />
            <View style={styles.flex}>
              <AppText variant="h3">{request.title}</AppText>
              <AppText variant="caption" color="textTertiary">
                {meta?.label ?? request.category}
                {request.sub_kind ? ` · ${request.sub_kind}` : ''}
              </AppText>
            </View>
            <HelpStatusPill status={request.status} />
          </View>

          {request.description ? (
            <AppText variant="body" color="textSecondary">
              {request.description}
            </AppText>
          ) : null}

          <View style={styles.metaRow}>
            <HelpUrgencyBadge urgency={request.urgency} />
            <View style={styles.metaItem}>
              <Ionicons name="location-outline" size={13} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textTertiary">
                {[request.district, request.city].filter(Boolean).join(' · ') || 'Konum gizli'}
                {request.lat && request.lng ? ' · kesin konum paylaşıldı' : ''}
              </AppText>
            </View>
            {request.meetup_point ? (
              <View style={styles.metaItem}>
                <Ionicons name="pin-outline" size={13} color={theme.colors.textTertiary} />
                <AppText variant="caption" color="textTertiary">
                  Buluşma: {request.meetup_point}
                </AppText>
              </View>
            ) : null}
          </View>

          {request.photo_paths.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.photos}
            >
              {request.photo_paths.map((path) => {
                const uri = publicMediaUrl('posts', path);
                return uri ? <Image key={path} source={{ uri }} style={styles.photo} /> : null;
              })}
            </ScrollView>
          ) : null}

          {request.video_paths?.map((path) => {
            const uri = publicMediaUrl('posts', path);
            return uri ? <HelpVideoPlayer key={path} uri={uri} /> : null;
          })}

          {/* Kategoriye özel detaylar */}
          {Object.keys(request.details ?? {}).length > 0 ? (
            <View style={styles.detailsBox}>
              {Object.entries(request.details).map(([key, value]) =>
                value == null || value === '' ? null : (
                  <AppText key={key} variant="caption" color="textSecondary">
                    {DETAIL_LABELS[key] ?? key}:{' '}
                    {String(value === true ? 'Evet' : value === false ? 'Hayır' : value)}
                  </AppText>
                ),
              )}
            </View>
          ) : null}
        </Card>

        {/* Acil durum uyarısı */}
        {meta?.emergencyHint ? (
          <Card
            padding={12}
            style={[
              styles.card,
              { borderColor: theme.colors.danger, backgroundColor: theme.colors.dangerSoft },
            ]}
          >
            <View style={styles.emergencyRow}>
              <Ionicons name="alert-circle" size={17} color={theme.colors.danger} />
              <AppText variant="caption" color="textSecondary" style={styles.flex}>
                Hayati tehlike veya ciddi sağlık durumu varsa bu çağrıyı beklemeden 112&apos;yi ara.
              </AppText>
            </View>
          </Card>
        ) : null}

        {/* Ana aksiyonlar */}
        {canOffer ? (
          <Button label="Yardım Et" variant="primary" onPress={() => setOfferSheet(true)} />
        ) : null}

        {request.my_offer && !request.is_mine ? (
          <Card padding={12} style={styles.card}>
            <View style={styles.myOfferRow}>
              <Ionicons name="hand-left" size={16} color={theme.colors.accent} />
              <AppText variant="label" style={styles.flex}>
                Teklifin:{' '}
                {request.my_offer.status === 'pending'
                  ? 'beklemede'
                  : request.my_offer.status === 'accepted'
                    ? 'kabul edildi'
                    : request.my_offer.status}
              </AppText>
              {isHelper ? (
                <Button
                  label="Mesaj"
                  variant="outline"
                  onPress={() => openChat(request.user_id)}
                  style={styles.smallBtn}
                />
              ) : null}
            </View>
          </Card>
        ) : null}

        {/* Talep sahibi aksiyonları */}
        {request.is_mine && (isOpen || inProgress) ? (
          <Button label="Sorunum Çözüldü" variant="primary" onPress={() => setResolveSheet(true)} />
        ) : null}

        {/* Yardım eden aksiyonları */}
        {isHelper && inProgress && !request.helper_confirmed_at ? (
          <Button
            label="Yardım Tamamlandı"
            variant="primary"
            onPress={() => void doHelperDone()}
            loading={confirm.isPending}
          />
        ) : null}
        {isHelper &&
        inProgress &&
        request.helper_confirmed_at &&
        !request.requester_confirmed_at ? (
          <Card padding={12} style={styles.card}>
            <AppText variant="caption" color="textSecondary" align="center">
              Tamamlandı olarak işaretledin — talep sahibinin teyidi bekleniyor.
            </AppText>
          </Card>
        ) : null}

        {isExpired && request.is_mine ? (
          <Card padding={12} style={styles.card}>
            <AppText variant="body" color="textSecondary" align="center">
              Çağrının süresi doldu.
            </AppText>
            <View style={styles.rowBtns}>
              <Button
                label="Yeniden Yayınla"
                variant="primary"
                loading={reopenRequest.isPending}
                onPress={() => reopenRequest.mutate(requestId, { onError: showError })}
                style={styles.flex}
              />
              <Button
                label="Kapat"
                variant="outline"
                onPress={() => cancelRequest.mutate(requestId, { onError: showError })}
                style={styles.flex}
              />
            </View>
          </Card>
        ) : null}

        {/* Teklifler (çağrı sahibi) */}
        {request.is_mine && request.offers.length > 0 ? (
          <View style={styles.block}>
            <AppText variant="title">Gelen Teklifler ({request.offers.length})</AppText>
            {request.offers.map((offer: HelpOffer) => (
              <HelpOfferCard
                key={offer.id}
                offer={offer}
                isOwner={request.is_mine}
                busy={respondOffer.isPending}
                onAccept={() =>
                  respondOffer.mutate(
                    { offerId: offer.id, action: 'accept' },
                    {
                      onSuccess: (res) => {
                        haptics.success();
                        if (res.helper_id) openChat(res.helper_id);
                      },
                      onError: showError,
                    },
                  )
                }
                onDecline={() =>
                  respondOffer.mutate(
                    { offerId: offer.id, action: 'decline' },
                    { onError: showError },
                  )
                }
              />
            ))}
          </View>
        ) : null}

        {/* Kabul edilen yardımcı → mesaj */}
        {request.is_mine && request.accepted_offer?.helper ? (
          <Card padding={12} style={styles.card}>
            <View style={styles.myOfferRow}>
              <Ionicons name="checkmark-circle" size={16} color={theme.colors.success} />
              <AppText variant="label" style={styles.flex}>
                {request.accepted_offer.helper.first_name ?? request.accepted_offer.helper.username}{' '}
                yardım ediyor
              </AppText>
              <Button
                label="Mesaj"
                variant="outline"
                onPress={() => openChat(request.accepted_offer?.helper_id)}
                style={styles.smallBtn}
              />
            </View>
          </Card>
        ) : null}

        {/* Çözüm takip çizelgesi */}
        {timeline.data && timeline.data.length > 0 ? (
          <Card padding={16} style={styles.card}>
            <AppText variant="title">Çözüm Takibi</AppText>
            <HelpTimeline events={timeline.data} />
          </Card>
        ) : null}

        {/* Değerlendirme */}
        {(isResolved || request.status === 'closed') &&
        !request.my_review_done &&
        (request.is_mine || isHelper) ? (
          <Card padding={12} style={styles.card}>
            <View style={styles.myOfferRow}>
              <Ionicons name="star-outline" size={16} color={theme.colors.accent} />
              <AppText variant="label" style={styles.flex}>
                Yardım süreci nasıldı? (isteğe bağlı)
              </AppText>
              <Button
                label="Değerlendir"
                variant="outline"
                onPress={() => setReviewSheet(true)}
                style={styles.smallBtn}
              />
            </View>
          </Card>
        ) : null}

        {error ? (
          <AppText variant="caption" color="danger" align="center">
            {error}
          </AppText>
        ) : null}
      </ScrollView>

      {/* Teklif formu */}
      {offerSheetVisible ? (
        <View style={styles.formOverlay}>
          <Card padding={16} style={styles.formCard}>
            <AppText variant="title">Yardım Teklifi</AppText>
            <TextField
              label="Yardım türü"
              placeholder="Örn. Akü takviyesi, ulaşım desteği"
              value={offerKind === 'general' ? '' : offerKind}
              onChangeText={(t) => setOfferKind(t || 'general')}
              maxLength={60}
            />
            <TextField
              label="Kısa mesaj"
              placeholder="Nasıl yardımcı olabilirsin?"
              value={offerMessage}
              onChangeText={setOfferMessage}
              maxLength={400}
              multiline
            />
            <TextField
              label="Tahmini ulaşma (dk, isteğe bağlı)"
              keyboardType="number-pad"
              value={offerEta}
              onChangeText={setOfferEta}
              maxLength={4}
            />
            <View style={styles.rowBtns}>
              <Button
                label="Gönder"
                variant="primary"
                loading={createOffer.isPending}
                onPress={() => void submitOffer()}
                style={styles.flex}
              />
              <Button
                label="Vazgeç"
                variant="outline"
                onPress={() => setOfferSheet(false)}
                style={styles.flex}
              />
            </View>
          </Card>
        </View>
      ) : null}

      {/* Sahip düzenleme formu */}
      {editSheet ? (
        <View style={styles.formOverlay}>
          <Card padding={16} style={styles.formCard}>
            <AppText variant="title">Çağrıyı düzenle</AppText>
            <TextField
              label="Başlık"
              placeholder="Kısa başlık"
              value={editTitle}
              onChangeText={setEditTitle}
              maxLength={120}
            />
            <TextField
              label="Açıklama"
              placeholder="Durumu kısaca anlat"
              value={editDesc}
              onChangeText={setEditDesc}
              maxLength={800}
              multiline
            />
            <AppText variant="caption" color="textTertiary">
              Aciliyet
            </AppText>
            <View style={styles.urgencyRow}>
              {(Object.keys(URGENCY_META) as (keyof typeof URGENCY_META)[]).map((key) => {
                const active = editUrgency === key;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    onPress={() => setEditUrgency(key)}
                    style={[
                      styles.urgencyChip,
                      {
                        backgroundColor: active
                          ? theme.colors.primarySoft
                          : theme.colors.surfaceMuted,
                        borderColor: active ? theme.colors.primary : theme.colors.border,
                      },
                    ]}
                  >
                    <AppText variant="caption" color={active ? 'primary' : 'textSecondary'}>
                      {URGENCY_META[key].label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.rowBtns}>
              <Button
                label="Kaydet"
                variant="primary"
                loading={updateRequest.isPending}
                disabled={editTitle.trim().length < 3}
                onPress={() => void doEdit()}
                style={styles.flex}
              />
              <Button
                label="Vazgeç"
                variant="outline"
                onPress={() => setEditSheet(false)}
                style={styles.flex}
              />
            </View>
          </Card>
        </View>
      ) : null}

      {/* Moderasyon işlemi — neden/süre girişi */}
      {modKind ? (
        <View style={styles.formOverlay}>
          <Card padding={16} style={styles.formCard}>
            <AppText variant="title">{MOD_META[modKind].title}</AppText>
            <AppText variant="caption" color="textSecondary">
              {modKind === 'delete'
                ? 'Çağrı ve bağlı tüm kayıtlar kalıcı silinir; sahibine bildirim gider ve işlem audit log’a yazılır.'
                : modKind === 'warn' ||
                    modKind === 'restrict' ||
                    modKind === 'suspend' ||
                    modKind === 'ban'
                  ? `@${request.requester?.username ?? 'kullanıcı'} hesabına yaptırım uygulanır.`
                  : 'İşlem audit log’a yazılır.'}
            </AppText>
            <TextField
              label={MOD_META[modKind].needReason ? 'Neden (zorunlu)' : 'Neden (isteğe bağlı)'}
              placeholder="Kısa moderasyon notu"
              value={modReason}
              onChangeText={setModReason}
              maxLength={300}
              multiline
            />
            {MOD_META[modKind].hasDays ? (
              <TextField
                label="Süre (gün, boş = süresiz)"
                keyboardType="number-pad"
                value={modDays}
                onChangeText={setModDays}
                maxLength={3}
              />
            ) : null}
            <View style={styles.rowBtns}>
              <Button
                label={MOD_META[modKind].cta}
                variant={
                  modKind === 'delete' || modKind === 'ban' || modKind === 'suspend'
                    ? 'danger'
                    : 'primary'
                }
                loading={modBusy}
                disabled={MOD_META[modKind].needReason && modReason.trim().length < 3}
                onPress={() => void runMod()}
                style={styles.flex}
              />
              <Button
                label="Vazgeç"
                variant="outline"
                onPress={() => setModKind(null)}
                style={styles.flex}
              />
            </View>
          </Card>
        </View>
      ) : null}

      {/* Çözüm teyidi */}
      <ActionSheet
        visible={resolveSheet}
        title="Sorunum Çözüldü"
        message="Yardım talebinin çözüldüğünü onaylıyor musun? Onaylarsan çağrı kapatılır ve dayanışma topluluğa anonim bir teşekkürle duyurulur."
        items={[
          { key: 'yes', label: 'Evet, sorunum çözüldü', icon: 'checkmark-circle-outline' },
          { key: 'no', label: 'Hayır, hâlâ yardıma ihtiyacım var', icon: 'refresh-outline' },
        ]}
        onSelect={(key) => void doResolve(key === 'yes' ? 'resolved' : 'still_needed')}
        onClose={() => setResolveSheet(false)}
      />

      {/* Değerlendirme */}
      {reviewSheet ? (
        <View style={styles.formOverlay}>
          <Card padding={16} style={styles.formCard}>
            <AppText variant="title">Değerlendirme</AppText>
            <View style={styles.stars}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Pressable key={n} onPress={() => setReviewRating(n)} hitSlop={6}>
                  <Ionicons
                    name={n <= reviewRating ? 'star' : 'star-outline'}
                    size={30}
                    color={theme.colors.accent}
                  />
                </Pressable>
              ))}
            </View>
            <TextField
              label="Kısa değerlendirme (isteğe bağlı)"
              placeholder="Süreç güvenli miydi?"
              value={reviewComment}
              onChangeText={setReviewComment}
              maxLength={300}
              multiline
            />
            <View style={styles.rowBtns}>
              <Button
                label="Gönder"
                variant="primary"
                loading={submitReview.isPending}
                onPress={() => void doReview()}
                style={styles.flex}
              />
              <Button
                label="Geç"
                variant="outline"
                onPress={() => setReviewSheet(false)}
                style={styles.flex}
              />
            </View>
          </Card>
        </View>
      ) : null}

      <ActionSheet
        visible={moreSheet}
        title="Çağrı işlemleri"
        items={moreItems}
        onSelect={onMore}
        onClose={() => setMoreSheet(false)}
      />
    </Screen>
  );
}

/** Çağrıya eklenen kısa video — native kontrollü satır içi oynatıcı. */
function HelpVideoPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
  });
  return (
    <View style={styles.videoWrap}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        nativeControls
        surfaceType="textureView"
      />
    </View>
  );
}

const DETAIL_LABELS: Record<string, string> = {
  vehicle_type: 'Araç türü',
  safe_place: 'Güvenli yerde',
  time_window: 'Zaman aralığı',
  from: 'Nereden',
  to: 'Nereye',
  party_size: 'Kişi sayısı',
  need: 'İhtiyaç',
  delivery: 'Teslim tercihi',
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 14, gap: 14, paddingBottom: 40 },
  loading: { padding: 14, gap: 12 },
  card: { gap: 12 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  photos: { gap: 8 },
  photo: { width: 120, height: 120, borderRadius: 14 },
  videoWrap: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  detailsBox: { gap: 4 },
  emergencyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  myOfferRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  smallBtn: { paddingHorizontal: 14, paddingVertical: 7, minHeight: 0 },
  rowBtns: { flexDirection: 'row', gap: 10 },
  block: { gap: 10 },
  formOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    justifyContent: 'center',
    padding: 18,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  formCard: { gap: 12 },
  stars: { flexDirection: 'row', gap: 8, justifyContent: 'center' },
  urgencyRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  urgencyChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1.5,
  },
});
