import { useIsFocused } from 'expo-router';
import { useEffect, useRef } from 'react';

type PauseablePlayer = {
  playing: boolean;
  play: () => void;
  pause: () => void;
};

/**
 * Barındıran ekran odak kaybedince (üstüne profil/detay itilince) oynatıcıyı
 * duraklatır; ekrana geri dönülünce oynuyorsa kaldığı yerden devam ettirir.
 *
 * Navigasyon yığınında altta kalan ekran sökülmez ama görünmez — bu olmadan
 * sesli oynatma yeni ekranın arkasından duyulmaya devam ediyordu.
 */
export function usePauseOnBlur(player: PauseablePlayer) {
  const focused = useIsFocused();
  const wasPlaying = useRef(false);

  useEffect(() => {
    try {
      if (focused) {
        if (wasPlaying.current && !player.playing) {
          player.play();
        }
        return;
      }
      wasPlaying.current = player.playing;
      if (player.playing) {
        player.pause();
      }
    } catch {
      // Oynatıcı serbest bırakılmış olabilir.
    }
  }, [focused, player]);
}
