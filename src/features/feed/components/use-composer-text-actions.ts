import * as Clipboard from 'expo-clipboard';
import { useCallback, useRef, useState } from 'react';
import { Alert, type AlertButton } from 'react-native';

import { haptics } from '@/utils/haptics';

type TextSelection = { start: number; end: number };

/**
 * Gönderi inputunda basılı tut menüsü: pano metni varsa "Yapıştır",
 * metin varsa "Tümünü kopyala" sunar. Seçili aralık varsa yapıştırma o
 * aralığın yerine geçer; imleç yapıştırılan metnin sonuna taşınır.
 * TextInput'a `selection`/`onSelectionChange`/`onLongPress` olarak
 * bağlanır — ek buton gerekmez.
 */
export function useComposerTextActions({
  body,
  setBody,
  maxLength,
}: {
  body: string;
  setBody: (value: string) => void;
  maxLength: number;
}) {
  const [selection, setSelection] = useState<TextSelection>({ start: 0, end: 0 });
  const selectionRef = useRef<TextSelection>({ start: 0, end: 0 });

  const onSelectionChange = useCallback((event: { nativeEvent: { selection: TextSelection } }) => {
    const next = event.nativeEvent.selection;
    selectionRef.current = next;
    setSelection(next);
  }, []);

  const copyAll = useCallback(() => {
    if (!body) {
      return;
    }
    haptics.success();
    void Clipboard.setStringAsync(body);
  }, [body]);

  const paste = useCallback(async () => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (!text) {
      haptics.tap();
      return;
    }
    const { start, end } = selectionRef.current;
    const safeStart = Math.min(start, body.length);
    const safeEnd = Math.min(Math.max(end, start), body.length);
    const next = (body.slice(0, safeStart) + text + body.slice(safeEnd)).slice(0, maxLength);
    setBody(next);
    const caret = Math.min(safeStart + text.length, next.length);
    const nextSelection = { start: caret, end: caret };
    selectionRef.current = nextSelection;
    setSelection(nextSelection);
    haptics.success();
  }, [body, maxLength, setBody]);

  const onLongPress = useCallback(() => {
    haptics.selection();
    void (async () => {
      const hasClip = await Clipboard.hasStringAsync().catch(() => false);
      const buttons: AlertButton[] = [
        ...(hasClip ? [{ text: 'Yapıştır', onPress: () => void paste() }] : []),
        ...(body.length > 0 ? [{ text: 'Tümünü kopyala', onPress: copyAll }] : []),
        { text: 'Vazgeç', style: 'cancel' },
      ];
      // Ne pano metni ne de metin yoksa boş menü açma.
      if (buttons.length <= 1) {
        return;
      }
      Alert.alert('Metin', undefined, buttons);
    })();
  }, [body.length, copyAll, paste]);

  return { selection, setSelection, onSelectionChange, onLongPress };
}
