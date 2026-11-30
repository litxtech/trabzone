/**
 * "Son dakika" 3 saniyelik video üretimi — yalnızca web.
 *
 * Karttaki haber görselinin aynısı canvas'a çizilir; ayrı bir video veya ek
 * görsel indirilmez/yüklenmez. Kayıt `canvas.captureStream` + `MediaRecorder`
 * ile tarayıcı içinde yapılır, sonuç blob olarak paylaşılır veya indirilir.
 * Depolamaya hiçbir şey yazılmaz.
 */

export type NewsVideoSource = {
  /** Kartla aynı görsel adresi (null ise marka gradyanı kullanılır). */
  imageUrl: string | null;
  title: string;
  category?: string | null;
  district?: string | null;
  /** Videonun sonuna yazılan site adresi. */
  siteUrl?: string;
};

const WIDTH = 720;
const HEIGHT = 1280;
const DURATION_MS = 3000;
const FPS = 30;

const BRAND_RED = '#E5322D';
const INK = '#0B1020';

function isBrowser(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
}

export function newsVideoSupported(): boolean {
  return isBrowser();
}

function pickMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return null;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Uzun başlığı canvas genişliğine göre satırlara böler. */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !line) {
      line = candidate;
    } else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  const tail = lines[maxLines - 1];
  if (tail !== undefined && words.join(' ').length > lines.join(' ').length) {
    let shortened = tail;
    while (shortened.length > 1 && ctx.measureText(`${shortened}…`).width > maxWidth) {
      shortened = shortened.slice(0, -1);
    }
    lines[maxLines - 1] = `${shortened.replace(/…$/, '')}…`;
  }
  return lines;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  progress: number,
) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  // Yavaş yaklaşma (Ken Burns): 3 saniye boyunca %8 zoom + hafif yatay kayma.
  const scale = 1.04 + progress * 0.1;
  const base = Math.max(WIDTH / iw, HEIGHT / ih) * scale;
  const dw = iw * base;
  const dh = ih * base;
  const dx = (WIDTH - dw) / 2 + (progress - 0.5) * 36;
  const dy = (HEIGHT - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  source: NewsVideoSource,
  image: HTMLImageElement | null,
  elapsedMs: number,
) {
  const progress = Math.min(Math.max(elapsedMs / DURATION_MS, 0), 1);

  // Zemin: görsel yoksa marka gradyanı.
  const bg = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  bg.addColorStop(0, '#101a3a');
  bg.addColorStop(0.55, INK);
  bg.addColorStop(1, '#05080f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  if (image) {
    drawCover(ctx, image, progress);
    // Okunabilirlik için üst/alt karartma.
    const topShade = ctx.createLinearGradient(0, 0, 0, 320);
    topShade.addColorStop(0, 'rgba(5,8,15,0.72)');
    topShade.addColorStop(1, 'rgba(5,8,15,0)');
    ctx.fillStyle = topShade;
    ctx.fillRect(0, 0, WIDTH, 320);
    const bottomShade = ctx.createLinearGradient(0, HEIGHT - 620, 0, HEIGHT);
    bottomShade.addColorStop(0, 'rgba(5,8,15,0)');
    bottomShade.addColorStop(0.55, 'rgba(5,8,15,0.82)');
    bottomShade.addColorStop(1, 'rgba(5,8,15,0.95)');
    ctx.fillStyle = bottomShade;
    ctx.fillRect(0, HEIGHT - 620, WIDTH, 620);
  }

  // Üst bülten bandı: kırmızı "SON DAKİKA" + canlı saat.
  ctx.fillStyle = BRAND_RED;
  roundRect(ctx, 48, 56, 300, 76, 16);
  ctx.fill();
  const pulse = 0.55 + 0.45 * Math.sin((elapsedMs / 1000) * Math.PI * 2);
  ctx.fillStyle = `rgba(255,255,255,${pulse.toFixed(2)})`;
  ctx.beginPath();
  ctx.arc(84, 94, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 34px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('SON DAKİKA', 110, 96);

  const now = new Date();
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '700 30px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${clock} · CANLI`, WIDTH - 48, 94);
  ctx.textAlign = 'left';

  // Alt bilgi: kategori + manşet + imza.
  const padX = 56;
  let y = HEIGHT - 300;

  if (source.category || source.district) {
    const label = [source.category, source.district ? `${source.district}, Trabzon` : null]
      .filter(Boolean)
      .join(' · ');
    ctx.font = '700 26px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const chipWidth = ctx.measureText(label.toUpperCase()).width + 44;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    roundRect(ctx, padX, y - 30, chipWidth, 48, 24);
    ctx.fill();
    ctx.fillStyle = '#FFD9D6';
    ctx.fillText(label.toUpperCase(), padX + 22, y - 6);
    y += 44;
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 52px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const titleLines = wrapText(ctx, source.title, WIDTH - padX * 2, 4);
  const lineHeight = 62;
  for (const line of titleLines) {
    ctx.fillText(line, padX, y);
    y += lineHeight;
  }
  y += 26;

  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '600 26px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(source.siteUrl || 'trabzoneapp.com', padX, y);
}

/**
 * 3 saniyelik dikey (9:16) video üretir. Aynı görsel, başlık ve marka ile;
 * ek medya indirilmez. Tarayıcı desteklemiyorsa hata fırlatır.
 */
export async function generateNewsVideo(source: NewsVideoSource): Promise<Blob> {
  if (!isBrowser()) {
    throw new Error('unsupported');
  }
  const mimeType = pickMimeType();
  if (!mimeType) {
    throw new Error('unsupported');
  }

  const image = source.imageUrl ? await loadImage(source.imageUrl) : null;

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('unsupported');

  const stream = canvas.captureStream(FPS);
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  const type = mimeType.startsWith('video/mp4') ? 'video/mp4' : 'video/webm';
  const done = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type }));
    recorder.onerror = () => reject(new Error('record_failed'));
  });

  const startedAt = performance.now();
  recorder.start(250);

  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsed = performance.now() - startedAt;
      drawFrame(ctx, source, image, elapsed);
      if (elapsed >= DURATION_MS) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  drawFrame(ctx, source, image, DURATION_MS);
  recorder.stop();
  return done;
}

export type NewsVideoShareResult = 'shared' | 'downloaded';

/** Üretilen videoyu paylaşır; paylaşım yoksa indirme bağlantısına düşer. */
export async function shareNewsVideo(
  blob: Blob,
  title: string,
): Promise<NewsVideoShareResult> {
  const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
  const file = new File([blob], `trabzone-son-dakika.${ext}`, {
    type: blob.type || 'video/webm',
  });
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
  };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    await nav.share({ files: [file], title });
    return 'shared';
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
