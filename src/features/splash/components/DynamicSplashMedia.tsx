import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import type { SplashMedia } from '../hooks/use-splash-content';
import type { SplashContent } from '../types';

type Props = {
  media: SplashMedia;
  /** Medya yüklenemezse marka intro'suna dönmek için. */
  onError?: () => void;
};

/**
 * Tam ekran açılış medyası: görsel (JPG/PNG/WebP/GIF), video (MP4/WebM) ve
 * Lottie (JSON). Odak noktası ve yakınlaştırma yalnızca görsellerde anlamlıdır;
 * video `cover` ile kırpılır, Lottie kendi içinde ortalanır.
 */
export function DynamicSplashMedia({ media, onError }: Props) {
  if (media.content.media_type === 'video') {
    return <SplashVideo uri={media.uri} onError={onError} />;
  }
  if (media.content.media_type === 'lottie') {
    return <SplashLottie uri={media.uri} onError={onError} />;
  }
  return <SplashImage content={media.content} uri={media.uri} onError={onError} />;
}

function SplashImage({
  content,
  uri,
  onError,
}: {
  content: SplashContent;
  uri: string;
  onError?: () => void;
}) {
  const { width, height } = useWindowDimensions();
  // Odak noktası: görselin hangi bölgesinin ekranda kalacağı. cover modunda
  // kenarlardan taşan kısım, odak merkezden uzaklaştıkça gösterilir.
  const offsetX = (0.5 - content.focal_x) * width * 0.24 * content.zoom_scale;
  const offsetY = (0.5 - content.focal_y) * height * 0.24 * content.zoom_scale;

  return (
    <Image
      source={{ uri }}
      style={[
        StyleSheet.absoluteFill,
        {
          transform: [
            { translateX: offsetX },
            { translateY: offsetY },
            { scale: content.zoom_scale },
          ],
        },
      ]}
      contentFit="cover"
      cachePolicy="memory-disk"
      onError={onError}
      accessibilityIgnoresInvertColors
    />
  );
}

function SplashVideo({ uri, onError }: { uri: string; onError?: () => void }) {
  const player = useVideoPlayer(uri, (p) => {
    p.muted = true;
    p.loop = true;
    p.play();
  });
  const reported = useRef(false);

  useEffect(() => {
    const sub = player.addListener('statusChange', ({ status }) => {
      if (status === 'error' && !reported.current) {
        reported.current = true;
        onError?.();
      }
    });
    return () => sub.remove();
  }, [player, onError]);

  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
      allowsPictureInPicture={false}
      pointerEvents="none"
    />
  );
}

function SplashLottie({ uri, onError }: { uri: string; onError?: () => void }) {
  // lottie-react-native web'i desteklemez; açılış zaten yalnızca native'te
  // oynatıldığı için tembel require güvenlidir.
  const LottieView =
    Platform.OS === 'web'
      ? null
      : // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('lottie-react-native') as typeof import('lottie-react-native')).default;

  if (!LottieView) {
    return null;
  }
  return (
    <View style={styles.lottieWrap} pointerEvents="none">
      <LottieView
        source={{ uri }}
        autoPlay
        loop
        resizeMode="cover"
        onAnimationFailure={onError}
        style={styles.lottie}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  lottieWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lottie: {
    width: '100%',
    height: '100%',
  },
});
