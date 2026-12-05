import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';

import { Screen, ScreenHeader } from '@/components/ui';
import { SubscriptionPitch } from '@/features/subscription/SubscriptionPitch';

/**
 * Abonelik ekranı. `?expired=1` bitiş varyantını açar.
 */
export default function SubscriptionScreen() {
  const router = useRouter();
  const { expired } = useLocalSearchParams<{ expired?: string }>();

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
