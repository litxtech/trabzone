import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { type Href } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { AppText, Button, TextField } from '@/components/ui';
import { AuthScreen } from '@/features/auth/components/AuthScreen';
import { FormError } from '@/features/auth/components/FormError';
import { OtpInput } from '@/features/auth/components/OtpInput';
import { completePostLogin } from '@/features/auth/post-login-prefetch';
import {
  loginIdentifierSchema,
  passwordSchema,
} from '@/features/auth/validators';
import {
  requestPasswordReset,
  signOut,
  updatePassword,
  verifyRecoveryCode,
} from '@/services/supabase/auth';
import { haptics } from '@/utils/haptics';

const requestSchema = z.object({ identifier: loginIdentifierSchema });
type RequestValues = z.infer<typeof requestSchema>;

const resetSchema = z
  .object({
    password: passwordSchema,
    passwordConfirm: z.string().min(1, 'Şifreyi tekrar gir'),
  })
  .refine((values) => values.password === values.passwordConfirm, {
    message: 'Şifreler eşleşmiyor',
    path: ['passwordConfirm'],
  });
type ResetValues = z.infer<typeof resetSchema>;

type Step = 'request' | 'verify';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>('request');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const requestForm = useForm<RequestValues>({
    resolver: zodResolver(requestSchema),
    defaultValues: { identifier: '' },
  });

  const resetForm = useForm<ResetValues>({
    resolver: zodResolver(resetSchema),
    defaultValues: { password: '', passwordConfirm: '' },
  });

  const sendCode = requestForm.handleSubmit(async (values) => {
    setFormError(null);
    setWorking(true);
    const result = await requestPasswordReset(values.identifier);
    setWorking(false);

    if (!result.ok) {
      setFormError(result.error.message);
      return;
    }
    haptics.success();
    setIdentifier(values.identifier);
    setStep('verify');
  });

  const submitReset = resetForm.handleSubmit(async (values) => {
    if (code.length !== 6) {
      setFormError('6 haneli kodu gir.');
      return;
    }
    setFormError(null);
    setWorking(true);

    const verified = await verifyRecoveryCode(identifier, code);
    if (!verified.ok) {
      setWorking(false);
      setFormError(verified.error.message);
      return;
    }

    // Kod doğrulanınca Supabase oturum açar; oturum değişimi tüm ekran
    // ağacını hesap anahtarıyla yeniden bağlar (AppProviders'daki
    // key={sessionUserId}). Bu ekran o anda sökülüp 'request' adımına
    // döner — kalan işler bu çağrıda yürür, forma değil uyarıya yazılır.
    const updated = await updatePassword(values.password);
    if (!updated.ok) {
      Alert.alert('Şifre güncellenemedi', updated.error.message);
    }

    // Kurtarma oturumu geçerli bir giriş sayılır; kullanıcıyı login'e
    // geri göndermek yerine giriş sonrası ortak akışla doğrudan feed'e al.
    const outcome = await completePostLogin(queryClient, {
      id: verified.data.user.id,
      email: verified.data.user.email ?? identifier,
    });
    if (!outcome.ok) {
      await signOut();
      Alert.alert(
        'Hesap siliniyor',
        'Bu hesap için silme işlemi sürüyor veya tamamlandı; giriş yapılamaz.',
      );
      return;
    }
    haptics.success();
    router.replace(outcome.destination as Href);
  });

  if (step === 'verify') {
    return (
      <AuthScreen
        title="Kodu doğrula"
        subtitle="Hesabına gönderilen 6 haneli kodu ve yeni şifreni gir."
      >
        <FormError message={formError} />

        <OtpInput value={code} onChange={setCode} error={formError} />

        <View style={styles.form}>
          <Controller
            control={resetForm.control}
            name="password"
            render={({ field, fieldState }) => (
              <TextField
                label="Yeni şifre"
                placeholder="••••••••"
                secure
                autoCapitalize="none"
                textContentType="newPassword"
                leftIcon="lock-closed-outline"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={fieldState.error?.message}
              />
            )}
          />
          <Controller
            control={resetForm.control}
            name="passwordConfirm"
            render={({ field, fieldState }) => (
              <TextField
                label="Yeni şifre tekrar"
                placeholder="••••••••"
                secure
                autoCapitalize="none"
                textContentType="newPassword"
                leftIcon="lock-closed-outline"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={fieldState.error?.message}
              />
            )}
          />
        </View>

        <Button label="Şifreyi güncelle" loading={working} onPress={() => void submitReset()} />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title="Şifremi unuttum"
      subtitle="E-posta adresini veya kullanıcı adını gir; doğrulama kodu gönderelim."
    >
      <FormError message={formError} />

      <View style={styles.form}>
        <Controller
          control={requestForm.control}
          name="identifier"
          render={({ field, fieldState }) => (
            <TextField
              label="E-posta veya kullanıcı adı"
              placeholder="ornek@trabzoneapp.com veya kullaniciadi"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
              leftIcon="person-outline"
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
            />
          )}
        />
      </View>

      <Button label="Kod gönder" loading={working} onPress={() => void sendCode()} />

      <AppText variant="caption" color="textTertiary" align="center">
        Güvenlik için hesabın olup olmadığını bu ekranda paylaşmayız.
      </AppText>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  form: { gap: 14 },
});
