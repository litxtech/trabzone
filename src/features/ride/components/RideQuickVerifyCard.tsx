import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Card, TextField } from '@/components/ui';
import { errorMessage } from '@/services/errors';
import { useTheme } from '@/theme/ThemeProvider';
import {
  useSubmitVerification,
} from '@/features/ride/hooks/use-ride';
import { uploadRideDocument } from '@/features/ride/services/ride-service';
import type { VerificationKind } from '@/features/ride/types';
import {
  formatTrDateInput,
  fullName,
  isValidTckn,
  trDateToIso,
} from '@/features/ride/utils/identity';
import {
  loadImagePicker,
  NEEDS_DEV_BUILD,
  type PickedDocument,
} from '@/features/ride/utils/native';

const GENDERS = [
  { key: 'female', label: 'Kadın' },
  { key: 'male', label: 'Erkek' },
  { key: 'private', label: 'Belirtmek istemiyorum' },
] as const;

const DRIVING_YEARS = ['0-1 yıl', '1-3 yıl', '3-5 yıl', '5-10 yıl', '10+ yıl'] as const;

type DocKind = 'kimlik' | 'ehliyet';

type SlotKey = 'front' | 'back' | 'selfieRight' | 'selfieLeft';

const SLOTS: { key: SlotKey; title: string; hint: string; icon: string; selfie: boolean }[] = [
  { key: 'front', title: 'Belge ön', hint: 'Kimlik/ehliyet ön yüz', icon: 'card-outline', selfie: false },
  { key: 'back', title: 'Belge arka', hint: 'Arka yüz', icon: 'card', selfie: false },
  { key: 'selfieRight', title: 'Selfie · sağ', hint: 'Yüzün sağa dönük', icon: 'person-outline', selfie: true },
  { key: 'selfieLeft', title: 'Selfie · sol', hint: 'Yüzün sola dönük', icon: 'person', selfie: true },
];

type Props = {
  /** Gönderim başarılı olunca çağrılır (örn. ekranı tazelemek için). */
  onDone?: () => void;
};

/**
 * Yolculuk paylaşımı öncesi kullanıcıyı uğraştırmayan tek adımlık hızlı
 * doğrulama kartı: kimlik bilgileri + ön/arka belge + sağ/sol selfie.
 * Kayıt `ride_verification_submit` ile `pending` durumuna düşer; ek belge
 * yolları `meta` içinde saklanır.
 */
export function RideQuickVerifyCard({ onDone }: Props) {
  const { theme } = useTheme();
  const submit = useSubmitVerification();

  const [docKind, setDocKind] = useState<DocKind>('kimlik');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [tcNo, setTcNo] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [city, setCity] = useState('Trabzon');
  const [licenseNo, setLicenseNo] = useState('');
  const [gender, setGender] = useState<string | null>(null);
  const [drivingYears, setDrivingYears] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Partial<Record<SlotKey, PickedDocument>>>({});
  const [pickBusy, setPickBusy] = useState<SlotKey | null>(null);
  const [uploadStep, setUploadStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const missingSlots = useMemo(() => SLOTS.filter((slot) => !photos[slot.key]), [photos]);

  const pickPhoto = async (slot: (typeof SLOTS)[number]) => {
    setError(null);
    setPickBusy(slot.key);
    try {
      const picker = await loadImagePicker();
      if (!picker) {
        setError(NEEDS_DEV_BUILD);
        return;
      }
      let asset: { uri: string; fileName?: string | null; mimeType?: string | null; fileSize?: number | null } | null = null;
      const permission = await picker.requestCameraPermissionsAsync();
      if (permission.granted) {
        const shot = await picker.launchCameraAsync({
          quality: 0.8,
          allowsEditing: slot.selfie,
          cameraType: slot.selfie
            ? picker.CameraType.front
            : picker.CameraType.back,
        });
        if (shot.canceled) return;
        asset = shot.assets?.[0] ?? null;
      } else {
        const picked = await picker.launchImageLibraryAsync({ quality: 0.85 });
        if (picked.canceled) return;
        asset = picked.assets?.[0] ?? null;
      }
      if (!asset) return;
      const name = asset.fileName || `${slot.key}.jpg`;
      setPhotos((current) => ({
        ...current,
        [slot.key]: {
          uri: asset!.uri,
          name,
          mime: asset!.mimeType ?? 'image/jpeg',
          size: asset!.fileSize ?? null,
        },
      }));
    } catch {
      setError('Fotoğraf alınamadı. Tekrar dene.');
    } finally {
      setPickBusy(null);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    const trimmedFirst = firstName.trim();
    const trimmedLast = lastName.trim();
    const trimmedTc = tcNo.replace(/\D/g, '');
    const isoBirth = trDateToIso(birthDate.trim());
    if (!trimmedFirst || !trimmedLast) {
      setError('Ad ve soyadını yaz.');
      return;
    }
    if (!isValidTckn(trimmedTc)) {
      setError('T.C. kimlik numarası 11 haneli ve geçerli olmalı.');
      return;
    }
    if (!isoBirth) {
      setError('Doğum tarihini GG.AA.YYYY biçiminde yaz.');
      return;
    }
    if (!city.trim()) {
      setError('Şehrini yaz.');
      return;
    }
    if (!gender) {
      setError('Cinsiyet seçimi yap.');
      return;
    }
    if (!drivingYears) {
      setError('Kaç yıldır şoför olduğunu seç.');
      return;
    }
    if (missingSlots.length > 0) {
      setError(`Eksik fotoğraf: ${missingSlots.map((s) => s.title).join(', ')}.`);
      return;
    }
    try {
      const paths: Partial<Record<SlotKey, string>> = {};
      const entries = SLOTS.filter((slot) => photos[slot.key]);
      for (let i = 0; i < entries.length; i += 1) {
        const slot = entries[i]!;
        const doc = photos[slot.key]!;
        setUploadStep(`Fotoğraf yükleniyor ${i + 1}/${entries.length} · ${slot.title}`);
        const uploaded = await uploadRideDocument({
          uri: doc.uri,
          name: `${slot.key}-${doc.name}`,
          mime: doc.mime,
          size: doc.size ?? undefined,
        });
        if (!uploaded.ok) {
          setError(errorMessage(uploaded.error, 'Fotoğraf yüklenemedi. Tekrar dene.'));
          return;
        }
        paths[slot.key] = uploaded.data.path;
      }
      setUploadStep('Doğrulama gönderiliyor…');
      const kind: VerificationKind = docKind === 'ehliyet' ? 'driver_license' : 'identity';
      await submit.mutateAsync({
        kind,
        documentPath: paths.front!,
        meta: {
          document_no: trimmedTc,
          first_name: trimmedFirst,
          last_name: trimmedLast,
          full_name: fullName(trimmedFirst, trimmedLast),
          birth_date: isoBirth,
          city: city.trim(),
          gender,
          driving_years: drivingYears,
          license_no: licenseNo.trim() || null,
          document_name:
            docKind === 'ehliyet' ? 'Ehliyet + selfie (hızlı doğrulama)' : 'Kimlik + selfie (hızlı doğrulama)',
          doc_back_path: paths.back ?? null,
          selfie_right_path: paths.selfieRight ?? null,
          selfie_left_path: paths.selfieLeft ?? null,
        },
      });
      onDone?.();
    } catch (err) {
      setError(errorMessage(err, 'Doğrulama gönderilemedi. Tekrar dene.'));
    } finally {
      setUploadStep(null);
    }
  };

  const busy = submit.isPending || uploadStep !== null;

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={[styles.headIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="shield-checkmark" size={22} color={theme.colors.primary} />
        </View>
        <View style={styles.headText}>
          <AppText variant="title">
            Hızlı sürücü doğrulaması
          </AppText>
          <AppText variant="caption" color="textSecondary">
            Tek adım · yaklaşık 1 dakika · onay sonrası ilanın anında yayınlanır
          </AppText>
        </View>
      </View>

      <View style={styles.chips}>
        {(['kimlik', 'ehliyet'] as DocKind[]).map((key) => (
          <Pressable
            key={key}
            onPress={() => setDocKind(key)}
            style={[
              styles.chip,
              {
                borderColor: docKind === key ? theme.colors.primary : theme.colors.divider,
                backgroundColor: docKind === key ? theme.colors.primarySoft : theme.colors.surface,
              },
            ]}
          >
            <Ionicons
              name={key === 'kimlik' ? 'id-card-outline' : 'car-outline'}
              size={15}
              color={docKind === key ? theme.colors.primary : theme.colors.textTertiary}
            />
            <AppText
              variant="caption"
              color={docKind === key ? 'primary' : 'textSecondary'}
            >
              {key === 'kimlik' ? 'Kimlik' : 'Ehliyet'}
            </AppText>
          </Pressable>
        ))}
      </View>

      <View style={styles.row}>
        <TextField
          label="Ad"
          value={firstName}
          onChangeText={setFirstName}
          containerStyle={styles.flex}
          autoCapitalize="words"
        />
        <TextField
          label="Soyad"
          value={lastName}
          onChangeText={setLastName}
          containerStyle={styles.flex}
          autoCapitalize="words"
        />
      </View>
      <TextField
        label="T.C. kimlik no"
        value={tcNo}
        onChangeText={(value) => setTcNo(value.replace(/\D/g, '').slice(0, 11))}
        keyboardType="number-pad"
        maxLength={11}
      />
      <View style={styles.row}>
        <TextField
          label="Doğum tarihi"
          value={birthDate}
          onChangeText={(value) => setBirthDate(formatTrDateInput(value))}
          placeholder="GG.AA.YYYY"
          keyboardType="number-pad"
          containerStyle={styles.flex}
        />
        <TextField
          label="Şehir"
          value={city}
          onChangeText={setCity}
          containerStyle={styles.flex}
          autoCapitalize="words"
        />
      </View>
      {docKind === 'ehliyet' ? (
        <TextField
          label="Ehliyet no (isteğe bağlı)"
          value={licenseNo}
          onChangeText={setLicenseNo}
          autoCapitalize="characters"
        />
      ) : null}

      <AppText variant="caption" color="textSecondary" style={styles.groupLabel}>
        Cinsiyet
      </AppText>
      <View style={styles.chips}>
        {GENDERS.map((item) => (
          <Pressable
            key={item.key}
            onPress={() => setGender(item.key)}
            style={[
              styles.chip,
              {
                borderColor: gender === item.key ? theme.colors.primary : theme.colors.divider,
                backgroundColor: gender === item.key ? theme.colors.primarySoft : theme.colors.surface,
              },
            ]}
          >
            <AppText
              variant="caption"
              color={gender === item.key ? 'primary' : 'textSecondary'}
            >
              {item.label}
            </AppText>
          </Pressable>
        ))}
      </View>

      <AppText variant="caption" color="textSecondary" style={styles.groupLabel}>
        Kaç yıldır şoförsün?
      </AppText>
      <View style={styles.chips}>
        {DRIVING_YEARS.map((item) => (
          <Pressable
            key={item}
            onPress={() => setDrivingYears(item)}
            style={[
              styles.chip,
              {
                borderColor: drivingYears === item ? theme.colors.primary : theme.colors.divider,
                backgroundColor:
                  drivingYears === item ? theme.colors.primarySoft : theme.colors.surface,
              },
            ]}
          >
            <AppText
              variant="caption"
              color={drivingYears === item ? 'primary' : 'textSecondary'}
            >
              {item}
            </AppText>
          </Pressable>
        ))}
      </View>

      <AppText variant="caption" color="textSecondary" style={styles.groupLabel}>
        Fotoğraflar · 4 kare
      </AppText>
      <View style={styles.photoGrid}>
        {SLOTS.map((slot) => {
          const photo = photos[slot.key];
          return (
            <Pressable
              key={slot.key}
              onPress={() => void pickPhoto(slot)}
              disabled={pickBusy !== null || busy}
              style={[
                styles.photoTile,
                {
                  borderColor: photo ? theme.colors.success : theme.colors.divider,
                  backgroundColor: theme.colors.surface,
                },
              ]}
            >
              {photo ? (
                <>
                  <Image source={{ uri: photo.uri }} style={styles.photoPreview} contentFit="cover" />
                  <View style={[styles.photoBadge, { backgroundColor: theme.colors.success }]}>
                    <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                  </View>
                </>
              ) : (
                <View style={styles.photoEmpty}>
                  <Ionicons
                    name={pickBusy === slot.key ? 'hourglass-outline' : (slot.icon as never)}
                    size={22}
                    color={theme.colors.primary}
                  />
                  <AppText variant="label" style={styles.photoTitle}>
                    {slot.title}
                  </AppText>
                  <AppText variant="overline" color="textSecondary" numberOfLines={1}>
                    {slot.hint}
                  </AppText>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>

      {error ? (
        <AppText variant="caption" color="danger" style={styles.error}>
          {error}
        </AppText>
      ) : null}
      {uploadStep ? (
        <AppText variant="caption" color="textSecondary" style={styles.error}>
          {uploadStep}
        </AppText>
      ) : null}
      <Button
        label="Doğrulamayı gönder"
        leftIcon={<Ionicons name="paper-plane-outline" size={17} color="#FFFFFF" />}
        loading={busy}
        onPress={() => void handleSubmit()}
      />
      <AppText variant="overline" color="textSecondary" style={styles.privacy}>
        Fotoğrafların yalnızca doğrulama ekibi görür; kimliğin diğer kullanıcılarla paylaşılmaz.
      </AppText>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 16 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headText: { flex: 1, gap: 2 },
  row: { flexDirection: 'row', gap: 10 },
  flex: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  groupLabel: { marginTop: 2 },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoTile: {
    width: '47.5%',
    aspectRatio: 1.45,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    overflow: 'hidden',
  },
  photoEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, padding: 8 },
  photoTitle: { marginTop: 2 },
  photoPreview: { flex: 1 },
  photoBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  error: { marginTop: 2 },
  privacy: { textAlign: 'center' },
});
