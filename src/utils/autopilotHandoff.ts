import type {
  AutopilotHandoffPayload,
  AutopilotHandoffResult,
  BatchCorrelationReport,
  DuplicateDetectionReport,
  EvidenceItem,
  NormalizedTimelineEvent,
  PipelineForensicSnapshot,
  PipelineImageReport,
  ReverseEngineEntry,
  GeneratedPivotQuery,
} from '../types/osint';

export interface BuildHandoffInput {
  targetItems: EvidenceItem[];
  reports: PipelineImageReport[];
  correlation: BatchCorrelationReport;
  duplicates: DuplicateDetectionReport;
  timeline: NormalizedTimelineEvent[];
  reverseMatrixForActive: ReverseEngineEntry[];
  pivotQueriesForActive: GeneratedPivotQuery[];
  analystNotes?: string;
}

/**
 * Pure aggregator that compiles ALL outputs from every pipeline stage
 * (Stage 1: Metadata/Hex/Thumbnail/Specialized Plate-Sign-Billboard-Logo OCR,
 *  Stage 2: Batch Queue/Timeline/Duplicates/GPS,
 *  Stage 3: Pixel Forensics/ELA/Enhancement,
 *  Stage 4: Reverse Search Matrix,
 *  Stage 5: Queries/Maps/Solar Geometry)
 * into a single structured packet handed over to the Final AI Stage.
 */
export function buildCompletePipelineHandoffPayload(
  input: BuildHandoffInput,
): AutopilotHandoffPayload {
  const {
    targetItems,
    reports,
    correlation,
    duplicates,
    timeline,
    reverseMatrixForActive,
    pivotQueriesForActive,
    analystNotes,
  } = input;

  const reportById = new Map(reports.map((r) => [r.evidenceId, r]));

  const items = targetItems.map((ev) => {
    const rep = reportById.get(ev.id);
    const forensic: PipelineForensicSnapshot | undefined = rep?.forensicSnapshot;
    const specialized = rep?.specializedOcr ?? ev.specializedOcr;
    const ocr = rep?.ocr ?? ev.ocr;

    return {
      fileName: ev.name,
      dimensions: `${ev.width}x${ev.height}`,
      format: ev.metadata.structure.format,
      stage1InspectAndOcr: {
        tagCount: ev.metadata.entries.length,
        hasExif: ev.metadata.structure.hasExif,
        hasXmp: ev.metadata.structure.hasXmp,
        hasIptc: ev.metadata.structure.hasIptc,
        hasC2pa: ev.metadata.structure.hasC2pa,
        trailingBytes: ev.metadata.structure.trailingBytes,
        camera:
          [ev.metadata.cameraMake, ev.metadata.cameraModel].filter(Boolean).join(' ') ||
          'Stripped / Unknown',
        software: ev.metadata.software ?? null,
        dateTimeOriginal: ev.metadata.dateTimeOriginal ?? null,
        offsetTimeOriginal: ev.metadata.offsetTimeOriginal ?? null,
        gps: ev.metadata.gps
          ? {
              latitude: ev.metadata.gps.latitude,
              longitude: ev.metadata.gps.longitude,
              altitude: ev.metadata.gps.altitude ?? null,
              direction: ev.metadata.gps.imgDirection ?? null,
            }
          : null,
        embeddedThumbnail: ev.metadata.embeddedThumbnail
          ? {
              source: ev.metadata.embeddedThumbnail.source,
              byteOffsetHex: `0x${ev.metadata.embeddedThumbnail.byteOffset.toString(16).toUpperCase()}`,
              dimensions: `${ev.metadata.embeddedThumbnail.width ?? '?'}x${ev.metadata.embeddedThumbnail.height ?? '?'}`,
            }
          : null,
        filenameHeuristic: ev.filenameHeuristic.likelyOrigin,
        findings: ev.findings.map((f) => `[${f.severity.toUpperCase()}] ${f.title}: ${f.detail}`),
        ocrTranscriptPreview: ocr?.fullText.slice(0, 600) ?? null,
        ocrEntities: (ocr?.entities ?? []).slice(0, 12).map((e) => `${e.type}: ${e.value}`),
        specializedTargets: (specialized?.items ?? []).slice(0, 14).map((s) => ({
          category: s.category,
          text: s.text,
          hint: s.regionOrBrandHint,
          confidence: s.confidence,
          legibility: s.legibility,
        })),
      },
      stage3ForensicsAndEnhancement: forensic
        ? {
            elaMeanDiff: forensic.elaMeanDiff,
            elaPeakDiff: forensic.elaPeakDiff,
            elaHotspotRatioPct: forensic.elaHotspotRatio,
            noiseLevel: forensic.noiseLevel,
            assessment: forensic.assessment,
            enhancementAcuityGainPct: forensic.enhancementAcuityGainPct ?? null,
          }
        : null,
      stage4And5ReverseAndSolar: {
        sha256: ev.hashes.sha256,
        dHash: ev.hashes.dHash ?? null,
        reverseEngineCount: rep?.pivotSummary?.reverseEngineCount ?? reverseMatrixForActive.length,
        directReverseCount:
          rep?.pivotSummary?.directReverseCount ??
          reverseMatrixForActive.filter((r) => Boolean(r.directUrl)).length,
        generatedQueryCount: rep?.pivotSummary?.queryCount ?? pivotQueriesForActive.length,
        solarNote: rep?.pivotSummary?.solarNote ?? null,
        topQueries: (rep?.pivotSummary?.topQueries ?? pivotQueriesForActive.slice(0, 5)).map(
          (q) => `${q.platform}: ${q.queryText}`,
        ),
      },
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    imageCount: targetItems.length,
    stage2BatchTimelineDuplicates: {
      totalQueueCount: correlation.totalItems,
      exifPresentCount: correlation.exifPresentCount,
      gpsPresentCount: correlation.gpsPresentCount,
      metadataClusters: correlation.clusters.map(
        (c) => `${c.dimension}=${c.label} (${c.evidenceIds.length} photos)`,
      ),
      correlationLinks: correlation.links.map((l) => `${l.title}: ${l.detail}`),
      duplicateCounts: duplicates.counts,
      duplicatePairs: duplicates.pairs.slice(0, 8).map((p) => `${p.kind}: ${p.summary}`),
      chronologicalTimeline: timeline.map(
        (t) =>
          `${t.fileName} @ ${t.targetZoneLabel} (${t.timestampSource}${t.impliedSpeedKmh ? `, speed ${t.impliedSpeedKmh} km/h` : ''})`,
      ),
    },
    items,
    analystNotes: analystNotes?.trim() ? analystNotes.trim().slice(0, 1200) : null,
  };
}

/**
 * Safely normalizes the Stage 6 Final AI Handoff JSON verdict from Gemini.
 */
export function normalizeAutopilotHandoffResult(
  raw: Record<string, unknown>,
  stageCountFed: number,
  imageCount: number,
): AutopilotHandoffResult {
  const rawHypotheses = Array.isArray(raw.geolocationHypotheses)
    ? raw.geolocationHypotheses
    : [];
  const geolocationHypotheses = rawHypotheses.slice(0, 4).map((h, idx) => {
    const obj = (h && typeof h === 'object' ? h : {}) as Record<string, unknown>;
    const confRaw = String(obj.confidence ?? 'Medium').toLowerCase();
    const confidence: 'High' | 'Medium' | 'Low' =
      confRaw === 'high' ? 'High' : confRaw === 'low' ? 'Low' : 'Medium';
    return {
      rank: typeof obj.rank === 'number' ? obj.rank : idx + 1,
      placeName: String(obj.placeName ?? 'Unresolved Location'),
      country: String(obj.country ?? 'Unknown'),
      regionOrCity: String(obj.regionOrCity ?? ''),
      confidence,
      latitude:
        typeof obj.latitude === 'number' && Number.isFinite(obj.latitude)
          ? obj.latitude
          : null,
      longitude:
        typeof obj.longitude === 'number' && Number.isFinite(obj.longitude)
          ? obj.longitude
          : null,
      evidence: String(obj.evidence ?? ''),
    };
  });

  const rawStageMatrix = Array.isArray(raw.stageCrossVerification)
    ? raw.stageCrossVerification
    : [];
  const stageCrossVerification = rawStageMatrix.slice(0, 6).map((s) => {
    const obj = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const statusRaw = String(obj.alignment ?? 'consistent').toLowerCase();
    const alignment: 'corroborated' | 'contradiction' | 'inconclusive' =
      statusRaw === 'contradiction'
        ? 'contradiction'
        : statusRaw === 'corroborated'
          ? 'corroborated'
          : 'inconclusive';
    return {
      stageName: String(obj.stageName ?? 'Pipeline Stage'),
      alignment,
      takeaway: String(obj.takeaway ?? ''),
    };
  });

  const rawPivots = Array.isArray(raw.nextActionPivots) ? raw.nextActionPivots : [];
  const nextActionPivots = rawPivots.slice(0, 6).map((p) => {
    const obj = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    const tRaw = String(obj.target ?? 'search').toLowerCase();
    const target: 'search' | 'maps' | 'social' =
      tRaw === 'maps' ? 'maps' : tRaw === 'social' ? 'social' : 'search';
    return {
      label: String(obj.label ?? 'Pivot Query'),
      query: String(obj.query ?? ''),
      target,
    };
  });

  const riskRaw = String(raw.authenticityRisk ?? 'Moderate').toLowerCase();
  const authenticityRisk: 'Low' | 'Moderate' | 'Elevated' =
    riskRaw === 'low' ? 'Low' : riskRaw === 'elevated' ? 'Elevated' : 'Moderate';

  return {
    executiveVerdict: String(raw.executiveVerdict ?? ''),
    geolocationHypotheses,
    plateSignLogoLeads: Array.isArray(raw.plateSignLogoLeads)
      ? raw.plateSignLogoLeads.map(String).filter(Boolean).slice(0, 8)
      : [],
    forensicAndAuthenticityVerdict: String(raw.forensicAndAuthenticityVerdict ?? ''),
    authenticityRisk,
    chronolocationAndBatchVerdict: String(raw.chronolocationAndBatchVerdict ?? ''),
    stageCrossVerification,
    nextActionPivots,
    stageCountFed,
    imageCount,
    synthesizedAt: new Date().toISOString(),
  };
}

export interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

/**
 * Parses a single Server-Sent Events (SSE) frame block (`event: ...\ndata: ...`)
 * into a structured event name and JSON payload.
 */
export function parseSseEventBlock(block: string): ParsedSseEvent | null {
  const trimmed = block.trim();
  if (!trimmed) return null;
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim() || 'message';
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return null;
  try {
    const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      return { event, data: parsed };
    }
  } catch {
    return null;
  }
  return null;
}

