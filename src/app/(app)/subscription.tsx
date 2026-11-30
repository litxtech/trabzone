import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';

import { Screen, ScreenHeader } from '@/components/ui';
import { SubscriptionPitch } from '@/features/subscription/SubscriptionPitch';

/**
 * Trabzone Destekçisi abonelik ekranı. `?expired=1` deneme bitiş varyantını açar.
 */
export default function SubscriptionScreen() {
  const router = useRouter();
  const { expired } = useLocalSearchParams<{ expired?: string }>();

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <ScreenHeader
        title="Trabzone Destekçisi"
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
