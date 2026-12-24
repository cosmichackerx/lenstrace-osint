import type { EvidenceItem } from '../types/osint';
import { computeBatchCorrelation } from './batchCorrelation';

export type PivotNodeType =
  | 'photo'
  | 'camera'
  | 'gps'
  | 'entity'
  | 'code'
  | 'handle';

export interface PivotGraphNode {
  id: string;
  type: PivotNodeType;
  label: string;
  sublabel: string;
  evidenceIds: string[];
  x: number;
  y: number;
  degree: number;
  metadata?: Record<string, string>;
}

export interface PivotGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  strength: 'strong' | 'medium' | 'weak';
}

export interface HandlePivotPlatform {
  platform: string;
  category: 'Developer' | 'Social' | 'Messaging' | 'Identity' | 'Archive';
  url: string;
  queryHint: string;
}

export interface ExtractedHandleCandidate {
  handle: string;
  source: string;
  evidenceId: string;
  platforms: HandlePivotPlatform[];
}

export interface BatchPivotGraphData {
  nodes: PivotGraphNode[];
  edges: PivotGraphEdge[];
  handles: ExtractedHandleCandidate[];
  stats: {
    photoCount: number;
    entityCount: number;
    edgeCount: number;
    sharedHubCount: number;
  };
}

/**
 * Generates WhatsMyName / Sherlock-style multi-platform OSINT lookup links for a username or brand handle.
 */
export function buildHandleLookupLinks(rawHandle: string): HandlePivotPlatform[] {
  const clean = rawHandle.trim().replace(/^@+/, '').replace(/\s+/g, '');
  if (!clean) return [];
  const enc = encodeURIComponent(clean);
  const quoted = encodeURIComponent(`"${clean}"`);

  return [
    {
      platform: 'GitHub',
      category: 'Developer',
      url: `https://github.com/${enc}`,
      queryHint: `github.com/${clean}`,
    },
    {
      platform: 'X / Twitter',
      category: 'Social',
      url: `https://x.com/${enc}`,
      queryHint: `x.com/${clean}`,
    },
    {
      platform: 'Instagram',
      category: 'Social',
      url: `https://www.instagram.com/${enc}/`,
      queryHint: `instagram.com/${clean}`,
    },
    {
      platform: 'Reddit',
      category: 'Social',
      url: `https://www.reddit.com/user/${enc}`,
      queryHint: `reddit.com/u/${clean}`,
    },
    {
      platform: 'TikTok',
      category: 'Social',
      url: `https://www.tiktok.com/@${enc}`,
      queryHint: `tiktok.com/@${clean}`,
    },
    {
      platform: 'Telegram',
      category: 'Messaging',
      url: `https://t.me/${enc}`,
      queryHint: `t.me/${clean}`,
    },
    {
      platform: 'LinkedIn',
      category: 'Identity',
      url: `https://www.google.com/search?q=site:linkedin.com+${quoted}`,
      queryHint: `site:linkedin.com "${clean}"`,
    },
    {
      platform: 'Keybase',
      category: 'Identity',
      url: `https://keybase.io/${enc}`,
      queryHint: `keybase.io/${clean}`,
    },
    {
      platform: 'WhatsMyName Web',
      category: 'Identity',
      url: `https://whatsmyname.app/?q=${enc}`,
      queryHint: `Cross-check 600+ sites for ${clean}`,
    },
    {
      platform: 'Archive / Google Mentions',
      category: 'Archive',
      url: `https://www.google.com/search?q=${quoted}+OR+%22@${enc}%22`,
      queryHint: `Exact handle & @mention sweep`,
    },
  ];
}

/**
 * Extracts candidate usernames, author credits, brand handles, and social identifiers
 * across all queued photos for Sherlock/WhatsMyName-style pivoting.
 */
export function extractInvestigativeHandles(queue: EvidenceItem[]): ExtractedHandleCandidate[] {
  const candidates: ExtractedHandleCandidate[] = [];
  const seen = new Set<string>();

  const add = (raw: string, source: string, evidenceId: string) => {
    const cleaned = raw.trim().replace(/^@+/, '');
    if (cleaned.length < 3 || cleaned.length > 42) return;
    if (/^(unknown|none|null|n\/a|http|https)$/i.test(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    candidates.push({
      handle: cleaned,
      source,
      evidenceId,
      platforms: buildHandleLookupLinks(cleaned),
    });
  };

  for (const item of queue) {
    if (item.metadata.artist) {
      add(item.metadata.artist, `EXIF Artist (${item.name})`, item.id);
      const compact = item.metadata.artist.replace(/[^a-zA-Z0-9._-]/g, '').toLowerCase();
      if (compact.length >= 4 && compact !== item.metadata.artist.toLowerCase()) {
        add(compact, `Normalized Artist Handle (${item.name})`, item.id);
      }
    }

    if (item.metadata.copyright) {
      const words = item.metadata.copyright
        .replace(/©|\(c\)|\b20\d{2}\b|\b19\d{2}\b/gi, '')
        .trim();
      if (words.length >= 3) {
        add(words, `EXIF Copyright (${item.name})`, item.id);
      }
    }

    // Look for @handles in OCR, XMP, or decoded codes
    const textSources: Array<{ text: string; src: string }> = [];
    if (item.ocr?.fullText) textSources.push({ text: item.ocr.fullText, src: `OCR Text (${item.name})` });
    if (item.metadata.rawXmp) textSources.push({ text: item.metadata.rawXmp, src: `XMP Stream (${item.name})` });
    if (item.codeScan) {
      for (const c of item.codeScan.items) {
        textSources.push({ text: c.rawValue, src: `Decoded ${c.kind.toUpperCase()} (${item.name})` });
      }
    }

    for (const { text, src } of textSources) {
      const handleMatches = text.match(/@([a-zA-Z0-9._-]{3,28})/g);
      if (handleMatches) {
        for (const h of handleMatches) {
          add(h, src, item.id);
        }
      }
    }

    // Corporate logos & storefront brands from specialized OCR
    if (item.specializedOcr) {
      for (const sp of item.specializedOcr.items) {
        if (sp.category === 'corporate_logo' || sp.category === 'storefront_sign') {
          add(sp.text, `${sp.category.replace('_', ' ')} (${item.name})`, item.id);
        }
      }
    }
  }

  return candidates.slice(0, 12);
}

/**
 * Builds a deterministic, clustered interactive entity relationship graph linking
 * queued photos, cameras/software, GPS clusters, OCR signs/plates, decoded codes, and handles.
 */
export function buildBatchPivotGraph(queue: EvidenceItem[]): BatchPivotGraphData {
  const nodeMap = new Map<string, Omit<PivotGraphNode, 'x' | 'y' | 'degree'>>();
  const edgeMap = new Map<string, PivotGraphEdge>();

  const ensureNode = (
    id: string,
    type: PivotNodeType,
    label: string,
    sublabel: string,
    evidenceId: string,
    metadata?: Record<string, string>,
  ) => {
    const existing = nodeMap.get(id);
    if (existing) {
      if (!existing.evidenceIds.includes(evidenceId)) {
        existing.evidenceIds.push(evidenceId);
      }
      return;
    }
    nodeMap.set(id, {
      id,
      type,
      label,
      sublabel,
      evidenceIds: [evidenceId],
      metadata,
    });
  };

  const ensureEdge = (
    source: string,
    target: string,
    label: string,
    strength: PivotGraphEdge['strength'],
  ) => {
    const key = source < target ? `${source}::${target}::${label}` : `${target}::${source}::${label}`;
    if (edgeMap.has(key)) return;
    edgeMap.set(key, {
      id: `edge-${edgeMap.size + 1}`,
      source,
      target,
      label,
      strength,
    });
  };

  for (const item of queue) {
    const photoNodeId = `photo:${item.id}`;
    ensureNode(
      photoNodeId,
      'photo',
      item.name.length > 22 ? `${item.name.slice(0, 20)}…` : item.name,
      `${item.width}×${item.height} ${item.metadata.structure.format}`,
      item.id,
      {
        sha256: item.hashes.sha256.slice(0, 16),
        format: item.metadata.structure.format,
      },
    );

    // Camera / Device hub
    const cameraLabel = [item.metadata.cameraMake, item.metadata.cameraModel]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (cameraLabel) {
      const camId = `camera:${cameraLabel.toLowerCase()}`;
      ensureNode(
        camId,
        'camera',
        cameraLabel.length > 24 ? `${cameraLabel.slice(0, 22)}…` : cameraLabel,
        item.metadata.software || 'EXIF Hardware Profile',
        item.id,
      );
      ensureEdge(photoNodeId, camId, 'Captured by', 'strong');
    } else if (item.filenameHeuristic.likelyOrigin) {
      const platId = `camera:origin:${item.filenameHeuristic.likelyOrigin.toLowerCase().slice(0, 24)}`;
      ensureNode(
        platId,
        'camera',
        item.filenameHeuristic.likelyOrigin.split('(')[0].trim(),
        'Filename Heuristic Origin',
        item.id,
      );
      ensureEdge(photoNodeId, platId, 'Origin profile', 'weak');
    }

    // GPS Spatial Cluster (~1km rounding buckets)
    if (item.metadata.gps) {
      const latBucket = item.metadata.gps.latitude.toFixed(2);
      const lonBucket = item.metadata.gps.longitude.toFixed(2);
      const gpsId = `gps:${latBucket},${lonBucket}`;
      const cityHint = [item.metadata.city, item.metadata.country].filter(Boolean).join(', ');
      ensureNode(
        gpsId,
        'gps',
        cityHint || `${latBucket}°, ${lonBucket}°`,
        `GPS ${item.metadata.gps.latitude.toFixed(4)}, ${item.metadata.gps.longitude.toFixed(4)}`,
        item.id,
      );
      ensureEdge(photoNodeId, gpsId, 'Geotagged', 'strong');
    }

    // Artist / Copyright Handle hub
    if (item.metadata.artist) {
      const hId = `handle:${item.metadata.artist.toLowerCase()}`;
      ensureNode(hId, 'handle', item.metadata.artist, 'EXIF Artist / Author', item.id);
      ensureEdge(photoNodeId, hId, 'Attributed to', 'strong');
    }

    // Specialized OCR entities (plates, signs, logos, billboards)
    if (item.specializedOcr) {
      for (const sp of item.specializedOcr.items.slice(0, 5)) {
        const cleanVal = sp.text.trim();
        if (!cleanVal) continue;
        const entId = `entity:${sp.category}:${cleanVal.toLowerCase()}`;
        ensureNode(
          entId,
          'entity',
          cleanVal.length > 22 ? `${cleanVal.slice(0, 20)}…` : cleanVal,
          sp.category.replace('_', ' '),
          item.id,
        );
        ensureEdge(photoNodeId, entId, sp.category.replace('_', ' '), 'medium');
      }
    }

    // General OCR entities
    if (item.ocr) {
      for (const ent of item.ocr.entities.slice(0, 4)) {
        const cleanVal = ent.value.trim();
        if (!cleanVal) continue;
        const entId = `entity:${ent.type}:${cleanVal.toLowerCase()}`;
        ensureNode(
          entId,
          'entity',
          cleanVal.length > 22 ? `${cleanVal.slice(0, 20)}…` : cleanVal,
          `OCR ${ent.type}`,
          item.id,
        );
        ensureEdge(photoNodeId, entId, `OCR ${ent.type}`, 'medium');
      }
    }

    // IPTC Keywords (top 2 if no OCR yet so single-photo graphs still have rich structure)
    if (!item.ocr && !item.specializedOcr && item.metadata.keywords.length > 0) {
      for (const kw of item.metadata.keywords.slice(0, 3)) {
        const entId = `entity:iptc:${kw.toLowerCase()}`;
        ensureNode(entId, 'entity', kw, 'IPTC Keyword', item.id);
        ensureEdge(photoNodeId, entId, 'Tagged', 'weak');
      }
    }

    // Decoded QR / Barcode / Microtext payloads
    if (item.codeScan) {
      for (const code of item.codeScan.items.slice(0, 4)) {
        const codeId = `code:${code.kind}:${code.rawValue.toLowerCase().slice(0, 40)}`;
        ensureNode(
          codeId,
          'code',
          code.rawValue.length > 22 ? `${code.rawValue.slice(0, 20)}…` : code.rawValue,
          `${code.kind.toUpperCase()} (${code.format})`,
          item.id,
        );
        ensureEdge(photoNodeId, codeId, `Decoded ${code.kind.toUpperCase()}`, 'strong');
      }
    }
  }

  // Add direct photo-to-photo correlation links from batchCorrelation (duplicates, proximity, shared text)
  const correlation = computeBatchCorrelation(queue);
  for (const link of correlation.links) {
    ensureEdge(
      `photo:${link.evidenceAId}`,
      `photo:${link.evidenceBId}`,
      link.type === 'exact-duplicate'
        ? 'Exact hash'
        : link.type === 'visual-similarity'
          ? 'Visual match'
          : link.type === 'geographic-proximity'
            ? 'Near GPS'
            : 'Shared text',
      link.severity === 'high' ? 'strong' : 'medium',
    );
  }

  // Compute node degrees
  const degreeCounts = new Map<string, number>();
  const edges = Array.from(edgeMap.values());
  for (const e of edges) {
    degreeCounts.set(e.source, (degreeCounts.get(e.source) || 0) + 1);
    degreeCounts.set(e.target, (degreeCounts.get(e.target) || 0) + 1);
  }

  // Deterministic clean radial-banded layout on a 920×500 SVG canvas
  const W = 920;
  const H = 500;
  const cx = W / 2;
  const cy = H / 2;

  const rawNodes = Array.from(nodeMap.values());
  const photoNodes = rawNodes.filter((n) => n.type === 'photo');
  const sharedNodes = rawNodes.filter((n) => n.type !== 'photo' && n.evidenceIds.length > 1);
  const outerNodes = rawNodes.filter((n) => n.type !== 'photo' && n.evidenceIds.length <= 1);

  const positioned: PivotGraphNode[] = [];

  // Place photos along a balanced inner ring (or center if 1 photo)
  photoNodes.forEach((n, idx) => {
    const angle =
      photoNodes.length === 1
        ? 0
        : -Math.PI / 2 + (idx * 2 * Math.PI) / photoNodes.length;
    const rx = photoNodes.length === 1 ? 0 : photoNodes.length === 2 ? 150 : 155;
    const ry = photoNodes.length === 1 ? 0 : photoNodes.length === 2 ? 40 : 105;
    positioned.push({
      ...n,
      x: Math.round(cx + Math.cos(angle) * rx),
      y: Math.round(cy + Math.sin(angle) * ry),
      degree: degreeCounts.get(n.id) || 0,
    });
  });

  // Place shared cross-photo hubs in the central bridge band
  sharedNodes.forEach((n, idx) => {
    const angle = -Math.PI / 4 + (idx * 2 * Math.PI) / Math.max(1, sharedNodes.length);
    const rx = sharedNodes.length === 1 ? 0 : 75;
    const ry = sharedNodes.length === 1 ? 0 : 58;
    positioned.push({
      ...n,
      x: Math.round(cx + Math.cos(angle) * rx),
      y: Math.round(cy + Math.sin(angle) * ry),
      degree: degreeCounts.get(n.id) || 0,
    });
  });

  // Place satellite clue/entity/camera/GPS/code nodes on an elliptical outer orbit
  outerNodes.forEach((n, idx) => {
    const total = Math.max(1, outerNodes.length);
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / total;
    const rx = 355;
    const ry = 192;
    positioned.push({
      ...n,
      x: Math.round(cx + Math.cos(angle) * rx),
      y: Math.round(cy + Math.sin(angle) * ry),
      degree: degreeCounts.get(n.id) || 0,
    });
  });

  const handles = extractInvestigativeHandles(queue);

  return {
    nodes: positioned,
    edges,
    handles,
    stats: {
      photoCount: photoNodes.length,
      entityCount: rawNodes.length - photoNodes.length,
      edgeCount: edges.length,
      sharedHubCount: sharedNodes.length,
    },
  };
}
