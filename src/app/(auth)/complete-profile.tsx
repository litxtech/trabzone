import Ionicons from '@expo/vector-icons/Ionicons';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@/utils/router';
import { useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, SelectSheet, Skeleton, TextField } from '@/components/ui';
import { AuthScreen } from '@/features/auth/components/AuthScreen';
import { FormError } from '@/features/auth/components/FormError';
import { UsernameStatusIcon } from '@/features/auth/components/UsernameStatusIcon';
import {
  USERNAME_HINT,
  USERNAME_HINT_TONE,
  ensureUsernameAvailable,
  useUsernameAvailability,
} from '@/features/auth/hooks/use-username-availability';
import {
  completeProfileSchema,
  type CompleteProfileValues,
} from '@/features/auth/validators';
import { fetchPendingAcceptances } from '@/features/legal/services/legal-service';
import { PROVINCES } from '@/features/profile/constants/regions';
import {
  completeRegistration,
  fetchMyGender,
  fetchMyProfile,
  updateMyGender,
  updateMyProfile,
  type ProfileGender,
} from '@/features/profile/services/profile-service';
import { fetchSafetyState, setBirthDate } from '@/features/safety/services/safety-service';
import { getSignUpMetadata, updatePassword } from '@/services/supabase/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { birthDateToInput, formatBirthDateInput, inputToBirthDate } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import type { Result } from '@/utils/result';

const GENDER_OPTIONS: { value: ProfileGender; label: string }[] = [
  { value: 'female', label: 'Kadın' },
  { value: 'male', label: 'Erkek' },
  { value: 'other', label: 'Diğer' },
  { value: 'undisclosed', label: 'Belirtmek istemiyorum' },
];

const genderLabel = (gender: ProfileGender | null) =>
  GENDER_OPTIONS.find((option) => option.value === gender)?.label ?? null;

export default function CompleteProfileScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme } = useTheme();
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Profilde kayıtlı ad: kendi kullanıcı adı "alınmış" görünmemeli.
  const [savedUsername, setSavedUsername] = useState<string | null>(null);
  // Kullanıcı adı yalnızca boş ya da sağlayıcının ürettiği 'u_' yer tutucusu
  // ise sorulur; gerçek bir ad zaten kayıtlıysa alan gösterilmez.
  const [needsUsername, setNeedsUsername] = useState(true);
  // Hesabın e-postası: Apple/Google girişinde otomatik doldurulur, düzenlenemez.
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [emailIsAppleRelay, setEmailIsAppleRelay] = useState(false);
  // Hesapta e-posta/şifre kimliği varsa şifre alanı gösterilmez.
  const [hasPassword, setHasPassword] = useState(true);
  // Kayıt tamamlanıp isteğe bağlı yazımlardan biri hata verirse ekran açık
  // kalır; tekrar denemede `complete_registration` yeniden çağrılmaz.
  const [registered, setRegistered] = useState(false);
  const [genderOpen, setGenderOpen] = useState(false);
  const [cityOpen, setCityOpen] = useState(false);

  const { control, handleSubmit, reset, setValue, formState } =
    useForm<CompleteProfileValues>({
      resolver: zodResolver(completeProfileSchema),
      defaultValues: {
        username: '',
        firstName: '',
        lastName: '',
        password: '',
        passwordConfirm: '',
        birthDate: '',
        gender: null,
        city: null,
        district: '',
      },
      mode: 'onBlur',
    });

  useEffect(() => {
    let cancelled = false;

    Promise.all([
      fetchMyProfile(),
      getSignUpMetadata(),
      fetchMyGender(),
      fetchSafetyState(),
    ]).then(([result, metadata, genderResult, safetyResult]) => {
      if (cancelled) {
        return;
      }

      if (result.ok && result.data?.onboarding_completed) {
        router.replace('/feed');
        return;
      }

      const profile = result.ok ? result.data : null;
      const savedUsername = profile?.username ?? '';
      const username = savedUsername.startsWith('u_')
        ? (metadata.suggestedUsername ?? '')
        : savedUsername;
      const firstName =
        metadata.firstName ??
        (profile?.first_name && profile.first_name !== 'Trabzone' ? profile.first_name : '');
      const lastName =
        metadata.lastName ??
        (profile?.last_name && profile.last_name !== 'Üyesi' ? profile.last_name : '');
      const savedBirthDate =
        safetyResult.ok && safetyResult.data.birth_date
          ? birthDateToInput(safetyResult.data.birth_date)
          : '';

      reset({
        username,
        firstName,
        lastName,
        password: '',
        passwordConfirm: '',
        birthDate: savedBirthDate,
        gender: genderResult.ok ? genderResult.data.gender : null,
        city: profile?.city ?? null,
        district: profile?.district ?? '',
      });
      setSavedUsername(profile?.username ?? null);
      setNeedsUsername(!savedUsername || savedUsername.startsWith('u_'));
      setAccountEmail(metadata.email);
      setEmailIsAppleRelay(metadata.emailIsAppleRelay);
      setHasPassword(metadata.hasPassword);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [reset, router]);

  const usernameValue = useWatch({ control, name: 'username' });
  const genderValue = useWatch({ control, name: 'gender' });
  const cityValue = useWatch({ control, name: 'city' });
  const usernameCheck = useUsernameAvailability(needsUsername ? usernameValue : '', {
    ownUsername: savedUsername,
  });
  const usernameState = usernameCheck.state;

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);

    if (!registered) {
      if (needsUsername && (usernameState === 'taken' || usernameState === 'reserved')) {
        haptics.error();
        setFormError(USERNAME_HINT[usernameState]);
        return;
      }

      if (needsUsername && usernameState !== 'available') {
        const normalized = values.username.trim().toLowerCase();
        const isOwnUsername =
          Boolean(savedUsername) && normalized === (savedUsername ?? '').trim().toLowerCase();
        // Profilde zaten kayıtlı olan ad "alınmış" sayılmaz; aksi halde kullanıcı
        // kendi adıyla formu hiç gönderemiyordu.
        if (!isOwnUsername) {
          const check = await ensureUsernameAvailable(values.username);
          if (check === 'taken') {
            haptics.error();
            setFormError(USERNAME_HINT.taken);
            return;
          }
        }
      }

      const result = await completeRegistration(values);
      if (!result.ok) {
        haptics.error();
        setFormError(result.error.message);
        return;
      }
      setRegistered(true);
    }

    // İsteğe bağlı alanlar kayıttan sonra ayrı yazılır. Yazımlar birbirinden
    // bağımsız olduğu için paralel gider; bekleyen sözleşme sorgusu da aynı
    // bekleyişte çekilir — ekran tek gidiş-dönüş kadar hızlı kapanır.
    // Biri hata verirse kullanıcı ekranda kalır; tekrar gönderimde tüm
    // yazımlar aynı değerle yeniden denendiği için yeniden çalıştırmak güvenlidir.
    const writes: Promise<Result<unknown>>[] = [];
    if (!hasPassword && values.password) {
      writes.push(updatePassword(values.password));
    }
    const birthIso = inputToBirthDate(values.birthDate.trim());
    if (birthIso) {
      writes.push(setBirthDate(birthIso));
    }
    if (values.gender) {
      writes.push(updateMyGender(values.gender));
    }
    if (values.city || values.district.trim()) {
      writes.push(updateMyProfile({ city: values.city, district: values.district }));
    }

    const [outcomes, pending] = await Promise.all([
      Promise.all(writes),
      fetchPendingAcceptances(),
    ]);
    const failed = outcomes.find((outcome) => !outcome.ok);
    if (failed && !failed.ok) {
      haptics.error();
      setFormError(failed.error.message);
      return;
    }

    void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
    haptics.success();

    if (pending.ok && pending.data.length > 0) {
      router.replace('/legal/consent');
      return;
    }
    router.replace('/feed');
  });

  if (loading) {
    return (
      <AuthScreen title="Profilini tamamla" subtitle="Seni tanıyalım." showBack={false}>
        <View style={{ gap: 16 }}>
          <Skeleton height={54} radius={16} />
          <Skeleton height={54} radius={16} />
          <Skeleton height={54} radius={16} />
        </View>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title="Profilini tamamla"
      subtitle="Kullanıcı adın profil bağlantında görünecek ve sonradan zor değişir."
      showBack={false}
    >
      <FormError message={formError} />

      <View style={styles.form}>
        <TextField
          label="E-posta"
          value={accountEmail ?? ''}
          placeholder="E-posta bağlı değil"
          editable={false}
          leftIcon="mail-outline"
          autoCapitalize="none"
          hint={
            emailIsAppleRelay
              ? 'Apple gizli e-posta kullandı. Gerçek adresini sonra Ayarlar → Hesap bölümünden ekleyebilirsin.'
              : undefined
          }
        />

        <View style={styles.row}>
          <View style={styles.half}>
            <Controller
              control={control}
              name="firstName"
              render={({ field, fieldState }) => (
                <TextField
                  label="Ad"
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  error={fieldState.error?.message}
                />
              )}
            />
          </View>
          <View style={styles.half}>
            <Controller
              control={control}
              name="lastName"
              render={({ field, fieldState }) => (
                <TextField
                  label="Soyad"
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  error={fieldState.error?.message}
                />
              )}
            />
          </View>
        </View>

        {needsUsername ? (
          <Controller
            control={control}
            name="username"
            render={({ field, fieldState }) => (
              <TextField
                label="Kullanıcı adı"
                placeholder="kullaniciadi"
                autoCapitalize="none"
                leftIcon="at-outline"
                value={field.value}
                onChangeText={(text) => field.onChange(text.toLowerCase())}
                onBlur={field.onBlur}
                error={fieldState.error?.message}
                hint={USERNAME_HINT[usernameState]}
                hintTone={USERNAME_HINT_TONE[usernameState]}
                rightSlot={<UsernameStatusIcon state={usernameState} />}
              />
            )}
          />
        ) : null}

        {!hasPassword ? (
          <>
            <Controller
              control={control}
              name="password"
              render={({ field, fieldState }) => (
                <TextField
                  label="Şifre (isteğe bağlı)"
                  placeholder="••••••••"
                  secure
                  autoCapitalize="none"
                  autoComplete="password-new"
                  textContentType="newPassword"
                  leftIcon="lock-closed-outline"
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  error={fieldState.error?.message}
                  hint="Belirlersen e-posta ve şifreyle de giriş yapabilirsin."
                />
              )}
            />
            <Controller
              control={control}
              name="passwordConfirm"
              render={({ field, fieldState }) => (
                <TextField
                  label="Şifre tekrar"
                  placeholder="••••••••"
                  secure
                  autoCapitalize="none"
                  autoComplete="password-new"
                  textContentType="newPassword"
                  leftIcon="lock-closed-outline"
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  error={fieldState.error?.message}
                />
              )}
            />
          </>
        ) : null}

        <Controller
          control={control}
          name="gender"
          render={({ field }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cinsiyet seç"
              onPress={() => setGenderOpen(true)}
              style={[
                styles.selectRow,
                {
                  backgroundColor: theme.colors.inputBackground,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radius.md,
                },
              ]}
            >
              <Ionicons name="people-outline" size={19} color={theme.colors.textTertiary} />
              <View style={styles.selectText}>
                <AppText variant="caption" color="textSecondary">
                  Cinsiyet (isteğe bağlı)
                </AppText>
                <AppText variant="body" color={field.value ? 'text' : 'textTertiary'}>
                  {genderLabel(field.value) ?? 'Seçilmedi'}
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
            </Pressable>
          )}
        />

        <Controller
          control={control}
          name="birthDate"
          render={({ field, fieldState }) => (
            <TextField
              label="Doğum tarihi (isteğe bağlı)"
              placeholder="GG.AA.YYYY"
              keyboardType="number-pad"
              leftIcon="calendar-outline"
              value={field.value}
              onChangeText={(text) => field.onChange(formatBirthDateInput(text))}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
              maxLength={10}
            />
          )}
        />

        <Controller
          control={control}
          name="city"
          render={({ field }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Şehir seç"
              onPress={() => setCityOpen(true)}
              style={[
                styles.selectRow,
                {
                  backgroundColor: theme.colors.inputBackground,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radius.md,
                },
              ]}
            >
              <Ionicons name="location-outline" size={19} color={theme.colors.textTertiary} />
              <View style={styles.selectText}>
                <AppText variant="caption" color="textSecondary">
                  Şehir (isteğe bağlı)
                </AppText>
                <AppText variant="body" color={field.value ? 'text' : 'textTertiary'}>
                  {field.value ?? 'Seçilmedi'}
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
            </Pressable>
          )}
        />

        <Controller
          control={control}
          name="district"
          render={({ field, fieldState }) => (
            <TextField
              label="İlçe (isteğe bağlı)"
              placeholder="Örn. Ortahisar"
              leftIcon="map-outline"
              autoCapitalize="words"
              maxLength={60}
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
            />
          )}
        />
      </View>

      <AppText variant="caption" color="textTertiary">
        Devam ettiğinde güncel kullanım koşulları ve topluluk kuralları onayı istenecek.
      </AppText>

      <Button label="Trabzone'a gir" loading={formState.isSubmitting} onPress={() => void onSubmit()} />

      <SelectSheet
        visible={genderOpen}
        title="Cinsiyet seç"
        options={GENDER_OPTIONS.map((option) => option.label)}
        value={genderLabel(genderValue)}
        onClose={() => setGenderOpen(false)}
        onSelect={(label) => {
          const option = GENDER_OPTIONS.find((item) => item.label === label);
          if (option) {
            setValue('gender', option.value);
          }
          setGenderOpen(false);
        }}
      />

      <SelectSheet
        visible={cityOpen}
        title="Şehir seç"
        options={PROVINCES}
        value={cityValue}
        emptyLabel="Bu isimde bir il bulunamadı."
        onClose={() => setCityOpen(false)}
        onSelect={(city) => {
          setValue('city', city);
          setCityOpen(false);
        }}
      />
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  form: { gap: 14 },
  row: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1,
  },
  selectText: { flex: 1, gap: 1 },
});
