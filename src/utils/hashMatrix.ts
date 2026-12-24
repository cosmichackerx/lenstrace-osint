import type { EvidenceItem } from '../types/osint';
import { computeHexHammingDistance } from './hashing';

export type HashPairRelation =
  | 'self'
  | 'exact-crypto'
  | 'md5-collision-only'
  | 'perceptual-near'
  | 'distinct';

export interface HashMatrixCell {
  rowId: string;
  colId: string;
  isDiagonal: boolean;
  sha256Match: boolean;
  md5Match: boolean;
  sha1Match: boolean;
  dHashDistance: number | null;
  aHashDistance: number | null;
  byteDelta: number;
  relation: HashPairRelation;
}

export interface HashMatrixItemSummary {
  id: string;
  name: string;
  objectUrl: string;
  format: string;
  byteLength: number;
  width: number;
  height: number;
  sha256: string;
  md5: string;
  sha1: string;
  dHash: string;
  aHash: string;
  exactMatchCount: number;
  perceptualMatchCount: number;
}

export interface CryptoHashComparisonMatrix {
  items: HashMatrixItemSummary[];
  cells: HashMatrixCell[][];
  exactSha256Pairs: number;
  exactMd5Pairs: number;
  perceptualPairs: number;
  uniqueSha256Count: number;
  uniqueMd5Count: number;
}

function isValidCryptoDigest(val: string | undefined): boolean {
  return Boolean(val && val.trim().length >= 8 && val !== 'unavailable');
}

/**
 * Builds an N×N cryptographic (SHA-256, MD5, SHA-1) and perceptual (dHash, aHash)
 * comparison matrix across all loaded queue images.
 */
export function buildCryptoHashMatrix(
  queue: EvidenceItem[],
  perceptualThreshold = 8,
): CryptoHashComparisonMatrix {
  const n = queue.length;
  const cells: HashMatrixCell[][] = Array.from({ length: n }, () => []);
  const exactCountByIdx = new Array<number>(n).fill(0);
  const perceptualCountByIdx = new Array<number>(n).fill(0);

  let exactSha256Pairs = 0;
  let exactMd5Pairs = 0;
  let perceptualPairs = 0;

  for (let i = 0; i < n; i++) {
    const a = queue[i];
    for (let j = 0; j < n; j++) {
      const b = queue[j];
      const isDiagonal = i === j;
      if (isDiagonal) {
        cells[i][j] = {
          rowId: a.id,
          colId: b.id,
          isDiagonal: true,
          sha256Match: true,
          md5Match: true,
          sha1Match: true,
          dHashDistance: 0,
          aHashDistance: 0,
          byteDelta: 0,
          relation: 'self',
        };
        continue;
      }

      const sha256Match =
        isValidCryptoDigest(a.hashes.sha256) &&
        isValidCryptoDigest(b.hashes.sha256) &&
        a.hashes.sha256.toLowerCase() === b.hashes.sha256.toLowerCase();
      const md5Match =
        isValidCryptoDigest(a.hashes.md5) &&
        isValidCryptoDigest(b.hashes.md5) &&
        a.hashes.md5.toLowerCase() === b.hashes.md5.toLowerCase();
      const sha1Match =
        isValidCryptoDigest(a.hashes.sha1) &&
        isValidCryptoDigest(b.hashes.sha1) &&
        a.hashes.sha1.toLowerCase() === b.hashes.sha1.toLowerCase();

      const rawD =
        a.hashes.dHash && b.hashes.dHash
          ? computeHexHammingDistance(a.hashes.dHash, b.hashes.dHash)
          : -1;
      const rawA =
        a.hashes.aHash && b.hashes.aHash
          ? computeHexHammingDistance(a.hashes.aHash, b.hashes.aHash)
          : -1;
      const dHashDistance = rawD >= 0 ? rawD : null;
      const aHashDistance = rawA >= 0 ? rawA : null;

      let relation: HashPairRelation = 'distinct';
      if (sha256Match && md5Match) {
        relation = 'exact-crypto';
      } else if (sha256Match) {
        relation = 'exact-crypto';
      } else if (md5Match) {
        relation = 'md5-collision-only';
      } else if (dHashDistance !== null && dHashDistance <= perceptualThreshold) {
        relation = 'perceptual-near';
      }

      if (relation === 'exact-crypto') {
        exactCountByIdx[i] += 1;
      } else if (relation === 'perceptual-near' || relation === 'md5-collision-only') {
        perceptualCountByIdx[i] += 1;
      }

      if (i < j) {
        if (sha256Match) exactSha256Pairs += 1;
        if (md5Match) exactMd5Pairs += 1;
        if (relation === 'perceptual-near') perceptualPairs += 1;
      }

      cells[i][j] = {
        rowId: a.id,
        colId: b.id,
        isDiagonal: false,
        sha256Match,
        md5Match,
        sha1Match,
        dHashDistance,
        aHashDistance,
        byteDelta: Math.abs(a.byteLength - b.byteLength),
        relation,
      };
    }
  }

  const uniqueSha256 = new Set(
    queue.map((q) => q.hashes.sha256.toLowerCase()).filter(isValidCryptoDigest),
  );
  const uniqueMd5 = new Set(
    queue.map((q) => q.hashes.md5.toLowerCase()).filter(isValidCryptoDigest),
  );

  const items: HashMatrixItemSummary[] = queue.map((q, idx) => ({
    id: q.id,
    name: q.name,
    objectUrl: q.objectUrl,
    format: q.metadata.structure.format,
    byteLength: q.byteLength,
    width: q.width,
    height: q.height,
    sha256: q.hashes.sha256,
    md5: q.hashes.md5,
    sha1: q.hashes.sha1,
    dHash: q.hashes.dHash ?? '—',
    aHash: q.hashes.aHash ?? '—',
    exactMatchCount: exactCountByIdx[idx],
    perceptualMatchCount: perceptualCountByIdx[idx],
  }));

  return {
    items,
    cells,
    exactSha256Pairs,
    exactMd5Pairs,
    perceptualPairs,
    uniqueSha256Count: uniqueSha256.size,
    uniqueMd5Count: uniqueMd5.size,
  };
}

function escapeCsvCell(value: string | number): string {
  const s = String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Exports the cryptographic hash table & match summary as an RFC 4180 CSV file.
 */
export function exportHashMatrixCsv(matrix: CryptoHashComparisonMatrix): string {
  const headers = [
    'Index',
    'Filename',
    'Format',
    'Dimensions',
    'ByteLength',
    'SHA-256',
    'MD5',
    'SHA-1',
    'dHash',
    'aHash',
    'ExactCryptoMatches',
    'PerceptualNearMatches',
  ];
  const rows = matrix.items.map((item, idx) =>
    [
      idx + 1,
      item.name,
      item.format,
      `${item.width}x${item.height}`,
      item.byteLength,
      item.sha256,
      item.md5,
      item.sha1,
      item.dHash,
      item.aHash,
      item.exactMatchCount,
      item.perceptualMatchCount,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [headers.join(','), ...rows].join('\n');
}
