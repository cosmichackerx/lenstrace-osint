import type { ImageHashes } from '../types/osint';

/**
 * Pure TypeScript RFC 1321 MD5 implementation for client-side file hashing
 * (Web Crypto API intentionally omits MD5, yet threat intel & OSINT registries still index it).
 */
export function computeMd5(input: Uint8Array): string {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  const origLen = input.length;
  const bitLen = origLen * 8;
  const padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
  const totalLen = origLen + 1 + padLen + 8;
  const buffer = new Uint8Array(totalLen);
  buffer.set(input, 0);
  buffer[origLen] = 0x80;

  const view = new DataView(buffer.buffer);
  view.setUint32(totalLen - 8, bitLen >>> 0, true);
  view.setUint32(totalLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }

      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const rot = s[i];
      B = (B + (((F << rot) | (F >>> (32 - rot))) >>> 0)) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);

  return Array.from(out)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function bufferToHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeCryptoHashes(bytes: Uint8Array): Promise<ImageHashes> {
  const md5 = computeMd5(bytes);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return { md5, sha1: 'unavailable', sha256: 'unavailable' };
  }
  const [sha256Buf, sha1Buf] = await Promise.all([
    subtle.digest('SHA-256', copy.buffer),
    subtle.digest('SHA-1', copy.buffer),
  ]);
  return {
    md5,
    sha1: bufferToHex(sha1Buf),
    sha256: bufferToHex(sha256Buf),
  };
}

/**
 * Converts a 64-bit boolean array into a 16-char lowercase hex string.
 */
function bitsToHex64(bits: boolean[]): string {
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    const nibble =
      ((bits[i] ? 1 : 0) << 3) |
      ((bits[i + 1] ? 1 : 0) << 2) |
      ((bits[i + 2] ? 1 : 0) << 1) |
      (bits[i + 3] ? 1 : 0);
    hex += nibble.toString(16);
  }
  return hex;
}

/**
 * Pure pixel-level 64-bit Average Hash (aHash) from an 8x8 grayscale array (length 64).
 */
export function computeAHashFromLuma8x8(luma64: ArrayLike<number>): string {
  let sum = 0;
  for (let i = 0; i < 64; i++) {
    sum += luma64[i] ?? 0;
  }
  const mean = sum / 64;
  const bits: boolean[] = new Array(64);
  for (let i = 0; i < 64; i++) {
    bits[i] = (luma64[i] ?? 0) >= mean;
  }
  return bitsToHex64(bits);
}

/**
 * Pure pixel-level 64-bit Difference Hash (dHash) from a 9x8 grayscale array (length 72).
 */
export function computeDHashFromLuma9x8(luma72: ArrayLike<number>): string {
  const bits: boolean[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const left = luma72[row * 9 + col] ?? 0;
      const right = luma72[row * 9 + col + 1] ?? 0;
      bits.push(left > right);
    }
  }
  return bitsToHex64(bits);
}

/**
 * Pure pixel-level 64-bit horizontally mirrored dHash from a 9x8 grayscale array (length 72).
 * Enables detecting horizontally flipped image evasion without extra canvas draws.
 */
export function computeMirroredDHashFromLuma9x8(luma72: ArrayLike<number>): string {
  const mirrored = new Float32Array(72);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 9; col++) {
      mirrored[row * 9 + col] = luma72[row * 9 + (8 - col)] ?? 0;
    }
  }
  return computeDHashFromLuma9x8(mirrored);
}

/**
 * Computes Hamming distance between two equal-length hex perceptual hashes.
 */
export function computeHexHammingDistance(hexA: string, hexB: string): number {
  const a = hexA.trim().toLowerCase();
  const b = hexB.trim().toLowerCase();
  if (!a || a.length !== b.length) return -1;
  let dist = 0;
  for (let i = 0; i < a.length; i++) {
    const na = parseInt(a[i], 16);
    const nb = parseInt(b[i], 16);
    if (Number.isNaN(na) || Number.isNaN(nb)) return -1;
    let xor = na ^ nb;
    while (xor > 0) {
      dist += xor & 1;
      xor >>= 1;
    }
  }
  return dist;
}

const STANDARD_CROP_WINDOWS: Array<{
  regionId: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}> = [
  { regionId: 'center-80', label: 'Center 80%', x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
  { regionId: 'center-65', label: 'Center 65%', x: 0.175, y: 0.175, w: 0.65, h: 0.65 },
  { regionId: 'center-50', label: 'Center 50%', x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
  { regionId: 'top-left-65', label: 'Top-Left 65%', x: 0, y: 0, w: 0.65, h: 0.65 },
  { regionId: 'top-right-65', label: 'Top-Right 65%', x: 0.35, y: 0, w: 0.65, h: 0.65 },
  { regionId: 'bottom-left-65', label: 'Bottom-Left 65%', x: 0, y: 0.35, w: 0.65, h: 0.65 },
  { regionId: 'bottom-right-65', label: 'Bottom-Right 65%', x: 0.35, y: 0.35, w: 0.65, h: 0.65 },
  { regionId: 'upper-band-65', label: 'Upper 65% Band', x: 0.05, y: 0, w: 0.9, h: 0.65 },
  { regionId: 'lower-band-65', label: 'Lower 65% Band', x: 0.05, y: 0.35, w: 0.9, h: 0.65 },
  { regionId: 'left-band-65', label: 'Left 65% Band', x: 0, y: 0.05, w: 0.65, h: 0.9 },
  { regionId: 'right-band-65', label: 'Right 65% Band', x: 0.35, y: 0.05, w: 0.65, h: 0.9 },
];

/**
 * Browser helper: computes full-frame aHash, dHash, horizontal-mirror dHash,
 * and a multi-region sub-crop dHash grid for detecting cropped derivatives.
 */
export function computePerceptualHashesFromImage(img: HTMLImageElement): {
  aHash: string;
  dHash: string;
  mirrorDHash: string;
  cropHashes: import('../types/osint').CropRegionHash[];
} {
  const natW = Math.max(1, img.naturalWidth || img.width || 1);
  const natH = Math.max(1, img.naturalHeight || img.height || 1);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const extractSubLuma = (
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    outW: number,
    outH: number,
  ): Float32Array => {
    canvas.width = outW;
    canvas.height = outH;
    if (!ctx) return new Float32Array(outW * outH);
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
    const data = ctx.getImageData(0, 0, outW, outH).data;
    const luma = new Float32Array(outW * outH);
    for (let i = 0; i < outW * outH; i++) {
      const idx = i * 4;
      luma[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }
    return luma;
  };

  const fullAHashLuma = extractSubLuma(0, 0, natW, natH, 8, 8);
  const fullDHashLuma = extractSubLuma(0, 0, natW, natH, 9, 8);

  const windows = [...STANDARD_CROP_WINDOWS];
  // Add centered 1:1 square crop when source image is non-square (social media / avatar crop)
  if (Math.abs(natW - natH) / Math.max(natW, natH) > 0.06) {
    const side = Math.min(natW, natH);
    const sqX = (natW - side) / 2 / natW;
    const sqY = (natH - side) / 2 / natH;
    windows.push({
      regionId: 'center-square',
      label: 'Center 1:1 Square',
      x: sqX,
      y: sqY,
      w: side / natW,
      h: side / natH,
    });
  }

  const cropHashes: import('../types/osint').CropRegionHash[] = windows.map((win) => {
    const sx = Math.round(win.x * natW);
    const sy = Math.round(win.y * natH);
    const sw = Math.max(9, Math.round(win.w * natW));
    const sh = Math.max(8, Math.round(win.h * natH));
    const subLuma = extractSubLuma(sx, sy, sw, sh, 9, 8);
    return {
      ...win,
      dHash: computeDHashFromLuma9x8(subLuma),
    };
  });

  return {
    aHash: computeAHashFromLuma8x8(fullAHashLuma),
    dHash: computeDHashFromLuma9x8(fullDHashLuma),
    mirrorDHash: computeMirroredDHashFromLuma9x8(fullDHashLuma),
    cropHashes,
  };
}
