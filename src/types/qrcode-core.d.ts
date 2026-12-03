declare module 'qrcode/lib/core/qrcode' {
  export type QrMatrix = {
    modules: {
      size: number;
      data: ArrayLike<number>;
    };
  };

  export function create(
    data: string,
    options?: {
      errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' | string;
      version?: number;
      maskPattern?: number;
    },
  ): QrMatrix;
}
