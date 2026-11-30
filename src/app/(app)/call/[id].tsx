import { useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { useActiveCall } from '@/features/calls/active-call-context';

/**
 * Arama rotası.
 *
 * Tam ekran görüşme kartı artık `ActiveCallProvider` içinde çizilir; böylece
 * kullanıcı aramayı küçültüp uygulamada gezinmeye devam ederken medya
 * bağlantısı kopmaz. Bu ekran yalnızca push bildirimiyle gelen derin
 * bağlantıyı sağlayıcıya bağlar.
 */
export default function CallRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const callId = typeof params.id === 'string' ? params.id : '';
  const { attach } = useActiveCall();

  useEffect(() => {
    if (callId) {
      attach(callId);
    }
  }, [attach, callId]);

  return <View style={styles.root} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B1020' },
});
