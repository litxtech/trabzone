import * as Crypto from 'expo-crypto';

/**
 * Supabase PKCE akışı `crypto.subtle.digest` + `TextEncoder` ile S256 üretir.
 *
 * Hermes bu iki API'yi sağlamaz. Eksik olduklarında `@supabase/auth-js`
 * "WebCrypto API is not supported" uyarısını basıp kod sorgusunu `plain`
 * yöntemine düşürür; ayrıca kod doğrulayıcısı `crypto` hiç yoksa `Math.random`
 * ile üretilir. Bu modül, native `expo-crypto` üzerinden SHA-256 özetini ve
 * kriptografik rastgele sayı üretecini global kapsama ekleyerek akışı `s256`
 * (ve CSPRNG doğrulayıcı) seviyesine çıkarır.
 *
 * Tarayıcıda (web) native API'ler zaten bulunduğu için modül hiçbir şey yapmaz.
 */

type DigestFn = (algorithm: string, data: ArrayBufferView) => Promise<ArrayBuffer>;

type CryptoLike = {
  subtle?: { digest?: DigestFn };
  getRandomValues?: (array: ArrayBufferView) => ArrayBufferView;
};

/** `crypto.subtle.digest` adları → expo-crypto karşılıkları. */
const DIGEST_ALGORITHMS: Record<string, Crypto.CryptoDigestAlgorithm> = {
  'SHA-1': Crypto.CryptoDigestAlgorithm.SHA1,
  'SHA-256': Crypto.CryptoDigestAlgorithm.SHA256,
  'SHA-384': Crypto.CryptoDigestAlgorithm.SHA384,
  'SHA-512': Crypto.CryptoDigestAlgorithm.SHA512,
};

/** UTF-8 kodlaması (yalnızca `encode`, geçersiz vekil çiftlerinde U+FFFD). */
function encodeUtf8(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let index = 0; index < input.length; index += 1) {
    let codePoint = input.charCodeAt(index);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
      const next = input.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else {
        codePoint = 0xfffd;
      }
    } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
      codePoint = 0xfffd;
    }

    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * `btoa` yedeği. `auth-js` özet baytlarını latin1 dizesine çevirip `btoa`'ya
 * verir; bu yüzden her karakter tek bayt (kod & 0xff) olarak kodlanır.
 */
function encodeBase64(input: string): string {
  let output = '';
  for (let index = 0; index < input.length; index += 3) {
    const first = input.charCodeAt(index) & 0xff;
    const hasSecond = index + 1 < input.length;
    const hasThird = index + 2 < input.length;
    const second = hasSecond ? input.charCodeAt(index + 1) & 0xff : 0;
    const third = hasThird ? input.charCodeAt(index + 2) & 0xff : 0;

    output += BASE64_ALPHABET[first >> 2];
    output += BASE64_ALPHABET[((first & 0x03) << 4) | (second >> 4)];
    output += hasSecond ? BASE64_ALPHABET[((second & 0x0f) << 2) | (third >> 6)] : '=';
    output += hasThird ? BASE64_ALPHABET[third & 0x3f] : '=';
  }
  return output;
}

let installed = false;

/**
 * Eksik WebCrypto parçalarını kurar (idempotent). Mevcut API'lerin üzerine
 * yazmaz; kurulum başarısız olursa Supabase'in `plain` yedeği devreye girer.
 */
export function installWebCryptoPolyfill(): void {
  if (installed) return;
  installed = true;

  try {
    const scope = globalThis as unknown as {
      TextEncoder?: new () => { encoding: string; encode(input?: string): Uint8Array };
      btoa?: (input: string) => string;
      crypto?: CryptoLike;
    };

    if (typeof scope.TextEncoder === 'undefined') {
      scope.TextEncoder = class {
        readonly encoding = 'utf-8';

        encode(input = ''): Uint8Array {
          return encodeUtf8(input);
        }
      };
    }

    if (typeof scope.btoa !== 'function') {
      scope.btoa = encodeBase64;
    }

    if (!scope.crypto) {
      scope.crypto = {};
    }
    const webCrypto = scope.crypto;

    if (!webCrypto.subtle?.digest) {
      webCrypto.subtle = {
        digest: async (algorithm, data) => {
          const normalized = String(algorithm).toUpperCase();
          const digester = DIGEST_ALGORITHMS[normalized];
          if (!digester) {
            throw new Error(`Desteklenmeyen özet algoritması: ${algorithm}`);
          }
          const view = data as {
            buffer?: ArrayBufferLike;
            byteOffset?: number;
            byteLength?: number;
          };
          const bytes =
            view.buffer !== undefined
              ? new Uint8Array(view.buffer, view.byteOffset ?? 0, view.byteLength ?? 0)
              : new Uint8Array(data as unknown as ArrayLike<number>);
          return Crypto.digest(digester, Uint8Array.from(bytes));
        },
      };
    }

    if (typeof webCrypto.getRandomValues !== 'function') {
      webCrypto.getRandomValues = (array) =>
        Crypto.getRandomValues(array as Parameters<typeof Crypto.getRandomValues>[0]);
    }
  } catch {
    // Polyfill kurulamazsa Supabase `plain` PKCE akışıyla çalışmaya devam eder.
  }
}
