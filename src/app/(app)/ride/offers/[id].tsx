import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText, Avatar, Badge, Button, Card, IconButton, SelectSheet } from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import { MarketMediaViewer, type MarketMediaViewerItem } from '@/features/marketplace/components/MarketMediaViewer';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { availableSeatCount, normalizeSeatSelection, occupiedSeatSet } from '@/features/pricing';
import { useAuthStore } from '@/stores/auth-store';
import { useCanModerate } from '@/features/moderation/hooks/use-moderation';
import { ModerationSheet } from '@/features/moderation/components/ModerationSheet';
import type { ModerationTarget } from '@/features/moderation/types';
import { errorMessage } from '@/services/errors';
import { useContentViewCount, useContentViewRegistration } from '@/features/views/use-content-views';
import { ViewCount } from '@/features/views/components/ViewCount';

import {
  VERIFIED_BLUE,
  VerifiedChip,
  VerifiedTick,
} from '@/features/ride/components/IdentityBadge';
import {
  LevelBadge,
  PreferenceChips,
  RideEmptyState,
  RideSection,
  StatusPill,
} from '@/features/ride/components/RideBits';
import { RideHeader } from '@/features/ride/components/RideHeader';
import { RideMapPreview } from '@/features/ride/components/RideMapPreview';
import { RideReviewsSheet } from '@/features/ride/components/RideReviewsSheet';
import { RouteTimeline } from '@/features/ride/components/RouteTimeline';
import { SeatMap } from '@/features/ride/components/SeatMap';
import {
  useCancelReservation,
  useJoinWaitlist,
  useLeaveWaitlist,
  useOfferReservations,
  useReserveSeats,
  useRideOffer,
  useRideProfile,
  useRidePublicConfig,
  useRideWaitlistOffers,
  useAcceptWaitlistOffer,
  useStartOffer,
  useCompleteOffer,
  useRideOffersRealtime,
} from '@/features/ride/hooks/use-ride';
import { rideVehiclePhotoUrl } from '@/features/ride/services/ride-service';
import { formatDate, formatDuration, formatMoney, formatTime } from '@/features/ride/utils/format';
import { isIdentityVerified } from '@/features/ride/utils/identity';
import { getStartAvailability, startRideErrorMessage } from '@/features/ride/utils/start';
import { useTheme } from '@/theme/ThemeProvider';

const FUEL: Record<string, string> = {
  gasoline: 'Benzin',
  diesel: 'Dizel',
  lpg: 'LPG',
  hybrid: 'Hibrit',
  electric: 'Elektrik',
};

const LUGGAGE: Record<string, string> = {
  small: 'Küçük bagaj',
  medium: 'Orta bagaj',
  large: 'Büyük bagaj',
};

export default function RideOfferDetailScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const offerId = String(params.id ?? '');
  const session = useAuthStore((state) => state.session);
  // Sorgu, görüntüleme kaydından önce tanımlanmalı: kayıt `offerQuery.data`
  // üzerinden aktifleşiyor (önce tanımlanmazsa TDZ hatası veriyordu).
  const offerQuery = useRideOffer(offerId || null);
  const rideViewCount = useContentViewCount({ type: 'ride_offer', id: offerId || null });
  useContentViewRegistration({
    type: 'ride_offer',
    id: offerId || null,
    surface: 'ride_offer_detail',
    enabled: Boolean(offerQuery.data),
  });

  const profile = useRideProfile();
  const config = useRidePublicConfig();
  const waitlistOffers = useRideWaitlistOffers();
  const reservations = useOfferReservations(offerQuery.data?.is_driver ? offerId : null);
  // Sürücü başlattığında, koltuklar değiştiğinde veya ilan iptal edildiğinde
  // bu ekran sayfa yenilenmeden güncellenir.
  useRideOffersRealtime(Boolean(offerId));

  const reserve = useReserveSeats();
  const cancel = useCancelReservation();
  const joinWaitlist = useJoinWaitlist();
  const leaveWaitlist = useLeaveWaitlist();
  const acceptWaitlist = useAcceptWaitlistOffer();
  const startOffer = useStartOffer();
  const completeOffer = useCompleteOffer();

  const [pickupSeq, setPickupSeq] = useState(0);
  const [dropoffSeq, setDropoffSeq] = useState<number | null>(null);
  const [seats, setSeats] = useState(1);
  const [selectedSeats, setSelectedSeats] = useState<number[]>([]);
  const [payment, setPayment] = useState<'cash' | 'card'>('cash');
  const [note, setNote] = useState('');
  const [extraNames, setExtraNames] = useState<string[]>([]);
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [pickupOpen, setPickupOpen] = useState(false);
  const [dropoffOpen, setDropoffOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [modTarget, setModTarget] = useState<ModerationTarget | null>(null);
  const canModerate = useCanModerate();
  const { openReport } = useReportSheet();
  const [nowTick, setNowTick] = useState(() => Date.now());
  const idempotency = useRef<string | null>(null);

  const offerStatus = offerQuery.data?.status;
  const isDriverView = offerQuery.data?.is_driver === true;
  useEffect(() => {
    if (!isDriverView || (offerStatus !== 'published' && offerStatus !== 'full')) {
      return;
    }
    // Başlatma penceresi 30 saniyede bir yeniden değerlendirilir.
    const timer = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [isDriverView, offerStatus]);

  const offer = offerQuery.data;
  const maxSeq = useMemo(() => {
    if (!offer?.stops.length) {
      return 1;
    }
    return Math.max(...offer.stops.map((stop) => stop.seq));
  }, [offer]);

  const pickupSeqValue = Math.min(pickupSeq, Math.max(maxSeq - 1, 0));
  const dropoffSeqValue = dropoffSeq ?? maxSeq;

  const segmentAvailability = useMemo(
    () => availableSeatCount(offer?.availability, pickupSeqValue, dropoffSeqValue),
    [offer, pickupSeqValue, dropoffSeqValue],
  );

  const effectiveSeats = Math.max(1, Math.min(seats, Math.max(segmentAvailability, 1)));
  const effectiveSelectedSeats = useMemo(
    () =>
      normalizeSeatSelection({
        selected: selectedSeats,
        seatsTotal: offer?.availability.seats_total ?? 0,
        capacity: effectiveSeats,
        occupied: occupiedSeatSet(offer?.availability, pickupSeqValue, dropoffSeqValue),
      }),
    [selectedSeats, offer, effectiveSeats, pickupSeqValue, dropoffSeqValue],
  );
  const extraNameSlots = Array.from(
    { length: Math.max(effectiveSeats - 1, 0) },
    (_, index) => extraNames[index] ?? '',
  );
  const myReservation = offer?.my_reservation_id
    ? {
        id: offer.my_reservation_id,
        status: offer.my_reservation_status,
      }
    : null;
  const waitlistOffer = waitlistOffers.data?.find((item) => item.offer_id === offerId) ?? null;
  const isDriver = offer?.is_driver ?? false;
  const identityApproved = isIdentityVerified(profile.data);
  // `payments.card` bayrağı kapalıyken kart seçeneği tamamen gizlenir —
  // ödeme kullanıcılar arasında yapılır; kapalı olduğu belli edilmez.
  const paymentsOn = useFeature('payments.card');
  const cardEnabled = paymentsOn && config.data?.card_payments_enabled === true;
  // Bayrak kapanırsa seçili kart sessizce nakde düşer (state türetilir,
  // kullanıcıya bir şey belli edilmez).
  const effectivePayment = paymentsOn ? payment : 'cash';
  const vehiclePhotos = (offer?.vehicle.photo_paths ?? [])
    .map((path) => rideVehiclePhotoUrl(path))
    .filter((url): url is string => Boolean(url));
  const viewerItems: MarketMediaViewerItem[] = vehiclePhotos.map((uri, index) => ({
    id: `${offerId}-vehicle-${index}`,
    kind: 'image',
    uri,
  }));
  const mapWaypoints = (offer?.stops ?? [])
    .filter(
      (stop) =>
        stop.kind === 'waypoint' &&
        stop.lat != null &&
        stop.lng != null &&
        Number.isFinite(stop.lat) &&
        Number.isFinite(stop.lng),
    )
    .map((stop) => ({ lat: stop.lat as number, lng: stop.lng as number }));
  const startAvailability = getStartAvailability(offer?.depart_at, nowTick);

  const handleStartRide = async () => {
    setError(null);
    if (!startAvailability.canStart) {
      setError(startAvailability.label);
      return;
    }
    // Sürücü başlatınca ilk onaylı rezervasyonun takip ekranı açılır.
    const nextTrip =
      reservations.data?.find((item) => item.status === 'confirmed' || item.status === 'started') ??
      null;
    try {
      await startOffer.mutateAsync(offerId);
      if (nextTrip) {
        router.replace(`/ride/trips/${nextTrip.id}` as never);
      } else {
        router.replace('/ride/trips' as never);
      }
    } catch (cause) {
      setError(
        startRideErrorMessage(
          errorMessage(cause, 'Yolculuk başlatılamadı.'),
          'Yolculuk başlatılamadı.',
        ),
      );
    }
  };

  const openVehicleViewer = (index = 0) => {
    if (!viewerItems.length) {
      return;
    }
    setViewerIndex(index);
    setViewerOpen(true);
  };
  const selfName =
    (session?.user.user_metadata?.full_name as string | undefined) ??
    (session?.user.user_metadata?.first_name as string | undefined) ??
    'Yolcu';

  if (offerQuery.isLoading) {
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']} padded>
        <RideHeader title="Yolculuk" />
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
          <AppText variant="caption" color="textTertiary">
            İlan yükleniyor…
          </AppText>
        </View>
      </Screen>
    );
  }

  if (offerQuery.isError || !offer) {
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']} padded>
        <RideHeader title="Yolculuk" />
        <RideEmptyState
          icon="alert-circle-outline"
          title="İlan açılamadı"
          message={offerQuery.error?.message ?? 'İlan bulunamadı veya erişim yetkin yok.'}
          action={<Button label="Geri dön" variant="secondary" onPress={() => router.back()} />}
        />
      </Screen>
    );
  }

  const pickupOptions = offer.stops
    .filter((stop) => stop.seq < dropoffSeqValue)
    .map((stop) => `${stop.seq}|${stop.label}`);
  const dropoffOptions = offer.stops
    .filter((stop) => stop.seq > pickupSeqValue)
    .map((stop) => `${stop.seq}|${stop.label}`);
  const pickupStop = offer.stops.find((stop) => stop.seq === pickupSeqValue);
  const dropoffStop = offer.stops.find((stop) => stop.seq === dropoffSeqValue);
  const total = offer.price_per_seat_cents * effectiveSeats;
  const occupancy = offer.availability.seats_total - segmentAvailability;
  const isFull = segmentAvailability <= 0;
  const canReserve =
    !isDriver &&
    !myReservation &&
    !isFull &&
    identityApproved &&
    offer.status !== 'cancelled' &&
    offer.status !== 'completed' &&
    offer.status !== 'expired' &&
    acceptedPolicy &&
    !reserve.isPending;

  const toggleSeat = (seat: number) => {
    setSelectedSeats((current) => {
      if (current.includes(seat)) {
        return current.filter((item) => item !== seat);
      }
      if (current.length >= effectiveSeats) {
        return current;
      }
      return [...current, seat];
    });
  };

  const handleReserve = async () => {
    setError(null);
    const idempotencyKey = idempotency.current ?? `${offerId}-${Date.now()}`;
    idempotency.current = idempotencyKey;
    try {
      const result = await reserve.mutateAsync({
        offerId: offer.id,
        seats: effectiveSeats,
        pickupSeq: pickupSeqValue,
        dropoffSeq: dropoffSeqValue,
        paymentMethod: effectivePayment,
        note: note.trim() || null,
        passengers:
          effectiveSeats > 1
            ? [
                { full_name: selfName },
                ...extraNameSlots.map((name) => ({ full_name: name.trim() })),
              ]
            : [],
        seatNumbers:
          effectiveSelectedSeats.length === effectiveSeats ? effectiveSelectedSeats : undefined,
        idempotencyKey,
      });
      router.replace(`/ride/trips/${result.reservation.id}` as never);
    } catch (cause) {
      setError(errorMessage(cause, 'Rezervasyon oluşturulamadı.'));
    }
  };

  const handleJoinWaitlist = async () => {
    setError(null);
    try {
      await joinWaitlist.mutateAsync({
        offerId: offer.id,
        seats: effectiveSeats,
        pickupSeq: pickupSeqValue,
        dropoffSeq: dropoffSeqValue,
      });
    } catch (cause) {
      setError(errorMessage(cause, 'Bekleme listesine katılamadın.'));
    }
  };

  const driverAvatar = mediaPublicUrl('avatar', offer.driver.avatar_path);
  const coverPhoto = vehiclePhotos[0] ?? null;

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} scroll padded>
      <RideHeader
        title={`${offer.origin_city} → ${offer.dest_city}`}
        subtitle={`${formatDate(offer.depart_at)} · ${formatTime(offer.depart_at)}`}
        right={
          <View style={styles.headerRight}>
            <StatusPill status={offer.status} />
            {!offer.is_driver ? (
              <IconButton
                name="flag-outline"
                accessibilityLabel="İlanı bildir"
                variant="surface"
                size={18}
                onPress={() =>
                  openReport({
                    targetType: 'listing',
                    targetId: offer.id,
                    targetUserId: offer.driver.id,
                    targetLabel: `${offer.origin_label} → ${offer.dest_label}`,
                  })
                }
              />
            ) : null}
            {canModerate && !offer.is_driver ? (
              <IconButton
                name="shield-half-outline"
                accessibilityLabel="Moderasyon"
                variant="surface"
                size={18}
                onPress={() =>
                  setModTarget({
                    kind: 'ride_offer',
                    id: offer.id,
                    label: `${offer.origin_label} → ${offer.dest_label}`,
                    ownerId: offer.driver.id,
                    ownerName: `@${offer.driver.username}`,
                  })
                }
              />
            ) : null}
          </View>
        }
      />

      <LinearGradient
        colors={['#2F55D4', '#4169F5', '#8057F4']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.heroCard}
      >
        <View style={styles.heroRoute}>
          <View style={styles.flex}>
            <AppText variant="caption" style={styles.heroLabel}>
              Kalkış
            </AppText>
            <AppText variant="bodyStrong" style={styles.heroText} numberOfLines={2}>
              {offer.origin_label}
            </AppText>
          </View>
          <Ionicons name="arrow-forward" size={18} color="rgba(255,255,255,0.85)" />
          <View style={[styles.flex, styles.heroDest]}>
            <AppText variant="caption" style={styles.heroLabel}>
              Varış
            </AppText>
            <AppText
              variant="bodyStrong"
              style={[styles.heroText, styles.heroDestText]}
              numberOfLines={2}
            >
              {offer.dest_label}
            </AppText>
          </View>
        </View>
        <View style={styles.heroFoot}>
          <View style={styles.heroChip}>
            <Ionicons name="calendar-outline" size={12} color="#FFFFFF" />
            <AppText variant="caption" style={styles.heroText}>
              {formatDate(offer.depart_at)} · {formatTime(offer.depart_at)}
            </AppText>
          </View>
          <View style={styles.flex} />
          <AppText variant="h2" style={styles.heroPrice}>
            {formatMoney(offer.price_per_seat_cents, offer.currency)}
          </AppText>
          <AppText variant="caption" style={styles.heroLabel}>
            / koltuk
          </AppText>
        </View>
      </LinearGradient>

      <View style={styles.viewMeta}>
        <ViewCount type="ride_offer" id={offer.id} initial={rideViewCount} showLabel />
      </View>

      {error ? (
        <View
          style={[
            styles.errorBox,
            { backgroundColor: theme.colors.dangerSoft, borderColor: `${theme.colors.danger}40` },
          ]}
        >
          <Ionicons name="alert-circle" size={15} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={styles.flex}>
            {error}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hata mesajını kapat"
            onPress={() => setError(null)}
            hitSlop={8}
          >
            <Ionicons name="close" size={14} color={theme.colors.danger} />
          </Pressable>
        </View>
      ) : null}

      <RideMapPreview
        origin={{ lat: offer.origin_lat, lng: offer.origin_lng }}
        dest={{ lat: offer.dest_lat, lng: offer.dest_lng }}
        waypoints={mapWaypoints}
        distanceMeters={offer.distance_meters}
        durationMinutes={offer.duration_minutes}
        height={190}
        label={`${offer.origin_label} → ${offer.dest_label}`}
      />

      <Card padding={14} style={styles.driverCard}>
        <View style={styles.driverRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${offer.driver.first_name ?? offer.driver.username} profilini aç`}
            onPress={() =>
              router.push(`/profile/${offer.driver.username}` as never)
            }
            style={({ pressed }) => [styles.driverIdentity, { opacity: pressed ? 0.72 : 1 }]}
          >
            <Avatar
              uri={driverAvatar}
              name={offer.driver.first_name ?? offer.driver.username}
              size={46}
            />
            <View style={styles.flex}>
              <View style={styles.nameRow}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  {offer.driver.first_name ?? offer.driver.username}
                </AppText>
                {offer.driver.identity_verified ? <VerifiedTick size={15} /> : null}
                <LevelBadge level={offer.driver.level} />
              </View>
              <AppText variant="caption" color="textSecondary">
                {offer.driver.completed_trips ?? 0} tamamlanmış yolculuk
                {offer.driver.rating_avg ? ` · ${offer.driver.rating_avg.toFixed(1)} ★` : ''}
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sürücü değerlendirmelerini gör"
                onPress={() => setReviewsOpen(true)}
                hitSlop={4}
                style={({ pressed }) => [styles.reviewsLink, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="star" size={12} color={theme.colors.warning} />
                <AppText variant="caption" color="primary" style={styles.reviewsLinkText}>
                  {offer.driver.review_count
                    ? `${offer.driver.review_count} değerlendirmeyi gör`
                    : 'Değerlendirmeler'}
                </AppText>
                <Ionicons name="chevron-forward" size={11} color={theme.colors.primary} />
              </Pressable>
              {offer.driver.identity_verified ? (
                <View style={styles.verifiedRow}>
                  <VerifiedChip />
                  <AppText variant="caption" color={VERIFIED_BLUE}>
                    · Yola çık
                  </AppText>
                </View>
              ) : null}
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sürücüyle mesajlaş"
            onPress={() =>
              router.navigate({
                pathname: '/chat/new',
                params: { userId: offer.driver.id },
              } as never)
            }
            style={[styles.roundBtn, { backgroundColor: theme.colors.primarySoft }]}
          >
            <Ionicons
              name="chatbubble-ellipses-outline"
              size={18}
              color={theme.colors.primaryDeep}
            />
          </Pressable>
        </View>
        {offer.driver.bio ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={3}>
            {offer.driver.bio}
          </AppText>
        ) : null}
        <View style={styles.vehicleRow}>
          <Pressable
            accessibilityRole="imagebutton"
            accessibilityLabel={
              viewerItems.length
                ? 'Araç fotoğrafını tam ekran aç'
                : 'Araç fotoğrafı yok'
            }
            disabled={!viewerItems.length}
            onPress={() => openVehicleViewer(0)}
            style={({ pressed }) => [
              styles.vehicleThumb,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.primarySoft,
                opacity: pressed ? 0.82 : 1,
              },
            ]}
          >
            {coverPhoto ? (
              <Image
                source={{ uri: coverPhoto }}
                style={styles.vehicleImage}
                contentFit="cover"
                transition={160}
              />
            ) : (
              <View style={styles.photoFallback}>
                <Ionicons name="car-sport" size={20} color={theme.colors.primaryDeep} />
              </View>
            )}
            {viewerItems.length ? (
              <View style={styles.photoBadge}>
                <Ionicons name="expand-outline" size={10} color="#FFFFFF" />
                {viewerItems.length > 1 ? (
                  <AppText variant="caption" style={styles.photoBadgeText}>
                    {viewerItems.length}
                  </AppText>
                ) : null}
              </View>
            ) : null}
          </Pressable>
          <View style={styles.flex}>
            <AppText variant="label">
              {offer.vehicle.make} {offer.vehicle.model} · {offer.vehicle.year}
            </AppText>
            <AppText variant="caption" color="textTertiary">
              {[
                offer.vehicle.color,
                offer.vehicle.fuel_type ? FUEL[offer.vehicle.fuel_type] : null,
                LUGGAGE[offer.luggage] ?? offer.luggage,
              ]
                .filter(Boolean)
                .join(' · ')}
            </AppText>
          </View>
          <Badge label={`${offer.availability.seats_total} koltuk`} tone="neutral" />
        </View>
      </Card>

      <View style={styles.block}>
        <RideSection
          title="Güzergâh"
          subtitle={`${offer.route_mode === 'fixed' ? 'Sabit güzergâh' : 'Esnek güzergâh'} · ${offer.stops.length} durak`}
        >
          <RouteTimeline
            stops={offer.stops}
            pickupSeq={pickupSeqValue}
            dropoffSeq={dropoffSeqValue}
            compact
          />
        </RideSection>
        <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
        <View style={styles.selectGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Biniş noktası seç"
            onPress={() => setPickupOpen(true)}
            style={({ pressed }) => [
              styles.selectRow,
              {
                backgroundColor: theme.colors.inputBackground,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <View style={[styles.selectDot, { backgroundColor: theme.colors.success }]} />
            <View style={styles.flex}>
              <AppText variant="caption" color="textTertiary">
                Biniş
              </AppText>
              <AppText variant="label" numberOfLines={1}>
                {pickupStop?.label ?? 'Seç'}
              </AppText>
            </View>
            <Ionicons name="chevron-down" size={16} color={theme.colors.textTertiary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="İniş noktası seç"
            onPress={() => setDropoffOpen(true)}
            style={({ pressed }) => [
              styles.selectRow,
              {
                backgroundColor: theme.colors.inputBackground,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <View style={[styles.selectDot, { backgroundColor: theme.colors.primary }]} />
            <View style={styles.flex}>
              <AppText variant="caption" color="textTertiary">
                İniş
              </AppText>
              <AppText variant="label" numberOfLines={1}>
                {dropoffStop?.label ?? 'Seç'}
              </AppText>
            </View>
            <Ionicons name="chevron-down" size={16} color={theme.colors.textTertiary} />
          </Pressable>
        </View>
        <AppText variant="caption" color="textTertiary">
          Bu bölümde {segmentAvailability} koltuk uygun. Koltuklar yalnızca seçtiğin bölüm için
          tutulur; başka bölümlerdeki boş koltuklar diğer yolculara açık kalır.
        </AppText>
      </View>

      <View style={styles.block}>
        <RideSection title="Tercihler" subtitle={offer.notes ?? undefined}>
          <PreferenceChips preferences={offer.preferences} />
        </RideSection>
        <View style={styles.metaGrid}>
          <View style={[styles.metaItem, { backgroundColor: theme.colors.surfaceMuted }]}>
            <Ionicons name="time-outline" size={15} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="textSecondary">
              {offer.duration_minutes
                ? formatDuration(offer.duration_minutes)
                : 'Süre hesaplanmadı'}
            </AppText>
          </View>
          <View style={[styles.metaItem, { backgroundColor: theme.colors.surfaceMuted }]}>
            <Ionicons name="calendar-outline" size={15} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="textSecondary">
              {offer.mode === 'instant' ? 'Anlık yolculuk' : 'Planlı yolculuk'}
            </AppText>
          </View>
          <View style={[styles.metaItem, { backgroundColor: theme.colors.surfaceMuted }]}>
            <Ionicons name="hand-left-outline" size={15} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="textSecondary">
              {offer.booking_mode === 'auto' ? 'Otomatik onay' : 'Sürücü onayı'}
            </AppText>
          </View>
        </View>
      </View>

      {isDriver ? (
        <View style={styles.block}>
          <RideSection
            title="İlan yönetimi"
            subtitle="Sürücü olarak bu ilanın rezervasyonlarını yönet."
          >
            <View style={styles.statsRow}>
              <View style={[styles.stat, { backgroundColor: theme.colors.surfaceMuted }]}>
                <AppText variant="h3">{occupancy}</AppText>
                <AppText variant="caption" color="textTertiary">
                  Dolu koltuk
                </AppText>
              </View>
              <View style={[styles.stat, { backgroundColor: theme.colors.surfaceMuted }]}>
                <AppText variant="h3">{reservations.data?.length ?? 0}</AppText>
                <AppText variant="caption" color="textTertiary">
                  Rezervasyon
                </AppText>
              </View>
              <View style={[styles.stat, { backgroundColor: theme.colors.surfaceMuted }]}>
                <AppText variant="h3">{formatMoney(total, offer.currency)}</AppText>
                <AppText variant="caption" color="textTertiary">
                  Bölüm bedeli
                </AppText>
              </View>
            </View>
            {(reservations.data ?? []).slice(0, 6).map((reservation) => (
              <Pressable
                key={reservation.id}
                onPress={() => router.navigate(`/ride/trips/${reservation.id}` as never)}
                style={[styles.reservationRow, { borderColor: theme.colors.border }]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${reservation.passenger_first_name ?? reservation.passenger_username} profilini aç`}
                  onPress={(event) => {
                    event.stopPropagation();
                    router.push(
                      `/profile/${reservation.passenger_username}` as never,
                    );
                  }}
                  style={styles.reservationIdentity}
                >
                  <Avatar
                    uri={mediaPublicUrl('avatar', reservation.passenger_avatar_path)}
                    name={reservation.passenger_first_name ?? reservation.passenger_username}
                    size={34}
                  />
                  <View style={styles.flex}>
                    <View style={styles.nameRow}>
                      <AppText variant="label" numberOfLines={1}>
                        {reservation.passenger_first_name ?? reservation.passenger_username}
                      </AppText>
                      {reservation.passenger_identity_verified ? <VerifiedTick size={13} /> : null}
                    </View>
                    <AppText variant="caption" color="textTertiary">
                      {reservation.seats} koltuk · {reservation.pickup_label} →{' '}
                      {reservation.dropoff_label}
                    </AppText>
                  </View>
                </Pressable>
                <StatusPill status={reservation.status} />
              </Pressable>
            ))}
            <View style={styles.actionRow}>
              {offer.status === 'published' || offer.status === 'full' ? (
                <Button
                  label={
                    startAvailability.canStart
                      ? 'Yolculuğu başlat'
                      : `Yolculuğu başlat · ${startAvailability.minutesUntilOpen} dk`
                  }
                  leftIcon={<Ionicons name="play" size={16} color="#FFFFFF" />}
                  loading={startOffer.isPending}
                  disabled={!startAvailability.canStart}
                  onPress={() => void handleStartRide()}
                  style={styles.flex}
                />
              ) : null}
              {offer.status === 'started' ? (
                <Button
                  label="Yolculuğu tamamla"
                  loading={completeOffer.isPending}
                  onPress={() =>
                    completeOffer.mutate(offer.id, {
                      onError: (cause) =>
                        setError(errorMessage(cause, 'Yolculuk tamamlanamadı.')),
                    })
                  }
                  style={styles.flex}
                />
              ) : null}
              <Button
                label="İlanı iptal et"
                variant="outline"
                onPress={() =>
                  router.navigate({
                    pathname: '/ride/offers/manage',
                    params: { id: offer.id },
                  } as never)
                }
                style={styles.flex}
              />
            </View>
            {offer.status === 'published' || offer.status === 'full' ? (
              <AppText variant="caption" color="textTertiary">
                {startAvailability.canStart
                  ? 'Yolculuk kalkıştan 30 dakika önce başlatılabilir. Başlatınca yolculara bildirim gider ve canlı takip açılır.'
                  : startAvailability.label}
              </AppText>
            ) : null}
            {offer.status === 'started' ? (
              <AppText variant="caption" color="textSecondary">
                Yolculuk başladı. Canlı konum paylaşımını ve biniş doğrulamalarını yolculuk
                ekranından yönetebilirsin.
              </AppText>
            ) : null}
          </RideSection>
        </View>
      ) : myReservation ? (
        <View style={styles.block}>
          <RideSection title="Rezervasyonun" subtitle="Bu ilanda zaten bir rezervasyonun var.">
            <View style={styles.inlineRow}>
              <StatusPill status={myReservation.status ?? 'requested'} />
              <View style={styles.flex} />
              <Button
                label="Yolculuğa git"
                size="sm"
                variant="secondary"
                fullWidth={false}
                onPress={() => router.navigate(`/ride/trips/${myReservation.id}` as never)}
              />
            </View>
            {myReservation.status === 'requested' ||
            myReservation.status === 'awaiting_approval' ? (
              <Button
                label="Talebi iptal et"
                variant="outline"
                loading={cancel.isPending}
                onPress={() =>
                  cancel.mutate(
                    { reservationId: myReservation.id, reason: 'Yolcu talebi iptal etti' },
                    { onError: (cause) => setError(cause.message) },
                  )
                }
              />
            ) : null}
          </RideSection>
        </View>
      ) : (
        <View style={styles.block}>
          <RideSection
            title="Koltuk seç"
            subtitle={`En fazla ${Math.max(segmentAvailability, 1)} koltuk · seçmezsen sistem atar`}
          >
            <SeatMap
              availability={offer.availability}
              fromSeq={pickupSeqValue}
              toSeq={dropoffSeqValue}
              selected={effectiveSelectedSeats}
              onToggle={toggleSeat}
              maxSeats={Math.max(segmentAvailability, 1)}
            />
            <View style={styles.counterRow}>
              <AppText variant="body" color="textSecondary">
                Yolcu sayısı
              </AppText>
              <View style={styles.counter}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Yolcu sayısını azalt"
                  disabled={effectiveSeats <= 1}
                  onPress={() => setSeats((value) => Math.max(1, value - 1))}
                  style={[styles.stepBtn, { borderColor: theme.colors.border }]}
                >
                  <Ionicons name="remove" size={16} color={theme.colors.text} />
                </Pressable>
                <AppText variant="h3">{effectiveSeats}</AppText>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Yolcu sayısını artır"
                  disabled={effectiveSeats >= Math.min(8, segmentAvailability)}
                  onPress={() => setSeats((value) => Math.min(8, segmentAvailability, value + 1))}
                  style={[styles.stepBtn, { borderColor: theme.colors.border }]}
                >
                  <Ionicons name="add" size={16} color={theme.colors.text} />
                </Pressable>
              </View>
            </View>
            {effectiveSeats > 1 ? (
              <View style={styles.group}>
                <AppText variant="label" color="textSecondary">
                  Grup yolcuları
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  İlk yolcu sensin. Diğer yolcuların adını gir; her kişi için ayrı koltuk ve
                  doğrulama kaydı oluşur.
                </AppText>
                {extraNameSlots.map((name, index) => (
                  <TextInput
                    key={index}
                    value={name}
                    onChangeText={(value) =>
                      setExtraNames((current) => {
                        const next = [...current];
                        while (next.length <= index) {
                          next.push('');
                        }
                        next[index] = value;
                        return next;
                      })
                    }
                    placeholder={`${index + 2}. yolcu adı soyadı`}
                    placeholderTextColor={theme.colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        color: theme.colors.text,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.inputBackground,
                      },
                    ]}
                  />
                ))}
              </View>
            ) : null}
          </RideSection>
        </View>
      )}

      {!isDriver ? (
        <View style={styles.block}>
          <RideSection title="Yolculuk koşulları" subtitle={`Sürüm ${offer.policy_version}`}>
            {offer.policy.items.map((item) => (
              <View key={item} style={styles.policyRow}>
                <Ionicons
                  name="checkmark-circle"
                  size={14}
                  color={theme.colors.success}
                  style={styles.policyIcon}
                />
                <AppText variant="caption" color="textSecondary" style={styles.flex}>
                  {item}
                </AppText>
              </View>
            ))}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: acceptedPolicy }}
              onPress={() => setAcceptedPolicy((value) => !value)}
              style={styles.checkRow}
            >
              <View
                style={[
                  styles.checkbox,
                  {
                    borderColor: acceptedPolicy ? theme.colors.primary : theme.colors.borderStrong,
                    backgroundColor: acceptedPolicy ? theme.colors.primary : 'transparent',
                  },
                ]}
              >
                {acceptedPolicy ? <Ionicons name="checkmark" size={12} color="#FFFFFF" /> : null}
              </View>
              <AppText variant="caption" color="textSecondary" style={styles.flex}>
                Yolculuk koşullarını, iptal ve iade kurallarını okudum; rezervasyon sırasında koşul
                sürümü ve kabul zamanım kaydedilecek.
              </AppText>
            </Pressable>
          </RideSection>
        </View>
      ) : null}

      {!isDriver ? (
        <View style={styles.block}>
          <RideSection title="Ödeme" subtitle="Kart verisi uygulama veritabanında saklanmaz.">
            <View style={styles.payRow}>
              {(paymentsOn ? (['cash', 'card'] as const) : (['cash'] as const)).map((method) => {
                const disabled = method === 'card' && !cardEnabled;
                const active = effectivePayment === method;
                return (
                  <Pressable
                    key={method}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active, disabled }}
                    disabled={disabled}
                    onPress={() => setPayment(method)}
                    style={[
                      styles.payOption,
                      {
                        borderColor: active ? theme.colors.primary : theme.colors.border,
                        backgroundColor: active
                          ? theme.colors.primarySoft
                          : theme.colors.surfaceMuted,
                        opacity: disabled ? 0.55 : 1,
                      },
                    ]}
                  >
                    <Ionicons
                      name={method === 'cash' ? 'cash-outline' : 'card-outline'}
                      size={18}
                      color={active ? theme.colors.primaryDeep : theme.colors.textSecondary}
                    />
                    <View style={styles.flex}>
                      <AppText variant="label">
                        {method === 'cash' ? 'Yolculukta ödeme' : 'Kartla ödeme'}
                      </AppText>
                      <AppText variant="caption" color="textTertiary">
                        {method === 'cash'
                          ? 'Sürücüye yolculuk sırasında öde'
                          : cardEnabled
                            ? 'Güvenli sağlayıcı üzerinden'
                            : 'Ödeme sağlayıcısı yetkisi tamamlanmadan kapalı'}
                      </AppText>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Sürücüye not (isteğe bağlı)"
              placeholderTextColor={theme.colors.textTertiary}
              multiline
              style={[
                styles.input,
                styles.noteInput,
                {
                  color: theme.colors.text,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.inputBackground,
                },
              ]}
            />
            <View style={styles.totalRow}>
              <View>
                <AppText variant="caption" color="textTertiary">
                  {effectiveSeats} koltuk ×{' '}
                  {formatMoney(offer.price_per_seat_cents, offer.currency)}
                </AppText>
                <AppText variant="h2">{formatMoney(total, offer.currency)}</AppText>
              </View>
              <Badge label={effectivePayment === 'cash' ? 'Yolculukta ödeme' : 'Kartla'} tone="primary" />
            </View>
            {error ? (
              <AppText variant="caption" color="danger">
                {error}
              </AppText>
            ) : null}
            {isFull ? (
              offer.waitlist ? (
                <View style={styles.stack}>
                  <AppText variant="caption" color="textSecondary">
                    Bekleme listesindesin
                    {offer.waitlist.status === 'offered'
                      ? ' · koltuk teklifi hazır'
                      : ` · sıra ${offer.waitlist.position}`}
                    .
                  </AppText>
                  {waitlistOffer ? (
                    <Button
                      label="Koltuk teklifini kabul et"
                      loading={acceptWaitlist.isPending}
                      onPress={() => {
                        if (!waitlistOffer) {
                          return;
                        }
                        acceptWaitlist.mutate(waitlistOffer.id, {
                          onSuccess: (result) => {
                            if (result.reservation) {
                              router.replace(`/ride/trips/${result.reservation.id}` as never);
                            }
                          },
                          onError: (cause) => setError(cause.message),
                        });
                      }}
                    />
                  ) : (
                    <Button
                      label="Bekleme listesinden çık"
                      variant="outline"
                      loading={leaveWaitlist.isPending}
                      onPress={() =>
                        leaveWaitlist.mutate(offer.id, {
                          onError: (cause) => setError(cause.message),
                        })
                      }
                    />
                  )}
                </View>
              ) : (
                <Button
                  label="Bekleme listesine katıl"
                  loading={joinWaitlist.isPending}
                  onPress={() => void handleJoinWaitlist()}
                />
              )
            ) : (
              <Button
                label={
                  !identityApproved
                    ? 'Kimlik doğrulaması gerekli'
                    : offer.booking_mode === 'auto'
                      ? `Rezervasyonu tamamla · ${formatMoney(total, offer.currency)}`
                      : `Talep gönder · ${formatMoney(total, offer.currency)}`
                }
                loading={reserve.isPending}
                disabled={!canReserve}
                onPress={() => void handleReserve()}
              />
            )}
            {!identityApproved ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.navigate('/ride/verification' as never)}
                style={[styles.warningBox, { backgroundColor: theme.colors.warningSoft }]}
              >
                <Ionicons name="shield-outline" size={16} color={theme.colors.warning} />
                <AppText variant="caption" color="textSecondary" style={styles.flex}>
                  Rezervasyon için kimlik doğrulaması zorunlu. Doğrulaman onaylanmadan talep
                  gönderemezsin.
                </AppText>
                <Ionicons name="chevron-forward" size={15} color={theme.colors.textTertiary} />
              </Pressable>
            ) : null}
          </RideSection>
        </View>
      ) : null}

      <SelectSheet
        visible={pickupOpen}
        title="Biniş noktası"
        options={pickupOptions}
        value={pickupStop ? `${pickupStop.seq}|${pickupStop.label}` : null}
        onClose={() => setPickupOpen(false)}
        onSelect={(value) => {
          const seq = Number(value.split('|')[0]);
          setPickupSeq(seq);
          if (dropoffSeqValue <= seq) {
            setDropoffSeq(maxSeq > seq ? maxSeq : null);
          }
          setSelectedSeats([]);
          setPickupOpen(false);
        }}
      />
      <SelectSheet
        visible={dropoffOpen}
        title="İniş noktası"
        options={dropoffOptions}
        value={dropoffStop ? `${dropoffStop.seq}|${dropoffStop.label}` : null}
        onClose={() => setDropoffOpen(false)}
        onSelect={(value) => {
          setDropoffSeq(Number(value.split('|')[0]));
          setSelectedSeats([]);
          setDropoffOpen(false);
        }}
      />

      {viewerOpen && viewerItems.length ? (
        <MarketMediaViewer
          visible
          items={viewerItems}
          initialIndex={viewerIndex}
          onClose={() => setViewerOpen(false)}
          onIndexChange={setViewerIndex}
        />
      ) : null}

      <RideReviewsSheet
        userId={offer.driver.id}
        subjectName={offer.driver.first_name ?? offer.driver.username}
        visible={reviewsOpen}
        onClose={() => setReviewsOpen(false)}
      />
      <ModerationSheet target={modTarget} onClose={() => setModTarget(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heroCard: {
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  heroRoute: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroDest: { alignItems: 'flex-end' },
  heroDestText: { textAlign: 'right' },
  heroFoot: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  heroText: { color: '#FFFFFF' },
  heroLabel: { color: 'rgba(255,255,255,0.72)' },
  heroPrice: { color: '#FFFFFF' },
  viewMeta: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  stack: { gap: 8 },
  center: { paddingVertical: 60, alignItems: 'center', gap: 8 },
  driverCard: { gap: 10 },
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  driverIdentity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  verifiedRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 1 },
  reviewsLink: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  reviewsLinkText: { fontWeight: '600' },
  roundBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vehicleRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  vehicleThumb: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  vehicleImage: { width: '100%', height: '100%' },
  photoFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  photoBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(4,8,18,0.56)',
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  photoBadgeText: { color: '#FFFFFF', fontSize: 9 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  block: { gap: 12 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 2 },
  selectGroup: { gap: 8 },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  selectDot: { width: 9, height: 9, borderRadius: 5 },
  metaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
  },
  statsRow: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, borderRadius: 12, padding: 10, gap: 2 },
  reservationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  reservationIdentity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9, minWidth: 0 },
  actionRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  counterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  counter: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  group: { gap: 7 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  noteInput: { minHeight: 62, textAlignVertical: 'top' },
  policyRow: { flexDirection: 'row', gap: 7, alignItems: 'flex-start' },
  policyIcon: { marginTop: 1 },
  checkRow: { flexDirection: 'row', gap: 9, alignItems: 'flex-start', paddingTop: 2 },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  payRow: { flexDirection: 'row', gap: 9 },
  payOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 12,
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
});
