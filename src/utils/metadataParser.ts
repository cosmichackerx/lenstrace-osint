import type {
  BinarySegment,
  EmbeddedThumbnailInfo,
  GpsData,
  ImageStructureInfo,
  MetadataEntry,
  ParsedImageMetadata,
  SampleCaseDefinition,
} from '../types/osint';
import { computeMd5 } from './hashing';
import { formatDms } from './solarMath';

const EXIF_IFD0_TAGS: Record<number, { name: string; osint?: string }> = {
  0x010e: { name: 'ImageDescription', osint: 'Embedded caption or scene description' },
  0x010f: { name: 'Make', osint: 'Camera or device manufacturer' },
  0x0110: { name: 'Model', osint: 'Exact camera/phone model for Flickr/EXIF pivots' },
  0x0112: { name: 'Orientation' },
  0x011a: { name: 'XResolution' },
  0x011b: { name: 'YResolution' },
  0x0131: { name: 'Software', osint: 'Firmware or editing suite (Photoshop, GIMP, Lightroom)' },
  0x0132: { name: 'DateTime', osint: 'File modification timestamp' },
  0x013b: { name: 'Artist', osint: 'Creator name or handle embedded by camera/editor' },
  0x8298: { name: 'Copyright', osint: 'Rights holder or agency attribution' },
};

const EXIF_SUB_TAGS: Record<number, { name: string; osint?: string }> = {
  0x829a: { name: 'ExposureTime' },
  0x829d: { name: 'FNumber' },
  0x8827: { name: 'ISOSpeedRatings' },
  0x9000: { name: 'ExifVersion' },
  0x9003: { name: 'DateTimeOriginal', osint: 'Original shutter capture time (chronolocation anchor)' },
  0x9004: { name: 'DateTimeDigitized' },
  0x9010: { name: 'OffsetTime', osint: 'Timezone offset reveals region' },
  0x9011: { name: 'OffsetTimeOriginal', osint: 'Capture timezone offset (UTC±HH:MM)' },
  0x920a: { name: 'FocalLength' },
  0x9286: { name: 'UserComment', osint: 'Custom notes or generator parameters' },
  0xa001: { name: 'ColorSpace' },
  0xa002: { name: 'PixelXDimension' },
  0xa003: { name: 'PixelYDimension' },
  0xa405: { name: 'FocalLengthIn35mmFilm' },
  0xa420: { name: 'ImageUniqueID', osint: 'Camera-assigned unique image identifier' },
  0xa430: { name: 'CameraOwnerName', osint: 'Owner name configured in camera firmware' },
  0xa431: { name: 'BodySerialNumber', osint: 'Unique hardware serial for cross-photo linkage' },
  0xa433: { name: 'LensMake' },
  0xa434: { name: 'LensModel' },
};

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  const end = Math.min(bytes.length, start + length);
  let out = '';
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out.trim();
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return readAscii(bytes, 0, bytes.length);
  }
}

export function detectImageFormat(bytes: Uint8Array): ImageStructureInfo['format'] {
  if (bytes.length < 4) return 'UNKNOWN';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'JPEG';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'PNG';
  if (
    bytes.length >= 12 &&
    readAscii(bytes, 0, 4) === 'RIFF' &&
    readAscii(bytes, 8, 4) === 'WEBP'
  ) {
    return 'WEBP';
  }
  if (readAscii(bytes, 0, 3) === 'GIF') return 'GIF';
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'BMP';
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return 'TIFF';
  }
  return 'UNKNOWN';
}

export function extractHexPreview(bytes: Uint8Array, maxBytes = 256): string[] {
  const lines: string[] = [];
  const limit = Math.min(bytes.length, maxBytes);
  for (let offset = 0; offset < limit; offset += 16) {
    const slice = bytes.subarray(offset, Math.min(offset + 16, limit));
    const hex = Array.from(slice)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ')
      .padEnd(47, ' ');
    const ascii = Array.from(slice)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    lines.push(`${offset.toString(16).padStart(6, '0')}  ${hex}  |${ascii}|`);
  }
  return lines;
}

export function extractPrintableStrings(bytes: Uint8Array, minLen = 6, maxResults = 80): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const scanLimit = Math.min(bytes.length, 350_000);
  let current = '';

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed.length >= minLen && !seen.has(trimmed)) {
      // Filter out high-entropy binary noise by checking vowel/alphanumeric ratio
      const alphaNum = (trimmed.match(/[a-zA-Z0-9\s:./_-]/g) ?? []).length;
      if (alphaNum / trimmed.length >= 0.78) {
        seen.add(trimmed);
        results.push(trimmed.slice(0, 140));
      }
    }
    current = '';
  };

  for (let i = 0; i < scanLimit && results.length < maxResults; i++) {
    const b = bytes[i];
    if (b >= 32 && b <= 126) {
      current += String.fromCharCode(b);
    } else if (current.length > 0) {
      flush();
    }
  }
  if (current.length > 0 && results.length < maxResults) flush();
  return results;
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triplet >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triplet >> 12) & 0x3f];
    out += i + 1 < len ? BASE64_ALPHABET[(triplet >> 6) & 0x3f] : '=';
    out += i + 2 < len ? BASE64_ALPHABET[triplet & 0x3f] : '=';
  }
  return out;
}

function base64ToUint8(b64: string): Uint8Array | null {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  if (clean.length < 16) return null;
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = Math.floor((clean.length * 3) / 4) - pad;
  if (outLen <= 0) return null;
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(clean[i]);
    const c1 = BASE64_ALPHABET.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : BASE64_ALPHABET.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : BASE64_ALPHABET.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return null;
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (p < outLen) out[p++] = (triplet >> 16) & 0xff;
    if (p < outLen) out[p++] = (triplet >> 8) & 0xff;
    if (p < outLen) out[p++] = triplet & 0xff;
  }
  return out;
}

export function parseJpegDimensions(
  bytes: Uint8Array,
): { width?: number; height?: number } {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return {};
  let off = 2;
  while (off + 4 <= bytes.length) {
    if (bytes[off] !== 0xff) {
      off++;
      continue;
    }
    while (off < bytes.length && bytes[off] === 0xff) off++;
    if (off >= bytes.length) break;
    const marker = bytes[off++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (off + 2 > bytes.length) break;
    const segLen = (bytes[off] << 8) | bytes[off + 1];
    if (segLen < 2) break;
    if (
      (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) &&
      off + 7 <= bytes.length
    ) {
      const height = (bytes[off + 3] << 8) | bytes[off + 4];
      const width = (bytes[off + 5] << 8) | bytes[off + 6];
      if (width > 0 && height > 0) return { width, height };
    }
    off += segLen;
  }
  return {};
}

/**
 * Searches raw image bytes for either an ASCII string (case-insensitive)
 * or a hex byte pattern (e.g. "FF E1", "45786966"), returning matching byte offsets.
 */
export function searchBinaryPattern(
  bytes: Uint8Array,
  query: string,
  mode: 'ascii' | 'hex',
  maxMatches = 128,
): number[] {
  const trimmed = query.trim();
  if (!trimmed || bytes.length === 0) return [];

  let needle: Uint8Array;
  if (mode === 'hex') {
    const hexClean = trimmed.replace(/^0x/i, '').replace(/[\s,:-]+/g, '');
    if (hexClean.length < 2 || hexClean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hexClean)) {
      return [];
    }
    needle = new Uint8Array(hexClean.length / 2);
    for (let i = 0; i < needle.length; i++) {
      needle[i] = parseInt(hexClean.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    const lower = trimmed.toLowerCase();
    needle = new Uint8Array(lower.length);
    for (let i = 0; i < lower.length; i++) {
      needle[i] = lower.charCodeAt(i) & 0xff;
    }
  }

  const nLen = needle.length;
  if (nLen === 0 || nLen > bytes.length) return [];

  const matches: number[] = [];
  const lastStart = bytes.length - nLen;

  if (mode === 'hex') {
    for (let i = 0; i <= lastStart; i++) {
      if (bytes[i] !== needle[0]) continue;
      let ok = true;
      for (let j = 1; j < nLen; j++) {
        if (bytes[i + j] !== needle[j]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matches.push(i);
        if (matches.length >= maxMatches) break;
      }
    }
  } else {
    for (let i = 0; i <= lastStart; i++) {
      let ok = true;
      for (let j = 0; j < nLen; j++) {
        let b = bytes[i + j];
        if (b >= 65 && b <= 90) b += 32; // ASCII lowercase fold
        if (b !== needle[j]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matches.push(i);
        if (matches.length >= maxMatches) break;
      }
    }
  }

  return matches;
}

function readTiffValue(
  view: DataView,
  bytes: Uint8Array,
  tiffStart: number,
  entryOffset: number,
  littleEndian: boolean,
): { type: number; count: number; value: unknown } {
  const type = view.getUint16(entryOffset + 2, littleEndian);
  const count = view.getUint32(entryOffset + 4, littleEndian);
  const typeSizes: Record<number, number> = {
    1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8,
  };
  const unitSize = typeSizes[type] ?? 1;
  const totalBytes = unitSize * count;
  const valOffset =
    totalBytes <= 4
      ? entryOffset + 8
      : tiffStart + view.getUint32(entryOffset + 8, littleEndian);

  if (valOffset < 0 || valOffset + totalBytes > bytes.length) {
    return { type, count, value: null };
  }

  if (type === 2) {
    return { type, count, value: readAscii(bytes, valOffset, count) };
  }
  if (type === 3) {
    if (count === 1) return { type, count, value: view.getUint16(valOffset, littleEndian) };
    const arr: number[] = [];
    for (let i = 0; i < Math.min(count, 8); i++) {
      arr.push(view.getUint16(valOffset + i * 2, littleEndian));
    }
    return { type, count, value: arr };
  }
  if (type === 4) {
    if (count === 1) return { type, count, value: view.getUint32(valOffset, littleEndian) };
    const arr: number[] = [];
    for (let i = 0; i < Math.min(count, 8); i++) {
      arr.push(view.getUint32(valOffset + i * 4, littleEndian));
    }
    return { type, count, value: arr };
  }
  if (type === 5 || type === 10) {
    const readRational = (off: number): [number, number] => {
      const num = type === 5 ? view.getUint32(off, littleEndian) : view.getInt32(off, littleEndian);
      const den = type === 5 ? view.getUint32(off + 4, littleEndian) : view.getInt32(off + 4, littleEndian);
      return [num, den];
    };
    if (count === 1) return { type, count, value: readRational(valOffset) };
    const arr: Array<[number, number]> = [];
    for (let i = 0; i < Math.min(count, 6); i++) {
      arr.push(readRational(valOffset + i * 8));
    }
    return { type, count, value: arr };
  }
  if (type === 7 || type === 1) {
    const slice = bytes.subarray(valOffset, Math.min(valOffset + count, bytes.length));
    if (slice.length >= 8 && readAscii(slice, 0, 5) === 'ASCII') {
      return { type, count, value: readAscii(slice, 8, slice.length - 8) };
    }
    return { type, count, value: readAscii(slice, 0, slice.length) };
  }
  return { type, count, value: null };
}

function buildEmbeddedThumbnail(
  source: EmbeddedThumbnailInfo['source'],
  thumbBytes: Uint8Array,
  byteOffset: number,
  entries: MetadataEntry[],
  binarySegments?: BinarySegment[],
): EmbeddedThumbnailInfo | undefined {
  if (thumbBytes.length < 32) return undefined;
  // Require valid JPEG SOI signature
  if (thumbBytes[0] !== 0xff || thumbBytes[1] !== 0xd8) return undefined;

  const dims = parseJpegDimensions(thumbBytes);
  const md5 = computeMd5(thumbBytes);
  const dataUrl = `data:image/jpeg;base64,${uint8ToBase64(thumbBytes)}`;

  entries.push({
    group: 'EXIF',
    tag: 'ThumbnailSource',
    value: source,
    osintRelevance: 'Camera-generated preview embedded inside metadata — compare against main image for cropping or tampering',
  });
  entries.push({
    group: 'EXIF',
    tag: 'ThumbnailOffset',
    value: `0x${byteOffset.toString(16).toUpperCase().padStart(6, '0')} (${byteOffset.toLocaleString()} B)`,
  });
  entries.push({
    group: 'EXIF',
    tag: 'ThumbnailSize',
    value: `${thumbBytes.length.toLocaleString()} bytes`,
  });
  if (dims.width && dims.height) {
    entries.push({
      group: 'EXIF',
      tag: 'ThumbnailDimensions',
      value: `${dims.width} × ${dims.height}`,
      osintRelevance: 'Compare aspect ratio against main image dimensions to spot post-capture crops',
    });
  }

  if (binarySegments && byteOffset >= 0) {
    binarySegments.push({
      id: `seg-thumb-${byteOffset}`,
      marker: 'IFD THUMB',
      name: `Embedded Thumbnail (${source})`,
      category: 'thumbnail',
      offset: byteOffset,
      length: thumbBytes.length,
      detail: `${dims.width && dims.height ? `${dims.width}×${dims.height} JPEG · ` : ''}${thumbBytes.length.toLocaleString()} B · MD5 ${md5.slice(0, 10)}…`,
    });
  }

  return {
    source,
    byteOffset,
    byteLength: thumbBytes.length,
    mimeType: 'image/jpeg',
    dataUrl,
    width: dims.width,
    height: dims.height,
    md5,
  };
}

function parseTiffExif(
  bytes: Uint8Array,
  tiffStart: number,
  segmentEnd: number,
  entries: MetadataEntry[],
  binarySegments: BinarySegment[],
): {
  gps: GpsData | null;
  cameraMake?: string;
  cameraModel?: string;
  software?: string;
  dateTimeOriginal?: string;
  offsetTimeOriginal?: string;
  artist?: string;
  copyright?: string;
  embeddedThumbnail?: EmbeddedThumbnailInfo;
} {
  const result: {
    gps: GpsData | null;
    cameraMake?: string;
    cameraModel?: string;
    software?: string;
    dateTimeOriginal?: string;
    offsetTimeOriginal?: string;
    artist?: string;
    copyright?: string;
    embeddedThumbnail?: EmbeddedThumbnailInfo;
  } = { gps: null };

  const safeEnd = Math.min(bytes.length, segmentEnd);
  if (tiffStart + 8 > safeEnd) return result;
  const byteOrder = readAscii(bytes, tiffStart, 2);
  if (byteOrder !== 'II' && byteOrder !== 'MM') return result;
  const littleEndian = byteOrder === 'II';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(tiffStart + 2, littleEndian) !== 42) return result;

  binarySegments.push({
    id: `seg-tiff-${tiffStart}`,
    marker: byteOrder,
    name: `TIFF Header (${littleEndian ? 'Little-Endian II' : 'Big-Endian MM'})`,
    category: 'exif',
    offset: tiffStart,
    length: 8,
    detail: `TIFF magic 42 · Byte order ${byteOrder}`,
  });

  const ifd0Rel = view.getUint32(tiffStart + 4, littleEndian);
  const ifd0Offset = tiffStart + ifd0Rel;
  if (ifd0Offset + 2 > safeEnd) return result;

  let exifIfdPointer = 0;
  let gpsIfdPointer = 0;
  let ifd1Pointer = 0;

  interface ThumbCandidate {
    source: EmbeddedThumbnailInfo['source'];
    relOffset?: number;
    length?: number;
    stripOffset?: number;
    stripLength?: number;
  }
  const thumbCandidates: ThumbCandidate[] = [];

  const readIfd = (
    offset: number,
    tagMap: Record<number, { name: string; osint?: string }>,
    group: MetadataEntry['group'],
    ifdLabel: string,
    thumbSource: EmbeddedThumbnailInfo['source'],
  ): number => {
    if (offset < tiffStart || offset + 2 > safeEnd) return 0;
    const count = view.getUint16(offset, littleEndian);
    const ifdByteLen = Math.min(safeEnd - offset, 2 + count * 12 + 4);
    binarySegments.push({
      id: `seg-${ifdLabel.toLowerCase().replace(/\s+/g, '-')}-${offset}`,
      marker: ifdLabel,
      name: `${ifdLabel} Directory (${count} entries)`,
      category: 'exif',
      offset,
      length: ifdByteLen,
      detail: `${count} TIFF directory entries starting at 0x${offset.toString(16).toUpperCase()}`,
    });

    const candidate: ThumbCandidate = { source: thumbSource };

    for (let i = 0; i < count; i++) {
      const entryOff = offset + 2 + i * 12;
      if (entryOff + 12 > safeEnd) break;
      const tagId = view.getUint16(entryOff, littleEndian);
      if (tagId === 0x8769) {
        exifIfdPointer = tiffStart + view.getUint32(entryOff + 8, littleEndian);
        continue;
      }
      if (tagId === 0x8825) {
        gpsIfdPointer = tiffStart + view.getUint32(entryOff + 8, littleEndian);
        continue;
      }
      if (tagId === 0x0201) {
        const p = readTiffValue(view, bytes, tiffStart, entryOff, littleEndian);
        if (typeof p.value === 'number') candidate.relOffset = p.value;
        continue;
      }
      if (tagId === 0x0202) {
        const p = readTiffValue(view, bytes, tiffStart, entryOff, littleEndian);
        if (typeof p.value === 'number') candidate.length = p.value;
        continue;
      }
      if (tagId === 0x0111) {
        const p = readTiffValue(view, bytes, tiffStart, entryOff, littleEndian);
        if (typeof p.value === 'number') candidate.stripOffset = p.value;
        continue;
      }
      if (tagId === 0x0117) {
        const p = readTiffValue(view, bytes, tiffStart, entryOff, littleEndian);
        if (typeof p.value === 'number') candidate.stripLength = p.value;
        continue;
      }

      const def = tagMap[tagId];
      if (!def) continue;
      const parsed = readTiffValue(view, bytes, tiffStart, entryOff, littleEndian);
      if (parsed.value === null || parsed.value === '') continue;

      let display = '';
      if (
        Array.isArray(parsed.value) &&
        parsed.value.length === 2 &&
        typeof parsed.value[0] === 'number' &&
        (parsed.type === 5 || parsed.type === 10)
      ) {
        const [num, den] = parsed.value as [number, number];
        if (tagId === 0x829a) {
          display =
            num < den && num > 0
              ? `1/${Math.round(den / num)} s`
              : `${(num / Math.max(den, 1)).toFixed(2)} s`;
        } else if (tagId === 0x829d) {
          display = `f/${(num / Math.max(den, 1)).toFixed(1)}`;
        } else if (tagId === 0x920a) {
          display = `${(num / Math.max(den, 1)).toFixed(1)} mm`;
        } else {
          display = den === 1 ? `${num}` : `${(num / Math.max(den, 1)).toFixed(2)}`;
        }
      } else {
        display = String(parsed.value);
      }

      if (!display) continue;
      entries.push({
        group,
        tag: def.name,
        value: display,
        osintRelevance: def.osint,
      });

      if (tagId === 0x010f) result.cameraMake = display;
      if (tagId === 0x0110) result.cameraModel = display;
      if (tagId === 0x0131) result.software = display;
      if (tagId === 0x013b) result.artist = display;
      if (tagId === 0x8298) result.copyright = display;
      if (tagId === 0x9003) result.dateTimeOriginal = display;
      if (tagId === 0x9011 || (tagId === 0x9010 && !result.offsetTimeOriginal)) {
        result.offsetTimeOriginal = display;
      }
    }

    if (
      (candidate.relOffset !== undefined && candidate.length !== undefined) ||
      (candidate.stripOffset !== undefined && candidate.stripLength !== undefined)
    ) {
      thumbCandidates.push(candidate);
    }

    const nextIfdFieldOff = offset + 2 + count * 12;
    if (nextIfdFieldOff + 4 <= safeEnd) {
      const nextRel = view.getUint32(nextIfdFieldOff, littleEndian);
      if (nextRel > 0 && tiffStart + nextRel < safeEnd) {
        return tiffStart + nextRel;
      }
    }
    return 0;
  };

  ifd1Pointer = readIfd(ifd0Offset, EXIF_IFD0_TAGS, 'EXIF', 'IFD0', 'EXIF IFD0');
  if (exifIfdPointer > tiffStart) {
    readIfd(exifIfdPointer, EXIF_SUB_TAGS, 'Camera', 'ExifIFD', 'ExifIFD');
  }
  if (ifd1Pointer > tiffStart && ifd1Pointer !== ifd0Offset) {
    readIfd(ifd1Pointer, {}, 'EXIF', 'IFD1', 'EXIF IFD1');
  }

  // Prioritize IFD1 over IFD0 and ExifIFD
  thumbCandidates.sort((a, b) => {
    const rank = (s: EmbeddedThumbnailInfo['source']) =>
      s === 'EXIF IFD1' ? 0 : s === 'EXIF IFD0' ? 1 : 2;
    return rank(a.source) - rank(b.source);
  });

  for (const cand of thumbCandidates) {
    const rel = cand.relOffset ?? cand.stripOffset;
    const len = cand.length ?? cand.stripLength;
    if (rel === undefined || len === undefined || len < 32) continue;
    const absOff = tiffStart + rel;
    if (absOff >= tiffStart && absOff + len <= safeEnd) {
      const slice = bytes.subarray(absOff, absOff + len);
      const built = buildEmbeddedThumbnail(cand.source, slice, absOff, entries, binarySegments);
      if (built) {
        result.embeddedThumbnail = built;
        break;
      }
    }
  }

  // Fallback: carve embedded JPEG (FF D8 FF ... FF D9) directly from APP1 EXIF buffer
  if (!result.embeddedThumbnail && safeEnd - tiffStart > 160) {
    for (let i = tiffStart + 12; i < safeEnd - 64; i++) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
        for (let j = safeEnd - 2; j > i + 64; j--) {
          if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
            const carved = bytes.subarray(i, j + 2);
            const built = buildEmbeddedThumbnail(
              'APP1 Carved JPEG',
              carved,
              i,
              entries,
              binarySegments,
            );
            if (built) {
              result.embeddedThumbnail = built;
            }
            break;
          }
        }
        if (result.embeddedThumbnail) break;
      }
    }
  }

  if (gpsIfdPointer > tiffStart && gpsIfdPointer + 2 <= safeEnd) {
    const gpsCount = view.getUint16(gpsIfdPointer, littleEndian);
    binarySegments.push({
      id: `seg-gps-${gpsIfdPointer}`,
      marker: 'GPS IFD',
      name: `GPS Sub-IFD (${gpsCount} entries)`,
      category: 'exif',
      offset: gpsIfdPointer,
      length: Math.min(safeEnd - gpsIfdPointer, 2 + gpsCount * 12 + 4),
      detail: `${gpsCount} geolocation tags`,
    });

    let latRef = 'N';
    let lonRef = 'E';
    let latRats: Array<[number, number]> | null = null;
    let lonRats: Array<[number, number]> | null = null;
    let altVal: number | undefined;
    let altRef: 'Above Sea Level' | 'Below Sea Level' = 'Above Sea Level';
    let imgDir: number | undefined;
    let imgDirRef: 'True North' | 'Magnetic North' = 'True North';
    let gpsDate: string | undefined;
    let gpsTime: string | undefined;

    for (let i = 0; i < gpsCount; i++) {
      const entryOff = gpsIfdPointer + 2 + i * 12;
      if (entryOff + 12 > safeEnd) break;
      const tagId = view.getUint16(entryOff, littleEndian);
      const parsed = readTiffValue(view, bytes, tiffStart, entryOff, littleEndian);
      if (tagId === 1 && typeof parsed.value === 'string') latRef = parsed.value.toUpperCase();
      if (tagId === 2 && Array.isArray(parsed.value)) latRats = parsed.value as Array<[number, number]>;
      if (tagId === 3 && typeof parsed.value === 'string') lonRef = parsed.value.toUpperCase();
      if (tagId === 4 && Array.isArray(parsed.value)) lonRats = parsed.value as Array<[number, number]>;
      if (tagId === 5 && typeof parsed.value === 'number') {
        altRef = parsed.value === 1 ? 'Below Sea Level' : 'Above Sea Level';
      }
      if (tagId === 6 && Array.isArray(parsed.value) && typeof parsed.value[0] === 'number') {
        const [n, d] = parsed.value as [number, number];
        altVal = Number((n / Math.max(d, 1)).toFixed(1));
      }
      if (tagId === 7 && Array.isArray(parsed.value) && parsed.value.length === 3) {
        const [h, m, s] = parsed.value as Array<[number, number]>;
        const hh = Math.floor(h[0] / Math.max(h[1], 1));
        const mm = Math.floor(m[0] / Math.max(m[1], 1));
        const ss = Math.floor(s[0] / Math.max(s[1], 1));
        gpsTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')} UTC`;
      }
      if (tagId === 16 && typeof parsed.value === 'string') {
        imgDirRef = parsed.value.toUpperCase() === 'M' ? 'Magnetic North' : 'True North';
      }
      if (tagId === 17 && Array.isArray(parsed.value) && typeof parsed.value[0] === 'number') {
        const [n, d] = parsed.value as [number, number];
        imgDir = Number((n / Math.max(d, 1)).toFixed(1));
      }
      if (tagId === 29 && typeof parsed.value === 'string') gpsDate = parsed.value;
    }

    if (latRats && latRats.length === 3 && lonRats && lonRats.length === 3) {
      const toDec = (r: Array<[number, number]>, ref: string) => {
        const d = r[0][0] / Math.max(r[0][1], 1);
        const m = r[1][0] / Math.max(r[1][1], 1);
        const s = r[2][0] / Math.max(r[2][1], 1);
        const dec = d + m / 60 + s / 3600;
        return ref === 'S' || ref === 'W' ? -dec : dec;
      };
      const latitude = Number(toDec(latRats, latRef).toFixed(6));
      const longitude = Number(toDec(lonRats, lonRef).toFixed(6));
      if (!Number.isNaN(latitude) && !Number.isNaN(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
        result.gps = {
          latitude,
          longitude,
          altitude: altVal,
          altitudeRef: altVal !== undefined ? altRef : undefined,
          imgDirection: imgDir,
          imgDirectionRef: imgDir !== undefined ? imgDirRef : undefined,
          timestamp: gpsTime,
          datestamp: gpsDate,
        };
        entries.push({
          group: 'GPS',
          tag: 'GPSPosition',
          value: `${latitude.toFixed(6)}, ${longitude.toFixed(6)} (${formatDms(latitude, true)} ${formatDms(longitude, false)})`,
          osintRelevance: 'Exact embedded GPS coordinates — pivot directly to Maps & Street View',
        });
        if (altVal !== undefined) {
          entries.push({ group: 'GPS', tag: 'GPSAltitude', value: `${altVal} m (${altRef})` });
        }
        if (imgDir !== undefined) {
          entries.push({
            group: 'GPS',
            tag: 'GPSImgDirection',
            value: `${imgDir}° (${imgDirRef})`,
            osintRelevance: 'Camera compass bearing narrows exact street viewpoint',
          });
        }
        if (gpsDate || gpsTime) {
          entries.push({
            group: 'GPS',
            tag: 'GPSDateTime',
            value: [gpsDate, gpsTime].filter(Boolean).join(' '),
            osintRelevance: 'Satellite UTC timestamp for shadow chronolocation',
          });
        }
      }
    }
  }

  return result;
}

function parseXmpPacket(
  xml: string,
  entries: MetadataEntry[],
  packetOffset = 0,
): { creatorTool?: string; keywords: string[]; xmpThumbnail?: EmbeddedThumbnailInfo } {
  const keywords: string[] = [];
  let creatorTool: string | undefined;
  let xmpThumbnail: EmbeddedThumbnailInfo | undefined;

  const extractAttrOrTag = (patterns: RegExp[]): string | null => {
    for (const re of patterns) {
      const m = xml.match(re);
      if (m && m[1]?.trim()) return m[1].trim();
    }
    return null;
  };

  const fields: Array<{ label: string; patterns: RegExp[]; osint?: string }> = [
    {
      label: 'XMP:CreatorTool',
      patterns: [/xmp:CreatorTool="([^"]+)"/i, /<xmp:CreatorTool>([^<]+)<\/xmp:CreatorTool>/i],
      osint: 'Authoring or post-processing software',
    },
    {
      label: 'XMP:CreateDate',
      patterns: [/xmp:CreateDate="([^"]+)"/i, /<xmp:CreateDate>([^<]+)<\/xmp:CreateDate>/i],
    },
    {
      label: 'XMP:ModifyDate',
      patterns: [/xmp:ModifyDate="([^"]+)"/i, /<xmp:ModifyDate>([^<]+)<\/xmp:ModifyDate>/i],
      osint: 'Compare against DateTimeOriginal for post-capture edits',
    },
    {
      label: 'XMP:HistoryAgent',
      patterns: [/stEvt:softwareAgent="([^"]+)"/i, /<stEvt:softwareAgent>([^<]+)<\/stEvt:softwareAgent>/i],
      osint: 'Edit history log showing software used to modify file',
    },
    {
      label: 'DC:Description',
      patterns: [/<dc:description[\s\S]*?<rdf:li[^>]*>([^<]+)<\/rdf:li>/i],
    },
    {
      label: 'DC:Creator',
      patterns: [/<dc:creator[\s\S]*?<rdf:li[^>]*>([^<]+)<\/rdf:li>/i],
      osint: 'Author/photographer name for OSINT attribution',
    },
    {
      label: 'Photoshop:City',
      patterns: [/photoshop:City="([^"]+)"/i, /<photoshop:City>([^<]+)<\/photoshop:City>/i],
    },
    {
      label: 'Photoshop:Country',
      patterns: [/photoshop:Country="([^"]+)"/i, /<photoshop:Country>([^<]+)<\/photoshop:Country>/i],
    },
  ];

  for (const field of fields) {
    const val = extractAttrOrTag(field.patterns);
    if (val) {
      if (field.label === 'XMP:CreatorTool') creatorTool = val;
      entries.push({
        group: 'XMP',
        tag: field.label,
        value: val,
        osintRelevance: field.osint,
      });
    }
  }

  const subjectMatch = xml.match(/<dc:subject[\s\S]*?<\/dc:subject>/i);
  if (subjectMatch) {
    const liMatches = subjectMatch[0].matchAll(/<rdf:li[^>]*>([^<]+)<\/rdf:li>/gi);
    for (const m of liMatches) {
      if (m[1]?.trim()) keywords.push(m[1].trim());
    }
    if (keywords.length > 0) {
      entries.push({
        group: 'XMP',
        tag: 'DC:Subject',
        value: keywords.join(', '),
      });
    }
  }

  const xmpThumbMatch = xml.match(/<xmpGImg:image>([\s\S]*?)<\/xmpGImg:image>/i);
  if (xmpThumbMatch?.[1]) {
    const decoded = base64ToUint8(xmpThumbMatch[1].replace(/&#xA;|&#10;/gi, ''));
    if (decoded) {
      xmpThumbnail = buildEmbeddedThumbnail('XMP Thumbnail', decoded, packetOffset, entries);
    }
  }

  return { creatorTool, keywords, xmpThumbnail };
}

function parseIptcIim(
  bytes: Uint8Array,
  entries: MetadataEntry[],
): { headline?: string; city?: string; country?: string; keywords: string[] } {
  const tagNames: Record<number, string> = {
    5: 'ObjectName',
    25: 'Keywords',
    55: 'DateCreated',
    80: 'By-line',
    90: 'City',
    95: 'Province-State',
    101: 'Country',
    105: 'Headline',
    110: 'Credit',
    115: 'Source',
    116: 'CopyrightNotice',
    120: 'Caption-Abstract',
  };

  let headline: string | undefined;
  let city: string | undefined;
  let country: string | undefined;
  const keywords: string[] = [];

  for (let i = 0; i < bytes.length - 5; i++) {
    if (bytes[i] === 0x1c && bytes[i + 1] === 0x02) {
      const dataset = bytes[i + 2];
      const len = (bytes[i + 3] << 8) | bytes[i + 4];
      if (len > 0 && i + 5 + len <= bytes.length) {
        const val = decodeUtf8(bytes.subarray(i + 5, i + 5 + len)).trim();
        const name = tagNames[dataset];
        if (name && val) {
          if (dataset === 25) {
            keywords.push(val);
          } else {
            entries.push({ group: 'IPTC', tag: `IPTC:${name}`, value: val });
            if (dataset === 105) headline = val;
            if (dataset === 90) city = val;
            if (dataset === 101) country = val;
          }
        }
        i += 4 + len;
      }
    }
  }

  if (keywords.length > 0) {
    entries.push({ group: 'IPTC', tag: 'IPTC:Keywords', value: keywords.join(', ') });
  }

  return { headline, city, country, keywords };
}

/**
 * Main binary parser supporting JPEG (EXIF, GPS, XMP, IPTC, COM, DQT, EOI trailing),
 * PNG (IHDR, tEXt, iTXt, eXIf, pHYs, tIME), WebP (RIFF EXIF/XMP/VP8X), and TIFF.
 */
export function parseImageMetadata(
  buffer: ArrayBuffer,
  fileName: string,
  mimeType = 'application/octet-stream',
): ParsedImageMetadata {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const format = detectImageFormat(bytes);

  const structure: ImageStructureInfo = {
    format,
    mimeType,
    byteLength: bytes.byteLength,
    segments: [],
    dqtTables: 0,
    hasExif: false,
    hasXmp: false,
    hasIptc: false,
    hasIcc: false,
    hasC2pa: false,
    trailingBytes: 0,
    comments: [],
  };

  const entries: MetadataEntry[] = [
    { group: 'File', tag: 'FileName', value: fileName },
    { group: 'File', tag: 'DetectedFormat', value: format },
    { group: 'File', tag: 'FileSize', value: `${bytes.byteLength.toLocaleString()} bytes` },
  ];

  let gps: GpsData | null = null;
  let cameraMake: string | undefined;
  let cameraModel: string | undefined;
  let software: string | undefined;
  let dateTimeOriginal: string | undefined;
  let offsetTimeOriginal: string | undefined;
  let artist: string | undefined;
  let copyright: string | undefined;
  let headline: string | undefined;
  let city: string | undefined;
  let country: string | undefined;
  let rawXmp: string | undefined;
  let embeddedThumbnail: EmbeddedThumbnailInfo | undefined;
  const keywordSet = new Set<string>();
  const binarySegments: BinarySegment[] = [];

  if (format === 'JPEG') {
    binarySegments.push({
      id: 'seg-soi-0',
      marker: 'FF D8',
      name: 'SOI (Start of Image)',
      category: 'container',
      offset: 0,
      length: 2,
      detail: 'JPEG magic header signature',
    });

    let offset = 2;
    let dqtIdx = 0;
    let dhtIdx = 0;
    while (offset + 2 <= bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      const markerStart = offset;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      const markerHex = `FF ${marker.toString(16).toUpperCase().padStart(2, '0')}`;

      if (marker === 0xd9) {
        structure.segments.push('EOI');
        binarySegments.push({
          id: `seg-eoi-${markerStart}`,
          marker: 'FF D9',
          name: 'EOI (End of Image)',
          category: 'container',
          offset: markerStart,
          length: 2,
          detail: 'JPEG end-of-stream marker',
        });
        structure.trailingBytes = Math.max(0, bytes.length - offset);
        if (structure.trailingBytes > 0) {
          binarySegments.push({
            id: `seg-trailing-${offset}`,
            marker: 'TRAIL',
            name: 'Trailing Payload After EOI',
            category: 'warning',
            offset,
            length: structure.trailingBytes,
            detail: `${structure.trailingBytes.toLocaleString()} bytes appended after JPEG EOI`,
          });
        }
        break;
      }
      if (marker === 0xda) {
        structure.segments.push('SOS');
        let eoiPos = -1;
        for (let tail = bytes.length - 2; tail >= offset; tail--) {
          if (bytes[tail] === 0xff && bytes[tail + 1] === 0xd9) {
            eoiPos = tail;
            structure.trailingBytes = Math.max(0, bytes.length - (tail + 2));
            break;
          }
        }
        const scanLen = eoiPos > markerStart ? eoiPos - markerStart : bytes.length - markerStart;
        binarySegments.push({
          id: `seg-sos-${markerStart}`,
          marker: 'FF DA',
          name: 'SOS (Entropy-Coded Scan Data)',
          category: 'image',
          offset: markerStart,
          length: scanLen,
          detail: `Compressed DCT image payload (${scanLen.toLocaleString()} B)`,
        });
        if (eoiPos >= 0) {
          binarySegments.push({
            id: `seg-eoi-${eoiPos}`,
            marker: 'FF D9',
            name: 'EOI (End of Image)',
            category: 'container',
            offset: eoiPos,
            length: 2,
            detail: 'JPEG end-of-stream marker',
          });
          if (structure.trailingBytes > 0) {
            binarySegments.push({
              id: `seg-trailing-${eoiPos + 2}`,
              marker: 'TRAIL',
              name: 'Trailing Payload After EOI',
              category: 'warning',
              offset: eoiPos + 2,
              length: structure.trailingBytes,
              detail: `${structure.trailingBytes.toLocaleString()} bytes appended after JPEG EOI`,
            });
          }
        }
        break;
      }
      if (offset + 2 > bytes.length) break;
      const segLen = view.getUint16(offset, false);
      const dataStart = offset + 2;
      const dataEnd = Math.min(bytes.length, offset + segLen);
      const fullSegLen = dataEnd - markerStart;
      const segBytes = bytes.subarray(dataStart, dataEnd);

      if (marker >= 0xe0 && marker <= 0xef) {
        const appIdx = marker - 0xe0;
        const headerStr = readAscii(segBytes, 0, Math.min(32, segBytes.length));
        structure.segments.push(`APP${appIdx}${headerStr ? `(${headerStr.slice(0, 12)})` : ''}`);

        if (marker === 0xe1 && readAscii(segBytes, 0, 4) === 'Exif') {
          structure.hasExif = true;
          binarySegments.push({
            id: `seg-app1-exif-${markerStart}`,
            marker: 'APP1 · FF E1',
            name: 'APP1 (EXIF / TIFF)',
            category: 'exif',
            offset: markerStart,
            length: fullSegLen,
            detail: `EXIF container (${fullSegLen.toLocaleString()} B) with TIFF IFDs`,
          });
          const exifRes = parseTiffExif(bytes, dataStart + 6, dataEnd, entries, binarySegments);
          if (exifRes.gps) gps = exifRes.gps;
          cameraMake = exifRes.cameraMake ?? cameraMake;
          cameraModel = exifRes.cameraModel ?? cameraModel;
          software = exifRes.software ?? software;
          dateTimeOriginal = exifRes.dateTimeOriginal ?? dateTimeOriginal;
          offsetTimeOriginal = exifRes.offsetTimeOriginal ?? offsetTimeOriginal;
          artist = exifRes.artist ?? artist;
          copyright = exifRes.copyright ?? copyright;
          if (!embeddedThumbnail && exifRes.embeddedThumbnail) {
            embeddedThumbnail = exifRes.embeddedThumbnail;
          }
        } else if (marker === 0xe1 && headerStr.includes('http://ns.adobe.com/xap/1.0/')) {
          structure.hasXmp = true;
          binarySegments.push({
            id: `seg-app1-xmp-${markerStart}`,
            marker: 'APP1 · FF E1',
            name: 'APP1 (XMP XML)',
            category: 'xmp',
            offset: markerStart,
            length: fullSegLen,
            detail: `Adobe XMP RDF/XML packet (${fullSegLen.toLocaleString()} B)`,
          });
          const xmlStart = segBytes.indexOf(0) + 1;
          rawXmp = decodeUtf8(segBytes.subarray(xmlStart));
          const xmpRes = parseXmpPacket(rawXmp, entries, dataStart + xmlStart);
          if (!software && xmpRes.creatorTool) software = xmpRes.creatorTool;
          xmpRes.keywords.forEach((k) => keywordSet.add(k));
          if (!embeddedThumbnail && xmpRes.xmpThumbnail) {
            embeddedThumbnail = xmpRes.xmpThumbnail;
          }
        } else if (marker === 0xed) {
          structure.hasIptc = true;
          binarySegments.push({
            id: `seg-app13-iptc-${markerStart}`,
            marker: 'APP13 · FF ED',
            name: 'APP13 (IPTC / Photoshop)',
            category: 'iptc',
            offset: markerStart,
            length: fullSegLen,
            detail: `Photoshop / IPTC-IIM metadata records (${fullSegLen.toLocaleString()} B)`,
          });
          const iptcRes = parseIptcIim(segBytes, entries);
          headline = iptcRes.headline ?? headline;
          city = iptcRes.city ?? city;
          country = iptcRes.country ?? country;
          iptcRes.keywords.forEach((k) => keywordSet.add(k));
        } else if (marker === 0xe2 && headerStr.startsWith('ICC_PROFILE')) {
          structure.hasIcc = true;
          binarySegments.push({
            id: `seg-app2-icc-${markerStart}`,
            marker: 'APP2 · FF E2',
            name: 'APP2 (ICC Color Profile)',
            category: 'container',
            offset: markerStart,
            length: fullSegLen,
            detail: `Embedded ICC color space profile (${fullSegLen.toLocaleString()} B)`,
          });
        } else if (marker === 0xeb && (headerStr.includes('c2pa') || headerStr.includes('jumb'))) {
          structure.hasC2pa = true;
          binarySegments.push({
            id: `seg-app11-c2pa-${markerStart}`,
            marker: 'APP11 · FF EB',
            name: 'APP11 (C2PA / JUMBF)',
            category: 'xmp',
            offset: markerStart,
            length: fullSegLen,
            detail: `Content Credentials provenance box (${fullSegLen.toLocaleString()} B)`,
          });
        } else {
          binarySegments.push({
            id: `seg-app${appIdx}-${markerStart}`,
            marker: `APP${appIdx} · ${markerHex}`,
            name: `APP${appIdx}${headerStr ? ` (${headerStr.slice(0, 16)})` : ''}`,
            category: 'container',
            offset: markerStart,
            length: fullSegLen,
            detail: `Application marker segment (${fullSegLen.toLocaleString()} B)`,
          });
        }
      } else if (marker === 0xdb) {
        structure.dqtTables++;
        dqtIdx++;
        structure.segments.push('DQT');
        binarySegments.push({
          id: `seg-dqt-${dqtIdx}-${markerStart}`,
          marker: 'DQT · FF DB',
          name: `DQT #${dqtIdx} (Quantization Table)`,
          category: 'image',
          offset: markerStart,
          length: fullSegLen,
          detail: `JPEG quantization matrix (${fullSegLen.toLocaleString()} B)`,
        });
      } else if (marker === 0xc4) {
        dhtIdx++;
        binarySegments.push({
          id: `seg-dht-${dhtIdx}-${markerStart}`,
          marker: 'DHT · FF C4',
          name: `DHT #${dhtIdx} (Huffman Table)`,
          category: 'image',
          offset: markerStart,
          length: fullSegLen,
          detail: `Entropy coding table (${fullSegLen.toLocaleString()} B)`,
        });
      } else if (marker === 0xc0 || marker === 0xc2) {
        structure.segments.push(marker === 0xc0 ? 'SOF0(Baseline)' : 'SOF2(Progressive)');
        if (segBytes.length >= 5) {
          structure.height = (segBytes[1] << 8) | segBytes[2];
          structure.width = (segBytes[3] << 8) | segBytes[4];
          entries.push({
            group: 'Structure',
            tag: 'JPEG Encoding',
            value: `${marker === 0xc0 ? 'Baseline DCT' : 'Progressive DCT'} (${structure.width} × ${structure.height})`,
          });
        }
        binarySegments.push({
          id: `seg-sof-${markerStart}`,
          marker: marker === 0xc0 ? 'SOF0 · FF C0' : 'SOF2 · FF C2',
          name: marker === 0xc0 ? 'SOF0 (Baseline Frame)' : 'SOF2 (Progressive Frame)',
          category: 'image',
          offset: markerStart,
          length: fullSegLen,
          detail: `${structure.width ?? '?'} × ${structure.height ?? '?'} frame header (${fullSegLen} B)`,
        });
      } else if (marker === 0xfe) {
        const comment = decodeUtf8(segBytes).trim();
        binarySegments.push({
          id: `seg-com-${markerStart}`,
          marker: 'COM · FF FE',
          name: 'COM (JPEG Comment)',
          category: 'iptc',
          offset: markerStart,
          length: fullSegLen,
          detail: comment ? comment.slice(0, 64) : `Comment segment (${fullSegLen} B)`,
        });
        if (comment) {
          structure.comments.push(comment);
          entries.push({
            group: 'Structure',
            tag: 'JPEG Comment (COM)',
            value: comment,
            osintRelevance: 'Embedded comment text from encoder or editor',
          });
        }
      }

      offset = dataEnd;
    }
  } else if (format === 'PNG') {
    binarySegments.push({
      id: 'seg-png-sig-0',
      marker: 'PNG SIG',
      name: 'PNG 8-Byte Signature',
      category: 'container',
      offset: 0,
      length: 8,
      detail: '89 50 4E 47 0D 0A 1A 0A',
    });

    let offset = 8;
    let idatCount = 0;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset, false);
      const chunkType = readAscii(bytes, offset + 4, 4);
      const dataStart = offset + 8;
      const dataEnd = Math.min(bytes.length, dataStart + length);
      const fullChunkLen = Math.min(bytes.length - offset, length + 12);
      structure.segments.push(chunkType);

      if (chunkType !== 'IDAT' || idatCount < 2) {
        binarySegments.push({
          id: `seg-png-${chunkType}-${offset}`,
          marker: chunkType,
          name: `PNG ${chunkType} Chunk`,
          category:
            chunkType === 'eXIf'
              ? 'exif'
              : chunkType === 'tEXt' || chunkType === 'iTXt'
                ? 'xmp'
                : chunkType === 'IDAT'
                  ? 'image'
                  : 'container',
          offset,
          length: fullChunkLen,
          detail: `${length.toLocaleString()} B payload + 12 B framing/CRC`,
        });
      }
      if (chunkType === 'IDAT') idatCount++;

      if (chunkType === 'IHDR' && length >= 13) {
        structure.width = view.getUint32(dataStart, false);
        structure.height = view.getUint32(dataStart + 4, false);
        const bitDepth = bytes[dataStart + 8];
        const colorType = bytes[dataStart + 9];
        entries.push({
          group: 'PNG',
          tag: 'IHDR',
          value: `${structure.width} × ${structure.height}, ${bitDepth}-bit, colorType=${colorType}`,
        });
      } else if (chunkType === 'tEXt' || chunkType === 'iTXt') {
        const chunkBytes = bytes.subarray(dataStart, dataEnd);
        const sep = chunkBytes.indexOf(0);
        if (sep > 0) {
          const key = readAscii(chunkBytes, 0, sep);
          const val = decodeUtf8(chunkBytes.subarray(sep + 1)).replace(/\0+/g, ' ').trim();
          if (key && val) {
            entries.push({
              group: 'PNG',
              tag: `PNG:${key}`,
              value: val.slice(0, 320),
              osintRelevance:
                /parameters|prompt|software|comment|xml/i.test(key)
                  ? 'PNG text chunk often stores AI generation prompts or editor provenance'
                  : undefined,
            });
            if (key.toLowerCase() === 'software') software = val;
            if (key.includes('XML:com.adobe.xmp')) {
              structure.hasXmp = true;
              rawXmp = val;
              const xmpRes = parseXmpPacket(val, entries, dataStart + sep + 1);
              if (!embeddedThumbnail && xmpRes.xmpThumbnail) {
                embeddedThumbnail = xmpRes.xmpThumbnail;
              }
            }
          }
        }
      } else if (chunkType === 'eXIf') {
        structure.hasExif = true;
        const exifRes = parseTiffExif(bytes, dataStart, dataEnd, entries, binarySegments);
        if (exifRes.gps) gps = exifRes.gps;
        cameraMake = exifRes.cameraMake ?? cameraMake;
        cameraModel = exifRes.cameraModel ?? cameraModel;
        software = exifRes.software ?? software;
        dateTimeOriginal = exifRes.dateTimeOriginal ?? dateTimeOriginal;
        if (!embeddedThumbnail && exifRes.embeddedThumbnail) {
          embeddedThumbnail = exifRes.embeddedThumbnail;
        }
      } else if (chunkType === 'tIME' && length >= 7) {
        const yr = view.getUint16(dataStart, false);
        const mo = bytes[dataStart + 2];
        const dy = bytes[dataStart + 3];
        const hh = bytes[dataStart + 4];
        const mm = bytes[dataStart + 5];
        const ss = bytes[dataStart + 6];
        const ts = `${yr}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')} UTC`;
        entries.push({ group: 'PNG', tag: 'PNG:tIME', value: ts });
      } else if (chunkType === 'iCCP') {
        structure.hasIcc = true;
      } else if (chunkType === 'IEND') {
        structure.trailingBytes = Math.max(0, bytes.length - (dataEnd + 4));
        if (structure.trailingBytes > 0) {
          binarySegments.push({
            id: `seg-png-trailing-${dataEnd + 4}`,
            marker: 'TRAIL',
            name: 'Trailing Payload After IEND',
            category: 'warning',
            offset: dataEnd + 4,
            length: structure.trailingBytes,
            detail: `${structure.trailingBytes.toLocaleString()} bytes appended after PNG IEND`,
          });
        }
        break;
      }

      offset = dataEnd + 4; // skip 4-byte CRC
    }
  } else if (format === 'WEBP') {
    binarySegments.push({
      id: 'seg-webp-riff-0',
      marker: 'RIFF/WEBP',
      name: 'RIFF WebP Container Header',
      category: 'container',
      offset: 0,
      length: 12,
      detail: 'RIFF header + WEBP fourCC',
    });
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const chunkId = readAscii(bytes, offset, 4);
      const chunkSize = view.getUint32(offset + 4, true);
      const dataStart = offset + 8;
      const dataEnd = Math.min(bytes.length, dataStart + chunkSize);
      structure.segments.push(chunkId);

      binarySegments.push({
        id: `seg-webp-${chunkId.trim()}-${offset}`,
        marker: chunkId,
        name: `WebP ${chunkId.trim()} Chunk`,
        category:
          chunkId === 'EXIF'
            ? 'exif'
            : chunkId === 'XMP '
              ? 'xmp'
              : chunkId.startsWith('VP8')
                ? 'image'
                : 'container',
        offset,
        length: Math.min(bytes.length - offset, chunkSize + 8),
        detail: `${chunkSize.toLocaleString()} B chunk payload`,
      });

      if (chunkId === 'EXIF') {
        structure.hasExif = true;
        const tiffStart =
          readAscii(bytes, dataStart, 4) === 'Exif' ? dataStart + 6 : dataStart;
        const exifRes = parseTiffExif(bytes, tiffStart, dataEnd, entries, binarySegments);
        if (exifRes.gps) gps = exifRes.gps;
        cameraMake = exifRes.cameraMake ?? cameraMake;
        cameraModel = exifRes.cameraModel ?? cameraModel;
        software = exifRes.software ?? software;
        dateTimeOriginal = exifRes.dateTimeOriginal ?? dateTimeOriginal;
        if (!embeddedThumbnail && exifRes.embeddedThumbnail) {
          embeddedThumbnail = exifRes.embeddedThumbnail;
        }
      } else if (chunkId === 'XMP ') {
        structure.hasXmp = true;
        rawXmp = decodeUtf8(bytes.subarray(dataStart, dataEnd));
        const xmpRes = parseXmpPacket(rawXmp, entries, dataStart);
        if (!embeddedThumbnail && xmpRes.xmpThumbnail) {
          embeddedThumbnail = xmpRes.xmpThumbnail;
        }
      } else if (chunkId === 'ICCP') {
        structure.hasIcc = true;
      }

      offset = dataEnd + (chunkSize % 2);
    }
  } else if (format === 'TIFF') {
    structure.hasExif = true;
    const exifRes = parseTiffExif(bytes, 0, bytes.length, entries, binarySegments);
    if (exifRes.gps) gps = exifRes.gps;
    cameraMake = exifRes.cameraMake ?? cameraMake;
    cameraModel = exifRes.cameraModel ?? cameraModel;
    software = exifRes.software ?? software;
    dateTimeOriginal = exifRes.dateTimeOriginal ?? dateTimeOriginal;
    offsetTimeOriginal = exifRes.offsetTimeOriginal ?? offsetTimeOriginal;
    artist = exifRes.artist ?? artist;
    copyright = exifRes.copyright ?? copyright;
    if (!embeddedThumbnail && exifRes.embeddedThumbnail) {
      embeddedThumbnail = exifRes.embeddedThumbnail;
    }
  }

  const printableStrings = extractPrintableStrings(bytes);
  if (!structure.hasC2pa) {
    structure.hasC2pa = printableStrings.some((s) => /c2pa|jumbf|contentcredentials/i.test(s));
  }

  entries.push({
    group: 'Structure',
    tag: 'Segments / Chunks',
    value: structure.segments.slice(0, 18).join(' → ') || 'None parsed',
  });
  if (structure.trailingBytes > 0) {
    entries.push({
      group: 'Structure',
      tag: 'Trailing Payload After EOF',
      value: `${structure.trailingBytes} bytes`,
      osintRelevance: 'Non-zero trailing bytes after EOI/IEND can indicate appended archives or steganography',
    });
  }

  return {
    structure,
    entries,
    gps,
    cameraMake,
    cameraModel,
    software,
    dateTimeOriginal,
    offsetTimeOriginal,
    artist,
    copyright,
    headline,
    city,
    country,
    keywords: Array.from(keywordSet),
    rawXmp,
    printableStrings,
    hexPreview: extractHexPreview(bytes),
    binarySegments,
    embeddedThumbnail,
  };
}

/**
 * Builds valid binary JPEG APP1 (EXIF/TIFF + XMP), APP13 (IPTC-IIM), and COM segments
 * and injects them into a JPEG ArrayBuffer right after SOI (0xFF 0xD8).
 * Used for deterministic OSINT sample cases so the real binary parser reads authentic bytes.
 */
export function injectSampleMetadataIntoJpeg(
  originalBuffer: ArrayBuffer,
  profile: SampleCaseDefinition['metadataProfile'],
  embeddedThumbnailBytes?: Uint8Array,
): ArrayBuffer {
  const orig = new Uint8Array(originalBuffer);
  if (orig.length < 4 || orig[0] !== 0xff || orig[1] !== 0xd8) {
    return originalBuffer;
  }

  const encoder = new TextEncoder();
  const segments: Uint8Array[] = [];

  const makeSegment = (markerSecondByte: number, payload: Uint8Array): Uint8Array => {
    const out = new Uint8Array(4 + payload.length);
    out[0] = 0xff;
    out[1] = markerSecondByte;
    const len = payload.length + 2;
    out[2] = (len >> 8) & 0xff;
    out[3] = len & 0xff;
    out.set(payload, 4);
    return out;
  };

  if (profile.injectExif) {
    // Build a clean little-endian TIFF structure with IFD0 + ExifIFD + optional GPS IFD + optional IFD1 Thumbnail
    interface IfdEntrySpec {
      tag: number;
      type: number; // 2=ASCII, 3=SHORT, 4=LONG, 5=RATIONAL
      count: number;
      data: Uint8Array;
    }

    const asciiEntry = (tag: number, text: string): IfdEntrySpec => {
      const raw = encoder.encode(`${text}\0`);
      return { tag, type: 2, count: raw.length, data: raw };
    };
    const shortEntry = (tag: number, val: number): IfdEntrySpec => {
      const b = new Uint8Array(2);
      new DataView(b.buffer).setUint16(0, val, true);
      return { tag, type: 3, count: 1, data: b };
    };
    const longEntry = (tag: number, val: number): IfdEntrySpec => {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setUint32(0, val, true);
      return { tag, type: 4, count: 1, data: b };
    };
    const rationalEntry = (tag: number, rationals: Array<[number, number]>): IfdEntrySpec => {
      const b = new Uint8Array(rationals.length * 8);
      const dv = new DataView(b.buffer);
      rationals.forEach(([n, d], idx) => {
        dv.setUint32(idx * 8, n, true);
        dv.setUint32(idx * 8 + 4, d, true);
      });
      return { tag, type: 5, count: rationals.length, data: b };
    };

    const ifd0: IfdEntrySpec[] = [];
    if (profile.make) ifd0.push(asciiEntry(0x010f, profile.make));
    if (profile.model) ifd0.push(asciiEntry(0x0110, profile.model));
    if (profile.software) ifd0.push(asciiEntry(0x0131, profile.software));
    if (profile.dateTimeOriginal) ifd0.push(asciiEntry(0x0132, profile.dateTimeOriginal));
    if (profile.artist) ifd0.push(asciiEntry(0x013b, profile.artist));
    if (profile.copyright) ifd0.push(asciiEntry(0x8298, profile.copyright));

    const exifSub: IfdEntrySpec[] = [];
    if (profile.exposureTime) exifSub.push(rationalEntry(0x829a, [profile.exposureTime]));
    if (profile.fNumber) exifSub.push(rationalEntry(0x829d, [profile.fNumber]));
    if (profile.iso) exifSub.push(shortEntry(0x8827, profile.iso));
    if (profile.dateTimeOriginal) exifSub.push(asciiEntry(0x9003, profile.dateTimeOriginal));
    if (profile.offsetTime) exifSub.push(asciiEntry(0x9011, profile.offsetTime));
    if (profile.focalLength) exifSub.push(rationalEntry(0x920a, [profile.focalLength]));

    const gpsSub: IfdEntrySpec[] = [];
    if (profile.gps) {
      const toDmsRat = (val: number): Array<[number, number]> => {
        const abs = Math.abs(val);
        const deg = Math.floor(abs);
        const minF = (abs - deg) * 60;
        const min = Math.floor(minF);
        const sec = Math.round((minF - min) * 60 * 100);
        return [
          [deg, 1],
          [min, 1],
          [sec, 100],
        ];
      };
      gpsSub.push(asciiEntry(1, profile.gps.lat >= 0 ? 'N' : 'S'));
      gpsSub.push(rationalEntry(2, toDmsRat(profile.gps.lat)));
      gpsSub.push(asciiEntry(3, profile.gps.lon >= 0 ? 'E' : 'W'));
      gpsSub.push(rationalEntry(4, toDmsRat(profile.gps.lon)));
      if (profile.gps.alt !== undefined) {
        gpsSub.push(rationalEntry(6, [[Math.round(profile.gps.alt * 10), 10]]));
      }
      if (profile.gps.direction !== undefined) {
        gpsSub.push(asciiEntry(16, 'T'));
        gpsSub.push(rationalEntry(17, [[Math.round(profile.gps.direction * 10), 10]]));
      }
      if (profile.gps.dateStamp) {
        gpsSub.push(asciiEntry(29, profile.gps.dateStamp));
      }
    }

    const hasValidThumb = Boolean(
      embeddedThumbnailBytes &&
        embeddedThumbnailBytes.length >= 32 &&
        embeddedThumbnailBytes.length < 56_000 &&
        embeddedThumbnailBytes[0] === 0xff &&
        embeddedThumbnailBytes[1] === 0xd8,
    );

    const ifd1: IfdEntrySpec[] = [];
    let thumbOffsetEntryIdx = -1;
    if (hasValidThumb && embeddedThumbnailBytes) {
      ifd1.push(shortEntry(0x0103, 6)); // Compression = JPEG
      thumbOffsetEntryIdx = ifd1.length;
      ifd1.push(longEntry(0x0201, 0)); // JPEGInterchangeFormat (patched once heap allocated)
      ifd1.push(longEntry(0x0202, embeddedThumbnailBytes.length)); // JPEGInterchangeFormatLength
    }

    // Reserve pointers in IFD0
    const exifPointerIdx = ifd0.length;
    ifd0.push(longEntry(0x8769, 0));
    const gpsPointerIdx = gpsSub.length > 0 ? ifd0.length : -1;
    if (gpsSub.length > 0) ifd0.push(longEntry(0x8825, 0));

    // Layout TIFF: 8-byte header + IFD0 + ExifIFD + GPSIFD + IFD1 + data heap
    const ifdSize = (list: IfdEntrySpec[]) => 2 + list.length * 12 + 4;
    const ifd0Pos = 8;
    const exifPos = ifd0Pos + ifdSize(ifd0);
    const gpsPos = exifPos + ifdSize(exifSub);
    const ifd1Pos = gpsPos + (gpsSub.length > 0 ? ifdSize(gpsSub) : 0);
    let heapCursor = ifd1Pos + (ifd1.length > 0 ? ifdSize(ifd1) : 0);

    // Patch IFD0 pointers
    new DataView(ifd0[exifPointerIdx].data.buffer).setUint32(0, exifPos, true);
    if (gpsPointerIdx >= 0) {
      new DataView(ifd0[gpsPointerIdx].data.buffer).setUint32(0, gpsPos, true);
    }

    const heapChunks: Uint8Array[] = [];
    const allocHeap = (data: Uint8Array): number => {
      const ptr = heapCursor;
      heapChunks.push(data);
      heapCursor += data.length;
      if (data.length % 2 === 1) {
        heapChunks.push(new Uint8Array([0]));
        heapCursor += 1;
      }
      return ptr;
    };

    const serializeIfd = (list: IfdEntrySpec[], nextIfdOffset = 0): Uint8Array => {
      const buf = new Uint8Array(ifdSize(list));
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, list.length, true);
      list.forEach((e, idx) => {
        const off = 2 + idx * 12;
        dv.setUint16(off, e.tag, true);
        dv.setUint16(off + 2, e.type, true);
        dv.setUint32(off + 4, e.count, true);
        if (e.data.length <= 4) {
          buf.set(e.data, off + 8);
        } else {
          const ptr = allocHeap(e.data);
          dv.setUint32(off + 8, ptr, true);
        }
      });
      if (nextIfdOffset > 0) {
        dv.setUint32(2 + list.length * 12, nextIfdOffset, true);
      }
      return buf;
    };

    const ifd0Bytes = serializeIfd(ifd0, ifd1.length > 0 ? ifd1Pos : 0);
    const exifBytes = serializeIfd(exifSub);
    const gpsBytes = gpsSub.length > 0 ? serializeIfd(gpsSub) : new Uint8Array(0);

    let ifd1Bytes: Uint8Array = new Uint8Array(0);
    if (hasValidThumb && embeddedThumbnailBytes && thumbOffsetEntryIdx >= 0) {
      const thumbPtr = allocHeap(embeddedThumbnailBytes);
      new DataView(ifd1[thumbOffsetEntryIdx].data.buffer).setUint32(0, thumbPtr, true);
      ifd1Bytes = serializeIfd(ifd1);
    }

    const tiff = new Uint8Array(heapCursor);
    const tiffDv = new DataView(tiff.buffer);
    tiff[0] = 0x49;
    tiff[1] = 0x49;
    tiffDv.setUint16(2, 42, true);
    tiffDv.setUint32(4, ifd0Pos, true);
    tiff.set(ifd0Bytes, ifd0Pos);
    tiff.set(exifBytes, exifPos);
    if (gpsBytes.length > 0) tiff.set(gpsBytes, gpsPos);
    if (ifd1Bytes.length > 0) tiff.set(ifd1Bytes, ifd1Pos);

    let writePtr = ifd1Pos + ifd1Bytes.length;
    for (const chunk of heapChunks) {
      tiff.set(chunk, writePtr);
      writePtr += chunk.length;
    }

    const exifPrefix = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
    const app1Payload = new Uint8Array(exifPrefix.length + tiff.length);
    app1Payload.set(exifPrefix, 0);
    app1Payload.set(tiff, exifPrefix.length);
    segments.push(makeSegment(0xe1, app1Payload));
  }

  if (profile.xmpCreatorTool || profile.xmpDescription || profile.xmpHistoryAgent) {
    const xml = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#"${
      profile.xmpCreatorTool ? ` xmp:CreatorTool="${profile.xmpCreatorTool}"` : ''
    }${profile.xmpHistoryAgent ? ` stEvt:softwareAgent="${profile.xmpHistoryAgent}"` : ''}>${
      profile.xmpDescription
        ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${profile.xmpDescription}</rdf:li></rdf:Alt></dc:description>`
        : ''
    }</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
    const prefix = encoder.encode('http://ns.adobe.com/xap/1.0/\0');
    const body = encoder.encode(xml);
    const payload = new Uint8Array(prefix.length + body.length);
    payload.set(prefix, 0);
    payload.set(body, prefix.length);
    segments.push(makeSegment(0xe1, payload));
  }

  if (profile.iptcHeadline || profile.iptcCity || profile.iptcCountry || profile.iptcKeywords?.length) {
    const records: Uint8Array[] = [];
    const addIptc = (dataset: number, text: string) => {
      const encoded = encoder.encode(text);
      const rec = new Uint8Array(5 + encoded.length);
      rec[0] = 0x1c;
      rec[1] = 0x02;
      rec[2] = dataset;
      rec[3] = (encoded.length >> 8) & 0xff;
      rec[4] = encoded.length & 0xff;
      rec.set(encoded, 5);
      records.push(rec);
    };
    if (profile.iptcHeadline) addIptc(105, profile.iptcHeadline);
    if (profile.iptcCity) addIptc(90, profile.iptcCity);
    if (profile.iptcCountry) addIptc(101, profile.iptcCountry);
    profile.iptcKeywords?.forEach((k) => addIptc(25, k));

    const header = encoder.encode('Photoshop 3.0\0');
    const total = header.length + records.reduce((a, b) => a + b.length, 0);
    const payload = new Uint8Array(total);
    payload.set(header, 0);
    let pos = header.length;
    for (const r of records) {
      payload.set(r, pos);
      pos += r.length;
    }
    segments.push(makeSegment(0xed, payload));
  }

  if (profile.comment) {
    segments.push(makeSegment(0xfe, encoder.encode(profile.comment)));
  }

  // Reassemble: SOI (2 bytes) + injected segments + original JPEG remainder (stripping pre-existing APP1 if re-injecting)
  const extraLen = segments.reduce((acc, s) => acc + s.length, 0);
  const finalBuf = new Uint8Array(orig.length + extraLen);
  finalBuf[0] = 0xff;
  finalBuf[1] = 0xd8;
  let cursor = 2;
  for (const s of segments) {
    finalBuf.set(s, cursor);
    cursor += s.length;
  }
  finalBuf.set(orig.subarray(2), cursor);
  return finalBuf.buffer;
}

export interface BinarySignatureRow {
  id: string;
  marker: string;
  name: string;
  category: BinarySegment['category'];
  offset: number;
  offsetHex: string;
  length: number;
  signatureHex: string;
  significance: string;
}

/**
 * Extracts raw byte signatures, exact hex offsets, and forensic significance
 * for EXIF/APP1/APP13/XMP/SOI/EOI/PNG/WebP markers inside a binary image buffer.
 */
export function extractBinarySignatures(
  bytes: Uint8Array,
  segments: BinarySegment[],
): BinarySignatureRow[] {
  if (!bytes || bytes.length === 0) return [];

  const toHexSlice = (start: number, count: number): string => {
    const end = Math.min(bytes.length, start + count);
    const out: string[] = [];
    for (let i = start; i < end; i++) {
      out.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
    }
    return out.join(' ');
  };

  const toOffsetHex = (off: number): string =>
    `0x${off.toString(16).toUpperCase().padStart(8, '0')}`;

  return segments.map((seg) => {
    const sliceLen = Math.min(10, Math.max(2, seg.length));
    const sigHex = toHexSlice(seg.offset, sliceLen);

    let significance = seg.detail;

    // Enrich JPEG APP1 EXIF with explicit magic + TIFF byte order inspection
    if (
      seg.offset + 12 <= bytes.length &&
      bytes[seg.offset] === 0xff &&
      bytes[seg.offset + 1] === 0xe1 &&
      bytes[seg.offset + 4] === 0x45 &&
      bytes[seg.offset + 5] === 0x78 &&
      bytes[seg.offset + 6] === 0x69 &&
      bytes[seg.offset + 7] === 0x66
    ) {
      const endianA = bytes[seg.offset + 10];
      const endianB = bytes[seg.offset + 11];
      const endianLabel =
        endianA === 0x4d && endianB === 0x4d
          ? 'MM (Motorola Big-Endian TIFF)'
          : endianA === 0x49 && endianB === 0x49
            ? 'II (Intel Little-Endian TIFF)'
            : 'Unknown TIFF byte order';
      significance = `EXIF header "Exif\\0\\0" (45 78 69 66 00 00) · ${endianLabel}`;
    } else if (
      seg.offset + 2 <= bytes.length &&
      bytes[seg.offset] === 0xff &&
      bytes[seg.offset + 1] === 0xd8
    ) {
      significance = 'JPEG Start of Image (SOI) magic bytes';
    } else if (
      seg.offset + 2 <= bytes.length &&
      bytes[seg.offset] === 0xff &&
      bytes[seg.offset + 1] === 0xd9
    ) {
      significance = 'JPEG End of Image (EOI) stream terminator';
    } else if (
      seg.offset + 2 <= bytes.length &&
      bytes[seg.offset] === 0xff &&
      bytes[seg.offset + 1] === 0xed
    ) {
      significance = 'APP13 Photoshop IRB / IPTC-IIM editorial metadata container';
    } else if (
      seg.offset + 2 <= bytes.length &&
      bytes[seg.offset] === 0xff &&
      bytes[seg.offset + 1] === 0xe1 &&
      seg.category === 'xmp'
    ) {
      significance = 'APP1 Adobe XMP RDF/XML provenance packet';
    } else if (
      seg.offset + 8 <= bytes.length &&
      bytes[seg.offset] === 0x89 &&
      bytes[seg.offset + 1] === 0x50 &&
      bytes[seg.offset + 2] === 0x4e &&
      bytes[seg.offset + 3] === 0x47
    ) {
      significance = 'PNG 8-byte file magic signature (\\x89PNG\\r\\n\\x1A\\n)';
    }

    return {
      id: seg.id,
      marker: seg.marker,
      name: seg.name,
      category: seg.category,
      offset: seg.offset,
      offsetHex: toOffsetHex(seg.offset),
      length: seg.length,
      signatureHex: sigHex,
      significance,
    };
  });
}

