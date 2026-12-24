import type {
  DuplicateClusterGroup,
  DuplicateDetectionConfig,
  DuplicateDetectionReport,
  DuplicateMatchKind,
  DuplicateMatchPair,
  EvidenceItem,
} from '../types/osint';
import { computeHexHammingDistance } from './hashing';

export const DEFAULT_DUPLICATE_CONFIG: DuplicateDetectionConfig = {
  perceptualMaxDistance: 10,
  cropMaxDistance: 8,
  includeMirrored: true,
  includeThumbnailCrossCheck: true,
};

function isValidHash(val?: string): val is string {
  return Boolean(val && val.length >= 16 && val !== 'unavailable');
}

function pickLikelyOriginal(a: EvidenceItem, b: EvidenceItem): EvidenceItem {
  const score = (item: EvidenceItem): number => {
    let s = 0;
    if (item.metadata.structure.hasExif) s += 1_000_000_000;
    if (item.metadata.gps) s += 500_000_000;
    s += (item.width || 0) * (item.height || 0);
    s += Math.round((item.byteLength || 0) / 10);
    return s;
  };
  return score(a) >= score(b) ? a : b;
}

function similarityFromDistance(dist: number): number {
  const clamped = Math.max(0, Math.min(64, dist));
  return Math.round(((64 - clamped) / 64) * 100);
}

/**
 * Runs cryptographic (SHA-256, SHA-1, MD5) and perceptual (full-frame dHash/aHash,
 * horizontal mirror dHash, multi-region sub-crop dHash grid, and EXIF thumbnail dHash)
 * duplicate detection across all photos in the batch queue.
 */
export function detectBatchDuplicates(
  items: EvidenceItem[],
  partialConfig?: Partial<DuplicateDetectionConfig>,
): DuplicateDetectionReport {
  const cfg: DuplicateDetectionConfig = {
    ...DEFAULT_DUPLICATE_CONFIG,
    ...partialConfig,
  };

  const pairs: DuplicateMatchPair[] = [];
  const counts = {
    exactCrypto: 0,
    nearDuplicate: 0,
    cropped: 0,
    mirrored: 0,
  };

  if (items.length < 2) {
    return {
      totalScanned: items.length,
      flaggedPhotoIds: [],
      pairs: [],
      clusters: [],
      counts,
    };
  }

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];

      // 1. Exact Cryptographic Hash Check (SHA-256 -> SHA-1 -> MD5)
      let cryptoAlgo: 'SHA-256' | 'SHA-1' | 'MD5' | null = null;
      if (isValidHash(a.hashes.sha256) && a.hashes.sha256 === b.hashes.sha256) {
        cryptoAlgo = 'SHA-256';
      } else if (isValidHash(a.hashes.sha1) && a.hashes.sha1 === b.hashes.sha1) {
        cryptoAlgo = 'SHA-1';
      } else if (isValidHash(a.hashes.md5) && a.hashes.md5 === b.hashes.md5) {
        cryptoAlgo = 'MD5';
      }

      if (cryptoAlgo) {
        const parent = pickLikelyOriginal(a, b);
        counts.exactCrypto++;
        pairs.push({
          id: `dup-crypto-${a.id}-${b.id}`,
          kind: 'exact-crypto',
          severity: 'high',
          evidenceAId: a.id,
          evidenceBId: b.id,
          evidenceAName: a.name,
          evidenceBName: b.name,
          similarityPct: 100,
          hammingDistance: 0,
          matchedCryptographicAlgorithm: cryptoAlgo,
          likelyParentId: parent.id,
          summary: `Exact Byte-for-Byte Duplicate (${cryptoAlgo})`,
          detail: `${a.name} and ${b.name} share an identical ${cryptoAlgo} digest (${(
            cryptoAlgo === 'SHA-256'
              ? a.hashes.sha256
              : cryptoAlgo === 'SHA-1'
                ? a.hashes.sha1
                : a.hashes.md5
          ).slice(0, 16)}…). Files are bit-identical copies.`,
        });
        continue;
      }

      // 2. Full-Frame Perceptual Hash Check (EXIF-stripped, resized, or re-compressed)
      const fullDDist =
        a.hashes.dHash && b.hashes.dHash
          ? computeHexHammingDistance(a.hashes.dHash, b.hashes.dHash)
          : -1;
      const fullADist =
        a.hashes.aHash && b.hashes.aHash
          ? computeHexHammingDistance(a.hashes.aHash, b.hashes.aHash)
          : -1;

      const isPerceptualNear =
        (fullDDist >= 0 && fullDDist <= cfg.perceptualMaxDistance) ||
        (fullADist >= 0 && fullADist <= Math.min(6, cfg.perceptualMaxDistance) && (fullDDist < 0 || fullDDist <= cfg.perceptualMaxDistance + 3));

      if (isPerceptualNear) {
        const effectiveDist =
          fullDDist >= 0 && fullADist >= 0
            ? Math.min(fullDDist, fullADist)
            : fullDDist >= 0
              ? fullDDist
              : fullADist;
        const parent = pickLikelyOriginal(a, b);
        const exifDiffNote =
          a.metadata.structure.hasExif !== b.metadata.structure.hasExif
            ? ' One copy retains camera EXIF while the other is stripped.'
            : '';
        counts.nearDuplicate++;
        pairs.push({
          id: `dup-near-${a.id}-${b.id}`,
          kind: 'near-duplicate',
          severity: effectiveDist <= 5 ? 'high' : 'medium',
          evidenceAId: a.id,
          evidenceBId: b.id,
          evidenceAName: a.name,
          evidenceBName: b.name,
          similarityPct: similarityFromDistance(effectiveDist),
          hammingDistance: effectiveDist,
          likelyParentId: parent.id,
          summary: `Perceptual Near-Duplicate (dHash ${fullDDist >= 0 ? fullDDist : effectiveDist}/64)`,
          detail: `${a.name} (${a.width}×${a.height}) and ${b.name} (${b.width}×${b.height}) match across full-frame visual gradients (${similarityFromDistance(effectiveDist)}% similarity) — likely re-encoded, resized, or platform-compressed.${exifDiffNote}`,
        });
        continue;
      }

      // 3. Cropped / Sub-Region Derivative Check (full frame vs sub-crop grid + EXIF thumbnail cross-check)
      let bestCrop: {
        dist: number;
        regionLabel: string;
        parent: EvidenceItem;
        child: EvidenceItem;
        sourceNote: string;
      } | null = null;

      // Test A's full frame against B's sub-crop windows (A is a cropped derivative of B)
      if (a.hashes.dHash && b.hashes.cropHashes?.length) {
        for (const win of b.hashes.cropHashes) {
          const dist = computeHexHammingDistance(a.hashes.dHash, win.dHash);
          if (dist >= 0 && dist <= cfg.cropMaxDistance && (!bestCrop || dist < bestCrop.dist)) {
            bestCrop = {
              dist,
              regionLabel: `${win.label} of ${b.name}`,
              parent: b,
              child: a,
              sourceNote: `${a.name} matches the "${win.label}" sub-region inside ${b.name}`,
            };
          }
        }
      }

      // Test B's full frame against A's sub-crop windows (B is a cropped derivative of A)
      if (b.hashes.dHash && a.hashes.cropHashes?.length) {
        for (const win of a.hashes.cropHashes) {
          const dist = computeHexHammingDistance(b.hashes.dHash, win.dHash);
          if (dist >= 0 && dist <= cfg.cropMaxDistance && (!bestCrop || dist < bestCrop.dist)) {
            bestCrop = {
              dist,
              regionLabel: `${win.label} of ${a.name}`,
              parent: a,
              child: b,
              sourceNote: `${b.name} matches the "${win.label}" sub-region inside ${a.name}`,
            };
          }
        }
      }

      // Optional EXIF embedded thumbnail cross-check (catches cropped image whose uncropped EXIF preview matches the original)
      if (cfg.includeThumbnailCrossCheck) {
        const thumbA = a.metadata.embeddedThumbnail?.dHash;
        const thumbB = b.metadata.embeddedThumbnail?.dHash;
        if (thumbA && b.hashes.dHash) {
          const dist = computeHexHammingDistance(thumbA, b.hashes.dHash);
          if (dist >= 0 && dist <= cfg.cropMaxDistance && (!bestCrop || dist < bestCrop.dist)) {
            bestCrop = {
              dist,
              regionLabel: `EXIF Thumbnail of ${a.name}`,
              parent: b,
              child: a,
              sourceNote: `The embedded EXIF camera thumbnail inside ${a.name} matches full-frame ${b.name}`,
            };
          }
        }
        if (thumbB && a.hashes.dHash) {
          const dist = computeHexHammingDistance(thumbB, a.hashes.dHash);
          if (dist >= 0 && dist <= cfg.cropMaxDistance && (!bestCrop || dist < bestCrop.dist)) {
            bestCrop = {
              dist,
              regionLabel: `EXIF Thumbnail of ${b.name}`,
              parent: a,
              child: b,
              sourceNote: `The embedded EXIF camera thumbnail inside ${b.name} matches full-frame ${a.name}`,
            };
          }
        }
      }

      if (bestCrop) {
        counts.cropped++;
        pairs.push({
          id: `dup-crop-${a.id}-${b.id}`,
          kind: 'cropped-match',
          severity: bestCrop.dist <= 5 ? 'high' : 'medium',
          evidenceAId: a.id,
          evidenceBId: b.id,
          evidenceAName: a.name,
          evidenceBName: b.name,
          similarityPct: similarityFromDistance(bestCrop.dist),
          hammingDistance: bestCrop.dist,
          matchedRegionLabel: bestCrop.regionLabel,
          likelyParentId: bestCrop.parent.id,
          summary: `Cropped Derivative Detected (${bestCrop.regionLabel})`,
          detail: `${bestCrop.sourceNote} (sub-region dHash distance ${bestCrop.dist}/64 · ${similarityFromDistance(bestCrop.dist)}% match). Likely parent frame: ${bestCrop.parent.name} (${bestCrop.parent.width}×${bestCrop.parent.height}).`,
        });
        continue;
      }

      // 4. Horizontally Mirrored / Flipped Match Check
      if (cfg.includeMirrored) {
        const mirrorThreshold = Math.max(4, cfg.perceptualMaxDistance - 1);
        const mDist1 =
          a.hashes.dHash && b.hashes.mirrorDHash
            ? computeHexHammingDistance(a.hashes.dHash, b.hashes.mirrorDHash)
            : -1;
        const mDist2 =
          b.hashes.dHash && a.hashes.mirrorDHash
            ? computeHexHammingDistance(b.hashes.dHash, a.hashes.mirrorDHash)
            : -1;
        const bestMirror =
          mDist1 >= 0 && mDist2 >= 0
            ? Math.min(mDist1, mDist2)
            : mDist1 >= 0
              ? mDist1
              : mDist2;

        if (bestMirror >= 0 && bestMirror <= mirrorThreshold) {
          const parent = pickLikelyOriginal(a, b);
          counts.mirrored++;
          pairs.push({
            id: `dup-mirror-${a.id}-${b.id}`,
            kind: 'mirrored-match',
            severity: bestMirror <= 5 ? 'high' : 'medium',
            evidenceAId: a.id,
            evidenceBId: b.id,
            evidenceAName: a.name,
            evidenceBName: b.name,
            similarityPct: similarityFromDistance(bestMirror),
            hammingDistance: bestMirror,
            likelyParentId: parent.id,
            summary: `Horizontally Flipped / Mirrored Match (dHash ${bestMirror}/64)`,
            detail: `${a.name} and ${b.name} match after horizontal inversion (${similarityFromDistance(bestMirror)}% similarity) — a common reverse-search evasion technique.`,
          });
        }
      }
    }
  }

  // Sort pairs: exact-crypto first, then highest similarity
  const kindOrder: Record<DuplicateMatchKind, number> = {
    'exact-crypto': 0,
    'near-duplicate': 1,
    'cropped-match': 2,
    'mirrored-match': 3,
  };
  pairs.sort((p1, p2) => {
    if (kindOrder[p1.kind] !== kindOrder[p2.kind]) {
      return kindOrder[p1.kind] - kindOrder[p2.kind];
    }
    return p2.similarityPct - p1.similarityPct;
  });

  // Build connected-component duplicate clusters via Union-Find
  const parentMap = new Map<string, string>();
  const find = (x: string): string => {
    const p = parentMap.get(x);
    if (!p || p === x) return x;
    const root = find(p);
    parentMap.set(x, root);
    return root;
  };
  const union = (x: string, y: string) => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parentMap.set(ry, rx);
  };

  const flaggedSet = new Set<string>();
  for (const pair of pairs) {
    flaggedSet.add(pair.evidenceAId);
    flaggedSet.add(pair.evidenceBId);
    if (!parentMap.has(pair.evidenceAId)) parentMap.set(pair.evidenceAId, pair.evidenceAId);
    if (!parentMap.has(pair.evidenceBId)) parentMap.set(pair.evidenceBId, pair.evidenceBId);
    union(pair.evidenceAId, pair.evidenceBId);
  }

  const componentMembers = new Map<string, string[]>();
  for (const id of flaggedSet) {
    const root = find(id);
    const list = componentMembers.get(root) ?? [];
    list.push(id);
    componentMembers.set(root, list);
  }

  const itemById = new Map(items.map((it) => [it.id, it]));
  const clusters: DuplicateClusterGroup[] = [];
  let clusterIndex = 1;

  for (const memberIds of componentMembers.values()) {
    const memberSet = new Set(memberIds);
    const clusterPairs = pairs.filter(
      (p) => memberSet.has(p.evidenceAId) && memberSet.has(p.evidenceBId),
    );
    const matchKinds = Array.from(new Set(clusterPairs.map((p) => p.kind)));

    // Choose best original candidate in the cluster
    let primary = itemById.get(memberIds[0])!;
    for (const id of memberIds.slice(1)) {
      const candidate = itemById.get(id);
      if (candidate) primary = pickLikelyOriginal(primary, candidate);
    }

    clusters.push({
      id: `dup-cluster-${clusterIndex++}`,
      memberIds,
      primaryId: primary.id,
      matchKinds,
      exactCount: clusterPairs.filter((p) => p.kind === 'exact-crypto').length,
      perceptualCount: clusterPairs.filter((p) => p.kind === 'near-duplicate').length,
      croppedCount: clusterPairs.filter((p) => p.kind === 'cropped-match').length,
      mirroredCount: clusterPairs.filter((p) => p.kind === 'mirrored-match').length,
    });
  }

  return {
    totalScanned: items.length,
    flaggedPhotoIds: Array.from(flaggedSet),
    pairs,
    clusters,
    counts,
  };
}

/**
 * Exports detected cryptographic and perceptual duplicate findings as RFC 4180 CSV.
 */
export function exportDuplicateReportCsv(report: DuplicateDetectionReport): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const header = [
    'MatchKind',
    'Severity',
    'PhotoA',
    'PhotoB',
    'SimilarityPct',
    'HammingDistance',
    'MatchedAlgorithmOrRegion',
    'Summary',
    'Detail',
  ];
  const rows = report.pairs.map((p) =>
    [
      p.kind,
      p.severity,
      p.evidenceAName,
      p.evidenceBName,
      `${p.similarityPct}%`,
      p.hammingDistance !== null ? String(p.hammingDistance) : '',
      p.matchedCryptographicAlgorithm ?? p.matchedRegionLabel ?? 'Full-Frame dHash',
      p.summary,
      p.detail,
    ]
      .map(esc)
      .join(','),
  );
  return [header.map(esc).join(','), ...rows].join('\n');
}
