import { useRouter } from '@/utils/router';
import { Screen } from '@/components/ui';

import { VoicePostSheet } from '@/features/voice-post/VoicePostSheet';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

/**
 * Sesli gönderi — derin linkler/geri uyumluluk için kalan route; asıl
 * kayıt akışı composer'da `VoicePostSheet` olarak yerinde açılır.
 */
export default function VoicePostScreen() {
  return (
    <FeatureGate feature="social.post_create" title="Sesli gönderi">
      <VoicePostScreenInner />
    </FeatureGate>
  );
}

function VoicePostScreenInner() {
  const router = useRouter();
  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} scroll keyboardAware>
      <VoicePostSheet onClose={() => router.back()} />
    </Screen>
  );
}
