import { useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { useRouter } from '@/utils/router';

import { Screen, ScreenHeader } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { SubscriptionPitch } from '@/features/subscription/SubscriptionPitch';

/**
 * Abonelik ekranı. `?expired=1` bitiş varyantını açar.
 * `subscription.enabled` kapalıysa ekran hiçbir şey göstermeden geri döner.
 */
export default function SubscriptionScreen() {
  const router = useRouter();
  const { expired } = useLocalSearchParams<{ expired?: string }>();
  const enabled = useFeature('subscription.enabled');

  useEffect(() => {
    if (!enabled) {
      router.back();
    }
  }, [enabled, router]);

  if (!enabled) {
    return null;
  }

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <ScreenHeader
        title="Abonelik"
        onBack={() => router.back()}
      />
      <SubscriptionPitch
        variant={expired === '1' ? 'expired' : 'pitch'}
        onClose={() => router.back()}
        onManage={() => router.push('/settings/membership' as never)}
      />
    </Screen>
  );
}
