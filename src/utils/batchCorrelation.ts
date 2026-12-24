import type {
  BatchCorrelationReport,
  CorrelationLink,
  EvidenceItem,
  MetadataCluster,
} from '../types/osint';
import { computeHexHammingDistance } from './hashing';
import { getEvidenceTextTokens } from './textOsint';

const DEG2RAD = Math.PI / 180;

/**
 * Great-circle Haversine distance in kilometers between two WGS84 coordinates.
 */
export function computeHaversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371.0088;
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Analyzes all queued evidence photos simultaneously to surface unified correlations:
 * exact duplicates, perceptual near-duplicates, shared camera/software/author clusters,
 * geographic proximity, and overlapping extracted OCR/metadata text tokens.
 */
export function computeBatchCorrelation(
  items: EvidenceItem[],
): BatchCorrelationReport {
  const clusters: MetadataCluster[] = [];
  const links: CorrelationLink[] = [];

  if (items.length === 0) {
    return {
      totalItems: 0,
      exifPresentCount: 0,
      gpsPresentCount: 0,
      ocrExtractedCount: 0,
      clusters,
      links,
    };
  }

  // 1. Hardware / Software / Author / Platform Clusters
  const groupByKey = (
    dimension: MetadataCluster['dimension'],
    extractor: (item: EvidenceItem) => string | null,
  ) => {
    const map = new Map<string, string[]>();
    for (const item of items) {
      const val = extractor(item)?.trim();
      if (!val) continue;
      const list = map.get(val) ?? [];
      list.push(item.id);
      map.set(val, list);
    }
    for (const [label, evidenceIds] of map.entries()) {
      if (evidenceIds.length >= 2) {
        clusters.push({
          id: `${dimension}-${label}`,
          dimension,
          label,
          evidenceIds,
        });
      }
    }
  };

  groupByKey('Camera Model', (it) =>
    it.metadata.cameraModel
      ? [it.metadata.cameraMake, it.metadata.cameraModel].filter(Boolean).join(' ')
      : null,
  );
  groupByKey('Software / Editor', (it) => it.metadata.software ?? null);
  groupByKey('Author / Copyright', (it) => it.metadata.artist || it.metadata.copyright || null);
  groupByKey('Platform Origin', (it) =>
    it.filenameHeuristic.confidence !== 'Low' ? it.filenameHeuristic.likelyOrigin : null,
  );
  groupByKey('Timezone Offset', (it) => it.metadata.offsetTimeOriginal ?? null);

  // 2. Pairwise Forensic Correlations
  const tokenMap = new Map<string, Set<string>>();
  for (const item of items) {
    tokenMap.set(item.id, new Set(getEvidenceTextTokens(item)));
  }

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];

      // Exact SHA-256 duplicate
      if (
        a.hashes.sha256 &&
        a.hashes.sha256 !== 'unavailable' &&
        a.hashes.sha256 === b.hashes.sha256
      ) {
        links.push({
          id: `dup-${a.id}-${b.id}`,
          type: 'exact-duplicate',
          severity: 'high',
          evidenceAId: a.id,
          evidenceBId: b.id,
          title: 'Exact Cryptographic Duplicate (SHA-256 Match)',
          detail: `${a.name} and ${b.name} are byte-for-byte identical files.`,
        });
      } else if (a.hashes.dHash && b.hashes.dHash) {
        const dist = computeHexHammingDistance(a.hashes.dHash, b.hashes.dHash);
        if (dist >= 0 && dist <= 10) {
          links.push({
            id: `phash-${a.id}-${b.id}`,
            type: 'visual-similarity',
            severity: dist <= 5 ? 'high' : 'medium',
            evidenceAId: a.id,
            evidenceBId: b.id,
            title: `Visually Similar / Re-Encoded Pair (dHash distance ${dist}/64)`,
            detail: `${a.name} and ${b.name} share nearly identical visual gradients — likely resized, cropped, or social-recompressed versions of the same scene.`,
          });
        }
      }

      // Geographic proximity
      if (a.metadata.gps && b.metadata.gps) {
        const km = computeHaversineKm(
          a.metadata.gps.latitude,
          a.metadata.gps.longitude,
          b.metadata.gps.latitude,
          b.metadata.gps.longitude,
        );
        links.push({
          id: `geo-${a.id}-${b.id}`,
          type: 'geographic-proximity',
          severity: km < 2 ? 'high' : 'info',
          evidenceAId: a.id,
          evidenceBId: b.id,
          title:
            km < 0.5
              ? `Co-Located Captures (${Math.round(km * 1000)} m apart)`
              : `GPS Distance: ${km.toFixed(1)} km`,
          detail: `Embedded coordinates place ${a.name} and ${b.name} ${km.toFixed(2)} km apart.`,
        });
      }

      // Shared OCR / metadata text overlap
      const tokensA = tokenMap.get(a.id) ?? new Set<string>();
      const tokensB = tokenMap.get(b.id) ?? new Set<string>();
      const shared: string[] = [];
      for (const tok of tokensA) {
        if (tokensB.has(tok)) shared.push(tok);
      }
      if (shared.length >= 2) {
        links.push({
          id: `text-${a.id}-${b.id}`,
          type: 'shared-text',
          severity: shared.length >= 4 ? 'high' : 'medium',
          evidenceAId: a.id,
          evidenceBId: b.id,
          title: `Shared Visible / Metadata Text (${shared.length} matching terms)`,
          detail: `Common terms between ${a.name} and ${b.name}: ${shared.slice(0, 8).join(', ')}.`,
        });
      }
    }
  }

  return {
    totalItems: items.length,
    exifPresentCount: items.filter((i) => i.metadata.structure.hasExif).length,
    gpsPresentCount: items.filter((i) => Boolean(i.metadata.gps)).length,
    ocrExtractedCount: items.filter((i) => Boolean(i.ocr?.fullText)).length,
    clusters,
    links,
  };
}
