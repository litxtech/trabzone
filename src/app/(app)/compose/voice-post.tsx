import { useRouter } from '@/utils/router';

import { VoicePostSheet } from '@/features/voice-post/VoicePostSheet';

/**
 * Sesli gönderi — derin linkler/geri uyumluluk için kalan route; asıl
 * kayıt akışı composer'da `VoicePostSheet` olarak yerinde açılır.
 */
export default function VoicePostScreen() {
  const router = useRouter();
  return <VoicePostSheet onClose={() => router.back()} />;
}
