import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { ActivityIndicator, Linking, Modal, StyleSheet, View } from 'react-native';

import { AppText, Button } from '@/components/ui';
import { PremiumSheet } from '@/features/overlay/PremiumSheet';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import {
  requestCallPermissions,
  type CallKind,
  type CallPermissionRequestResult,
} from '../call-permissions';

type Props = {
  visible: boolean;
  kind: CallKind;
  onClose: () => void;
  /** İzinler alındıktan sonra aramayı başlatmak/kabul etmek için çağrılır. */
  onProceed: () => void;
  /** Gelen aramada true: metinler "aramayı açmak/kabul etmek" üzerinden yazılır. */
  incoming?: boolean;
};

/**
 * Arama butonuna basıldığında açılan izin kartı. Sistem izin penceresi
 * bağlam olmadan çıkmasın diye önce kart gösterilir; "İzin ver" basılınca
 * gerçek istek yapılır. İzin kalıcı reddedildiyse ayarlara yönlendirilir.
 */
export function CallPermissionSheet({ visible, kind, onClose, onProceed, incoming }: Props) {
  const { theme } = useTheme();
  const [requesting, setRequesting] = useState(false);
  const [result, setResult] = useState<CallPermissionRequestResult | null>(null);
  const [wasVisible, setWasVisible] = useState(visible);

  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setRequesting(false);
      setResult(null);
    }
  }

  const video = kind === 'video';
  const blocked = result !== null && !result.granted && !result.canAskAgain;

  const handleAllow = async () => {
    haptics.tap();
    setRequesting(true);
    try {
      const next = await requestCallPermissions(kind);
      setResult(next);
      if (next.granted) {
        onProceed();
        onClose();
      }
    } catch {
      setResult({ granted: false, canAskAgain: true });
    } finally {
      setRequesting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      presentationStyle="overFullScreen"
      onRequestClose={onClose}
    >
      <PremiumSheet
        onClose={onClose}
        collapsedRatio={0.42}
        expandedRatio={0.55}
        surfaceColor={theme.scheme === 'dark' ? 'rgba(20,28,48,0.97)' : 'rgba(255,255,255,0.98)'}
        borderColor={theme.colors.border}
        grabberColor={theme.colors.borderStrong}
        backdropColor="rgba(3, 7, 14, 0.58)"
        headerAccessibilityLabel="İzin kartını kapat"
      >
        <View style={styles.body}>
          <View style={[styles.iconWrap, { backgroundColor: theme.colors.primarySoft }]}>
            {requesting ? (
              <ActivityIndicator color={theme.colors.primaryDeep} />
            ) : (
              <Ionicons
                name={video ? 'videocam-outline' : 'call-outline'}
                size={30}
                color={theme.colors.primaryDeep}
              />
            )}
          </View>

          <AppText variant="h3" align="center">
            {video ? 'Görüntülü arama için izin gerekiyor' : 'Sesli arama için izin gerekiyor'}
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            {video
              ? incoming
                ? 'Seni görebilmemiz ve duymamız için mikrofon ve kamera izni gerekir. İzin yalnızca arama sırasında kullanılır.'
                : 'Karşı tarafın seni görmesi ve duyması için mikrofon ve kamera izni gerekir. İzin yalnızca arama sırasında kullanılır.'
              : incoming
                ? 'Seni duyabilmemiz için mikrofon izni gerekir. İzin yalnızca arama sırasında kullanılır.'
                : 'Karşı tarafın seni duyması için mikrofon izni gerekir. İzin yalnızca arama sırasında kullanılır.'}
          </AppText>

          {result && !result.granted ? (
            <AppText variant="caption" color="danger" align="center">
              {blocked
                ? 'İzin daha önce reddedildi. Devam etmek için ayarlardan mikrofon ve kamera iznini açmalısın.'
                : 'İzin verilmedi. Aramaya devam etmek için tekrar deneyebilirsin.'}
            </AppText>
          ) : null}

          <View style={styles.actions}>
            {blocked ? (
              <Button
                label="Ayarları aç"
                onPress={() => void Linking.openSettings()}
                style={styles.action}
              />
            ) : (
              <Button
                label={incoming ? 'İzin ver ve kabul et' : 'İzin ver ve ara'}
                loading={requesting}
                onPress={() => void handleAllow()}
                style={styles.action}
              />
            )}
            <Button
              label="Vazgeç"
              variant="ghost"
              onPress={onClose}
              disabled={requesting}
              style={styles.action}
            />
          </View>
        </View>
      </PremiumSheet>
    </Modal>
  );
}

const styles = StyleSheet.create({
  body: { alignItems: 'center', gap: 12, paddingHorizontal: 22, paddingBottom: 18 },
  iconWrap: {
    width: 62,
    height: 62,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  actions: { alignSelf: 'stretch', gap: 8, marginTop: 8 },
  action: { alignSelf: 'stretch' },
});
