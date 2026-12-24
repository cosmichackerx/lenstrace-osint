import type {
  AiGeolocationHypothesis,
  AiGroundingSource,
  AiOsintAnalysisResult,
  AiVisualClue,
  EvidenceItem,
} from '../types/osint';

const VALID_CLUE_CATEGORIES = new Set<AiVisualClue['category']>([
  'Architecture & Infrastructure',
  'Signage & Language',
  'Transit & Vehicles',
  'Flora, Climate & Terrain',
  'Chronolocation & Shadows',
  'Logos, Uniforms & Objects',
  'Other',
]);

/**
 * Extracts and deduplicates verified web and Google Maps citation URLs
 * from Gemini groundingMetadata.groundingChunks.
 */
export function extractGroundingSources(
  groundingChunks: unknown,
): AiGroundingSource[] {
  if (!Array.isArray(groundingChunks)) return [];
  const seen = new Set<string>();
  const out: AiGroundingSource[] = [];

  for (const chunk of groundingChunks) {
    if (!chunk || typeof chunk !== 'object') continue;
    const rec = chunk as Record<string, unknown>;

    const web = rec.web as { uri?: string; title?: string } | undefined;
    if (web?.uri && typeof web.uri === 'string' && !seen.has(web.uri)) {
      seen.add(web.uri);
      out.push({
        type: 'web',
        title: (web.title || web.uri).trim(),
        uri: web.uri.trim(),
      });
    }

    const maps = rec.maps as
      | {
          uri?: string;
          title?: string;
          placeAnswerSources?: {
            reviewSnippets?: Array<{ uri?: string; title?: string; content?: string }>;
          };
        }
      | undefined;

    if (maps?.uri && typeof maps.uri === 'string' && !seen.has(maps.uri)) {
      seen.add(maps.uri);
      out.push({
        type: 'maps',
        title: (maps.title || 'Google Maps Location').trim(),
        uri: maps.uri.trim(),
      });
    }

    const snippets = maps?.placeAnswerSources?.reviewSnippets;
    if (Array.isArray(snippets)) {
      for (const snip of snippets) {
        if (snip?.uri && typeof snip.uri === 'string' && !seen.has(snip.uri)) {
          seen.add(snip.uri);
          out.push({
            type: 'maps',
            title: (snip.title || maps?.title || 'Google Maps Place Source').trim(),
            uri: snip.uri.trim(),
            snippet: typeof snip.content === 'string' ? snip.content.slice(0, 180) : undefined,
          });
        }
      }
    }
  }

  return out;
}

function normalizeConfidence(val: unknown): AiGeolocationHypothesis['confidence'] {
  const s = String(val ?? '').toLowerCase();
  if (s.includes('high')) return 'High';
  if (s.includes('med')) return 'Medium';
  return 'Low';
}

function parseOptionalCoord(val: unknown, maxAbs: number): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && Math.abs(val) <= maxAbs) {
    return Number(val.toFixed(6));
  }
  if (typeof val === 'string' && val.trim()) {
    const n = Number(val.trim());
    if (Number.isFinite(n) && Math.abs(n) <= maxAbs) return Number(n.toFixed(6));
  }
  return null;
}

/**
 * Safely normalizes raw structured JSON from /api/ai-osint/analyze into a typed AiOsintAnalysisResult.
 */
export function normalizeAiAnalysisResult(
  raw: unknown,
  usedRoiCrop = false,
): AiOsintAnalysisResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const rawHyps = Array.isArray(obj.geolocationHypotheses) ? obj.geolocationHypotheses : [];
  const geolocationHypotheses: AiGeolocationHypothesis[] = rawHyps
    .filter((h) => h && typeof h === 'object')
    .map((h, idx) => {
      const rec = h as Record<string, unknown>;
      return {
        rank: typeof rec.rank === 'number' ? rec.rank : idx + 1,
        placeName: String(rec.placeName ?? 'Unidentified Location').trim(),
        country: String(rec.country ?? 'Unknown').trim(),
        regionOrCity: String(rec.regionOrCity ?? '').trim(),
        confidence: normalizeConfidence(rec.confidence),
        latitude: parseOptionalCoord(rec.latitude, 90),
        longitude: parseOptionalCoord(rec.longitude, 180),
        evidence: String(rec.evidence ?? '').trim(),
      };
    })
    .filter((h) => h.placeName.length > 0);

  const rawClues = Array.isArray(obj.visualClues) ? obj.visualClues : [];
  const visualClues: AiVisualClue[] = rawClues
    .filter((c) => c && typeof c === 'object')
    .map((c) => {
      const rec = c as Record<string, unknown>;
      const rawCat = String(rec.category ?? 'Other') as AiVisualClue['category'];
      const category = VALID_CLUE_CATEGORIES.has(rawCat) ? rawCat : 'Other';
      return {
        category,
        observation: String(rec.observation ?? '').trim(),
        osintSignificance: String(rec.osintSignificance ?? '').trim(),
      };
    })
    .filter((c) => c.observation.length > 0);

  const rawTamper = (obj.tamperingAssessment && typeof obj.tamperingAssessment === 'object'
    ? obj.tamperingAssessment
    : {}) as Record<string, unknown>;
  const riskRaw = String(rawTamper.riskLevel ?? 'Low').toLowerCase();
  const riskLevel: 'Low' | 'Moderate' | 'Elevated' = riskRaw.includes('elev') || riskRaw.includes('high')
    ? 'Elevated'
    : riskRaw.includes('mod') || riskRaw.includes('med')
      ? 'Moderate'
      : 'Low';

  const rawPivots = Array.isArray(obj.recommendedPivots) ? obj.recommendedPivots : [];
  const recommendedPivots = rawPivots
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const rec = p as Record<string, unknown>;
      const t = String(rec.target ?? 'search').toLowerCase();
      const target: 'search' | 'maps' | 'social' =
        t === 'maps' ? 'maps' : t === 'social' ? 'social' : 'search';
      return {
        label: String(rec.label ?? 'OSINT Pivot').trim(),
        query: String(rec.query ?? '').trim(),
        target,
      };
    })
    .filter((p) => p.query.length > 0);

  return {
    executiveSummary: String(
      obj.executiveSummary ?? 'Visual OSINT assessment completed.',
    ).trim(),
    geolocationHypotheses,
    visualClues,
    chronolocationEstimate: String(
      obj.chronolocationEstimate ?? 'Insufficient lighting/seasonal cues for exact chronolocation.',
    ).trim(),
    tamperingAssessment: {
      riskLevel,
      summary: String(
        rawTamper.summary ?? 'No obvious visual manipulation artifacts identified.',
      ).trim(),
      anomalies: Array.isArray(rawTamper.anomalies)
        ? rawTamper.anomalies.map((a) => String(a).trim()).filter(Boolean)
        : [],
      syntheticLikelihoodNote: String(
        rawTamper.syntheticLikelihoodNote ?? 'Appears consistent with camera optics.',
      ).trim(),
    },
    recommendedPivots,
    usedRoiCrop,
    analyzedAt: new Date().toISOString(),
  };
}

/**
 * Summarizes verified client-side binary metadata + OCR context to ground AI OSINT prompts
 * without leaking raw binary buffers.
 */
export function buildAiEvidenceSummary(evidence: EvidenceItem): string {
  const lines: string[] = [
    `Filename: ${evidence.name} (${evidence.metadata.structure.format}, ${evidence.width}x${evidence.height}, ${evidence.byteLength.toLocaleString()} bytes)`,
    `Filename Heuristic: ${evidence.filenameHeuristic.likelyOrigin} (${evidence.filenameHeuristic.confidence})`,
  ];

  const m = evidence.metadata;
  if (m.cameraMake || m.cameraModel) {
    lines.push(`Camera: ${[m.cameraMake, m.cameraModel].filter(Boolean).join(' ')}`);
  }
  if (m.software) lines.push(`Software/Editor: ${m.software}`);
  if (m.dateTimeOriginal) {
    lines.push(
      `EXIF DateTimeOriginal: ${m.dateTimeOriginal}${m.offsetTimeOriginal ? ` (${m.offsetTimeOriginal})` : ''}`,
    );
  }
  if (m.gps) {
    lines.push(
      `Embedded GPS: ${m.gps.latitude.toFixed(6)}, ${m.gps.longitude.toFixed(6)}${
        m.gps.imgDirection !== undefined ? ` · Bearing ${m.gps.imgDirection}°` : ''
      }`,
    );
  } else {
    lines.push('Embedded GPS: None (absent or stripped)');
  }
  if (m.city || m.country || m.headline) {
    lines.push(
      `IPTC/XMP Context: ${[m.headline, m.city, m.country].filter(Boolean).join(' · ')}`,
    );
  }
  if (m.embeddedThumbnail) {
    lines.push(
      `Embedded Thumbnail: ${m.embeddedThumbnail.source} (${m.embeddedThumbnail.width ?? '?'}x${m.embeddedThumbnail.height ?? '?'})`,
    );
  }
  if (evidence.ocr?.fullText) {
    lines.push(`Extracted Visible Text (OCR): ${evidence.ocr.fullText.slice(0, 600)}`);
  }

  return lines.join('\n');
}

const DEEP_CATEGORY_KEYS: ReadonlyArray<import('../types/osint').DeepOsintCategoryKey> = [
  'billboardsAndSignage',
  'vehiclesAndPlates',
  'towersAndInfrastructure',
  'camerasAndSurveillance',
  'roadsAndMarkings',
  'peopleAndFaces',
  'areaAndEnvironment',
  'microTextsAndIdentifiers',
];

function normalizeLegibility(
  val: unknown,
): 'clear' | 'partially_blurred' | 'severely_blurred' {
  const s = String(val ?? '').toLowerCase();
  if (s.includes('sever')) return 'severely_blurred';
  if (s.includes('part') || s.includes('blur')) return 'partially_blurred';
  return 'clear';
}

function normalizeDeblurPreset(
  val: unknown,
): import('../types/osint').DeblurPresetId {
  const s = String(val ?? '').toLowerCase();
  if (s.includes('plate')) return 'plate';
  if (s.includes('motion')) return 'motion';
  if (s.includes('shadow') || s.includes('night') || s.includes('dark')) return 'shadow';
  return 'signage';
}

function clampUnit(n: unknown, fallback: number): number {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Number(Math.max(0, Math.min(1, v)).toFixed(4));
}

/**
 * Safely normalizes raw structured JSON from /api/ai-osint/deep-scan into a typed DeepOsintResult.
 */
export function normalizeDeepOsintResult(
  raw: unknown,
  mode: 'full' | 'enhanced-crop' = 'full',
): import('../types/osint').DeepOsintResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawCats = (obj.categories && typeof obj.categories === 'object'
    ? obj.categories
    : obj) as Record<string, unknown>;

  const categories = {} as Record<
    import('../types/osint').DeepOsintCategoryKey,
    import('../types/osint').DeepOsintClueItem[]
  >;

  for (const key of DEEP_CATEGORY_KEYS) {
    const list = Array.isArray(rawCats[key]) ? (rawCats[key] as unknown[]) : [];
    categories[key] = list
      .filter((item) => item && typeof item === 'object')
      .map((item) => {
        const rec = item as Record<string, unknown>;
        return {
          label: String(rec.label ?? 'Observed Clue').trim(),
          detail: String(rec.detail ?? '').trim(),
          extractedText:
            typeof rec.extractedText === 'string' && rec.extractedText.trim()
              ? rec.extractedText.trim()
              : undefined,
          regionHint:
            typeof rec.regionHint === 'string' && rec.regionHint.trim()
              ? rec.regionHint.trim()
              : undefined,
          confidence: normalizeConfidence(rec.confidence),
          legibility: normalizeLegibility(rec.legibility),
          pivotQuery:
            typeof rec.pivotQuery === 'string' && rec.pivotQuery.trim()
              ? rec.pivotQuery.trim()
              : undefined,
        };
      })
      .filter((item) => item.label.length > 0 && item.detail.length > 0);
  }

  const rawBlurTargets = Array.isArray(obj.blurryRegionsToEnhance)
    ? (obj.blurryRegionsToEnhance as unknown[])
    : [];
  const blurryRegionsToEnhance: import('../types/osint').DeepOsintBlurTarget[] = rawBlurTargets
    .filter((t) => t && typeof t === 'object')
    .map((t, idx) => {
      const rec = t as Record<string, unknown>;
      const boxObj = (rec.box && typeof rec.box === 'object'
        ? rec.box
        : rec) as Record<string, unknown>;
      const x = clampUnit(boxObj.x, 0.25);
      const y = clampUnit(boxObj.y, 0.25);
      const rawW = clampUnit(boxObj.width ?? boxObj.w, 0.25);
      const rawH = clampUnit(boxObj.height ?? boxObj.h, 0.2);
      const width = Math.max(0.05, Math.min(1 - x, rawW));
      const height = Math.max(0.05, Math.min(1 - y, rawH));

      return {
        id: `blur-target-${idx + 1}`,
        label: String(rec.label ?? `Blurry Region #${idx + 1}`).trim(),
        category: String(rec.category ?? 'Signage / Detail').trim(),
        reason: String(rec.reason ?? 'Partially blurred detail suitable for deconvolution enhancement.').trim(),
        recommendedPreset: normalizeDeblurPreset(rec.recommendedPreset),
        box: { x, y, width, height },
      };
    })
    .slice(0, 8);

  const rawPivots = Array.isArray(obj.priorityPivots) ? (obj.priorityPivots as unknown[]) : [];
  const priorityPivots = rawPivots
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const rec = p as Record<string, unknown>;
      const t = String(rec.target ?? 'search').toLowerCase();
      const target: 'search' | 'maps' | 'social' =
        t === 'maps' ? 'maps' : t === 'social' ? 'social' : 'search';
      return {
        label: String(rec.label ?? 'Micro-Clue Pivot').trim(),
        query: String(rec.query ?? '').trim(),
        target,
      };
    })
    .filter((p) => p.query.length > 0)
    .slice(0, 8);

  return {
    mode,
    summary: String(
      obj.summary ?? 'Ultra-deep forensic micro-clue scan completed across all scene layers.',
    ).trim(),
    categories,
    blurryRegionsToEnhance,
    priorityPivots,
    scannedAt: new Date().toISOString(),
  };
}

