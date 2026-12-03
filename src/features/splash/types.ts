export type SplashMediaType = 'image' | 'video' | 'lottie';

export type SplashTransition = 'fade' | 'slide_up' | 'slide_down' | 'zoom';

/** `splash_active` RPC'sinin döndürdüğü aktif açılış içeriği. */
export type SplashContent = {
  id: string;
  title: string;
  media_type: SplashMediaType;
  /** R2 nesne yolu: `<uid>/r2/splash-...` */
  storage_path: string;
  thumbnail_path: string | null;
  duration_ms: number;
  transition_type: SplashTransition;
  transition_duration_ms: number;
  focal_x: number;
  focal_y: number;
  zoom_scale: number;
  version: number;
  published_at: string | null;
};

/** Admin listesinde dönen tam kayıt (tüm durumlar). */
export type SplashContentRow = SplashContent & {
  status: 'draft' | 'published' | 'archived';
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Cihaza indirilen ve AsyncStorage'da işaretlenen önbellek kaydı. */
export type SplashCacheEntry = {
  content: SplashContent;
  /** İndirilen dosyanın yerel URI'si (file://...). Web'de yoktur. */
  localUri: string | null;
  /** Doğrulamanın yapıldığı uzak adres. */
  remoteUrl: string;
  savedAt: number;
};
