import { create } from 'qrcode/lib/core/qrcode';

export type QrPath = {
  path: string;
  cellSize: number;
  moduleCount: number;
};

/**
 * QR'ı ana SVG içine path olarak gömer. `react-native-qrcode-svg`'in web
 * önizlemesiyle aynı matris üreticisini kullanır ama ana karta ayrı bir
 * `<Svg>` katmanı eklemeden `toDataURL` çıktısına dahil eder.
 */
export function qrCodePath(
  value: string,
  size: number,
  errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H' = 'M',
): QrPath {
  const qr = create(value, { errorCorrectionLevel });
  const moduleCount = qr.modules.size;
  const modules = Array.from(qr.modules.data);
  const cellSize = size / moduleCount;
  let path = '';

  for (let row = 0; row < moduleCount; row += 1) {
    let needDraw = false;
    for (let col = 0; col < moduleCount; col += 1) {
      const on = Boolean(modules[row * moduleCount + col]);
      if (on) {
        if (!needDraw) {
          path += `M${cellSize * col} ${cellSize / 2 + cellSize * row} `;
          needDraw = true;
        }
        if (needDraw && col === moduleCount - 1) {
          path += `L${cellSize * (col + 1)} ${cellSize / 2 + cellSize * row} `;
        }
      } else if (needDraw) {
        path += `L${cellSize * col} ${cellSize / 2 + cellSize * row} `;
        needDraw = false;
      }
    }
  }

  return { path, cellSize, moduleCount };
}
