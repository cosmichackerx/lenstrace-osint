import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  Circle,
  Compass,
  Download,
  FileCode2,
  Layers,
  Loader2,
  MapPin,
  Play,
  Radio,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  SquareStop,
  Terminal,
  Upload,
  XCircle,
} from 'lucide-react';
import { RadarSweepBadge, WorkspaceHeaderRadarBar } from './RadarSweepBadge';
import type {
  AiGeolocationHypothesis,
  AiOsintAnalysisResult,
  AutopilotHandoffPayload,
  AutopilotHandoffResult,
  AutopilotStageKey,
  CodeScanResult,
  DeepOsintResult,
  EvidenceItem,
  ExtractedOsintEntity,
  GeneratedPivotQuery,
  OcrExtractionResult,
  PipelineForensicSnapshot,
  PipelineImageReport,
  PipelineStageStatus,
  PivotStatus,
  QueryBuilderParams,
  ReverseEngineEntry,
  ReverseSearchOptions,
  RoiRect,
  SpecializedOcrResult,
  TimelineOverride,
} from '../types/osint';
import {
  applyForensicEnhancementPixels,
  computeEdgeSharpnessMetric,
  computeElaPixels,
  computeElaQuantitativeStats,
  FORENSIC_ENHANCEMENT_PRESETS,
} from '../utils/forensics';
import { mergeOcrWithDeterministic } from '../utils/textOsint';
import { normalizeSpecializedOcrResult } from '../utils/specializedOcr';
import { buildReverseSearchMatrix } from '../utils/reverseSearch';
import {
  buildDefaultQueryParams,
  exifDateToWindow,
  generateAllPivotQueries,
} from '../utils/queryBuilder';
import { calculateSolarPosition } from '../utils/solarMath';
import { buildAiEvidenceSummary } from '../utils/aiOsint';
import { computeBatchCorrelation } from '../utils/batchCorrelation';
import { detectBatchDuplicates, DEFAULT_DUPLICATE_CONFIG } from '../utils/duplicateDetector';
import { buildNormalizedTimeline } from '../utils/timeline';
import {
  buildCompletePipelineHandoffPayload,
  parseSseEventBlock,
} from '../utils/autopilotHandoff';
import {
  buildBatchRawExifMetadataCsv,
  triggerFileDownload,
} from '../utils/reportExporter';
import { MetadataPanel } from './MetadataPanel';
import { BatchTimelinePanel, type BatchSubTab } from './BatchTimelinePanel';
import { ForensicsPanel } from './ForensicsPanel';
import { ReverseSearchPanel } from './ReverseSearchPanel';
import { QueriesPanel } from './QueriesPanel';
import { MapsGeoPanel } from './MapsGeoPanel';
import { AiOsintPanel } from './AiOsintPanel';
import { WsDiagnosticsMonitor } from './WsDiagnosticsMonitor';
import type { DiagnosticsSocketState } from '../hooks/useDiagnosticsSocket';

export interface AutoPilotWorkspaceProps {
  diagnostics: DiagnosticsSocketState;
  showDiagnosticsTab: boolean;
  onToggleDiagnosticsTab: (open: boolean) => void;
  queue: EvidenceItem[];
  activeEvidence: EvidenceItem | null;
  activeStage: AutopilotStageKey;
  onSelectStage: (stage: AutopilotStageKey) => void;
  queriesSubTab: 'queries' | 'maps';
  onSelectQueriesSubTab: (sub: 'queries' | 'maps') => void;
  requestedBatchSubTab: BatchSubTab | null;
  onConsumeRequestedBatchSubTab: () => void;
  roi: RoiRect | null;
  reverseOptions: ReverseSearchOptions;
  onChangeReverseOptions: (opts: ReverseSearchOptions) => void;
  reverseMatrix: ReverseEngineEntry[];
  allPivots: GeneratedPivotQuery[];
  queryParams: QueryBuilderParams;
  onChangeQueryParams: (next: QueryBuilderParams) => void;
  onResetQueryParamsFromMetadata: () => void;
  pivotStatuses: Record<string, PivotStatus>;
  onCyclePivotStatus: (id: string) => void;
  targetOffsetMinutes: number;
  onChangeTargetOffset: (offset: number) => void;
  timelineOverrides: Record<string, TimelineOverride>;
  onUpdateTimelineOverride: (id: string, next: TimelineOverride | null) => void;
  notes: string;
  isLoadingQueue: boolean;
  isExtractingOcr: boolean;
  ocrError: string | null;
  onSelectEvidence: (id: string) => void;
  onRemoveEvidence: (id: string) => void;
  onUploadFiles: (files: File[]) => void;
  onLoadAllSamples: () => void;
  onSynthesizeDuplicateAndCrop: () => void;
  onAddGeotaggedDemoCluster: () => void;
  onApplyRemoteUrlToCurrent: (url: string) => void;
  onRunVisionOcr: () => void;
  onUpdateOcrForActive: (ocr: OcrExtractionResult) => void;
  onSaveOcrForEvidence: (evidenceId: string, ocr: OcrExtractionResult) => void;
  onUpdateSpecializedOcrForActive: (spec: SpecializedOcrResult) => void;
  onSaveSpecializedOcrForEvidence: (evidenceId: string, spec: SpecializedOcrResult) => void;
  onUpdateCodeScanForActive?: (scan: CodeScanResult) => void;
  onCodeScanningChange?: (scanning: boolean) => void;
  onSendCodeToDorkHub?: (value: string) => void;
  onSaveAiForEvidence: (evidenceId: string, analysis: AiOsintAnalysisResult) => void;
  onSaveDeepOsintForActive: (deep: DeepOsintResult) => void;
  onSaveAutopilotHandoff: (evidenceId: string, handoff: AutopilotHandoffResult) => void;
  onEncodeActiveImageForAi: (useRoi: boolean) => Promise<{ base64: string; mimeType: string }>;
  onApplyAllOcrToQueries: (ocr: OcrExtractionResult, jumpToQueries: boolean) => void;
  onApplyEntityToQueries: (entity: ExtractedOsintEntity) => void;
  onApplyHypothesisToMaps: (hyp: AiGeolocationHypothesis) => void;
  onApplyPivotQuery: (query: string, target: 'search' | 'maps' | 'social') => void;
  onDownloadCropOrImage: () => void;
  onCopyCropToClipboard: () => Promise<boolean>;
  onDownloadHtmlLaunchpad: () => void;
}

const PIPELINE_STAGES: Array<{
  key: AutopilotStageKey;
  stepNum: number;
  title: string;
  shortTitle: string;
  subtitle: string;
}> = [
  {
    key: 'inspect',
    stepNum: 1,
    title: 'Inspect, EXIF & Plate/Sign OCR',
    shortTitle: '1. Inspect & OCR',
    subtitle: 'Binary EXIF/XMP/IPTC, Raw Hex & APP1 modal, thumbnail, and License Plate / Sign / Billboard / Logo OCR',
  },
  {
    key: 'batch',
    stepNum: 2,
    title: 'Batch, Timeline, Duplicates & GPS',
    shortTitle: '2. Batch & Geo Map',
    subtitle: 'Queue correlation, UTC timeline normalizer, EXIF diff, Recharts analytics, duplicate/crop scan & Leaflet heatmap',
  },
  {
    key: 'forensics',
    stepNum: 3,
    title: 'Forensics & Image Enhancement',
    shortTitle: '3. Clarity & ELA',
    subtitle: 'Unsharp masking, Richardson-Lucy deconvolution, bilateral noise reduction, ELA, noise residual & LSB',
  },
  {
    key: 'reverse',
    stepNum: 4,
    title: 'Reverse Image Search Matrix',
    shortTitle: '4. Reverse Search',
    subtitle: '16 visual search engines, direct URL & manual fallbacks, ROI crop upload & offline launchpad',
  },
  {
    key: 'queries',
    stepNum: 5,
    title: 'Queries, Maps & Solar Shadow',
    shortTitle: '5. Queries & Solar',
    subtitle: 'Multi-engine OSINT dorks, social pivots, Overpass Turbo & Solar Angle / Building Shadow calculator',
  },
  {
    key: 'ai_handoff',
    stepNum: 6,
    title: 'Final Step: AI Intelligence Handoff',
    shortTitle: '6. AI Handoff',
    subtitle: 'Hands ALL outputs from Stages 1–5 to Gemini AI for unified verdict, geolocation & deep micro-clue audit',
  },
];

function decodeHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });
}

async function encodeItemToJpegBase64(
  objectUrl: string,
  roiRect?: RoiRect | null,
): Promise<{ base64: string; mimeType: string }> {
  const img = await decodeHtmlImage(objectUrl);
  const wNat = img.naturalWidth || 1;
  const hNat = img.naturalHeight || 1;
  const sx = roiRect ? Math.round(roiRect.x * wNat) : 0;
  const sy = roiRect ? Math.round(roiRect.y * hNat) : 0;
  const sw = roiRect ? Math.max(16, Math.round(roiRect.width * wNat)) : wNat;
  const sh = roiRect ? Math.max(16, Math.round(roiRect.height * hNat)) : hNat;

  const maxDim = 1350;
  const scale = Math.min(1, maxDim / Math.max(sw, sh, 1));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  const base64 = dataUrl.split(',')[1] ?? '';
  if (!base64) throw new Error('Failed to encode image bytes');
  return { base64, mimeType: 'image/jpeg' };
}

/**
 * Runs real offscreen-canvas ELA + high-pass noise variance + optical enhancement acuity measurement.
 */
async function computeAutomatedForensicsAndClarity(
  objectUrl: string,
): Promise<PipelineForensicSnapshot> {
  const img = await decodeHtmlImage(objectUrl);
  const maxDim = 420;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(16, Math.round((img.naturalWidth || 320) * scale));
  const h = Math.max(16, Math.round((img.naturalHeight || 240) * scale));

  const origCanvas = document.createElement('canvas');
  origCanvas.width = w;
  origCanvas.height = h;
  const oCtx = origCanvas.getContext('2d', { willReadFrequently: true });
  if (!oCtx) throw new Error('Canvas unavailable');
  oCtx.drawImage(img, 0, 0, w, h);
  const origData = oCtx.getImageData(0, 0, w, h);

  // Recompress at JPEG quality 90 and measure ELA diff
  const recompUrl = origCanvas.toDataURL('image/jpeg', 0.9);
  const recompImg = await decodeHtmlImage(recompUrl);
  const reCanvas = document.createElement('canvas');
  reCanvas.width = w;
  reCanvas.height = h;
  const rCtx = reCanvas.getContext('2d', { willReadFrequently: true });
  if (!rCtx) throw new Error('Canvas unavailable');
  rCtx.drawImage(recompImg, 0, 0, w, h);
  const reData = rCtx.getImageData(0, 0, w, h);

  const stats = computeElaQuantitativeStats(origData.data, reData.data);
  const elaPixels = computeElaPixels(origData.data, reData.data, 18);
  rCtx.putImageData(new ImageData(new Uint8ClampedArray(elaPixels), w, h), 0, 0);
  const elaPreviewUrl = reCanvas.toDataURL('image/png');

  // High-pass Laplacian noise level
  const src = origData.data;
  let noiseSum = 0;
  let noiseSamples = 0;
  for (let y = 1; y < h - 1; y += 2) {
    for (let x = 1; x < w - 1; x += 2) {
      const idx = (y * w + x) * 4;
      const center = src[idx] * 4;
      const neighbors =
        src[((y - 1) * w + x) * 4] +
        src[((y + 1) * w + x) * 4] +
        src[(y * w + (x - 1)) * 4] +
        src[(y * w + (x + 1)) * 4];
      noiseSum += Math.abs(center - neighbors);
      noiseSamples++;
    }
  }
  const noiseLevel = Number((noiseSum / Math.max(1, noiseSamples)).toFixed(1));

  // Quick optical enhancement acuity probe on a compact 220px downsample
  const pScale = Math.min(1, 220 / Math.max(w, h));
  const pw = Math.max(16, Math.round(w * pScale));
  const ph = Math.max(16, Math.round(h * pScale));
  const pCanvas = document.createElement('canvas');
  pCanvas.width = pw;
  pCanvas.height = ph;
  const pCtx = pCanvas.getContext('2d', { willReadFrequently: true });
  let enhancementAcuityGainPct = 0;
  if (pCtx) {
    pCtx.drawImage(origCanvas, 0, 0, pw, ph);
    const pData = pCtx.getImageData(0, 0, pw, ph);
    const before = computeEdgeSharpnessMetric(pData.data, pw, ph);
    const enhanced = applyForensicEnhancementPixels(
      pData.data,
      pw,
      ph,
      FORENSIC_ENHANCEMENT_PRESETS.blurry_text.params,
    );
    const after = computeEdgeSharpnessMetric(enhanced, pw, ph);
    enhancementAcuityGainPct = before > 0 ? Math.round(((after - before) / before) * 100) : 0;
  }

  return {
    elaMeanDiff: stats.meanDiff,
    elaPeakDiff: stats.peakDiff,
    elaHotspotRatio: stats.hotspotRatio,
    noiseLevel,
    elaPreviewUrl,
    assessment: stats.assessment,
    enhancementAcuityGainPct,
  };
}

function makeReport(ev: EvidenceItem): PipelineImageReport {
  const mk = (stage: PipelineImageReport['stages']['metadata']['stage'], label: string) => ({
    stage,
    label,
    status: 'pending' as PipelineStageStatus,
    detail: 'Queued',
  });
  return {
    evidenceId: ev.id,
    fileName: ev.name,
    objectUrl: ev.objectUrl,
    stages: {
      metadata: mk('metadata', 'EXIF / XMP / Thumbnail'),
      hashing: mk('hashing', 'Hashes & Duplicates'),
      forensics: mk('forensics', 'ELA, Noise & Clarity'),
      ocr: mk('ocr', 'Plate/Sign/Logo & Vision OCR'),
      pivots: mk('pivots', 'Reverse, Queries & Solar'),
      ai: mk('ai', 'Final AI Handoff'),
    },
    metadataSummary: {
      tagCount: ev.metadata.entries.length,
      hasExif: ev.metadata.structure.hasExif,
      hasGps: Boolean(ev.metadata.gps),
      hasThumbnail: Boolean(ev.metadata.embeddedThumbnail),
      camera:
        [ev.metadata.cameraMake, ev.metadata.cameraModel].filter(Boolean).join(' ') ||
        'Stripped / Unknown',
      timestamp:
        ev.metadata.dateTimeOriginal || ev.filenameHeuristic.extractedDate || 'Undated',
      highRiskFindings: ev.findings.filter((f) => f.severity === 'high').length,
    },
  };
}

const STAGE_TRANSITION_VARIANTS = {
  enter: (direction: number) => ({
    opacity: 0,
    x: direction >= 0 ? 22 : -22,
  }),
  center: {
    opacity: 1,
    x: 0,
  },
  exit: (direction: number) => ({
    opacity: 0,
    x: direction >= 0 ? -22 : 22,
  }),
};

function StageBadgeIcon({ status }: { status: PipelineStageStatus }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      {status === 'running' ? (
        <motion.span
          key="running"
          initial={{ scale: 0.7, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.7, opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="relative inline-flex items-center justify-center shrink-0"
        >
          <span className="absolute inset-0 rounded-full bg-sky-400/40 animate-ping" />
          <Loader2 className="relative w-3.5 h-3.5 text-sky-600 dark:text-sky-400 animate-spin" aria-hidden="true" />
        </motion.span>
      ) : status === 'done' ? (
        <motion.span
          key="done"
          initial={{ scale: 0.55, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.7, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 460, damping: 24 }}
          className="inline-flex shrink-0"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        </motion.span>
      ) : status === 'error' ? (
        <motion.span
          key="error"
          initial={{ scale: 0.7, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.7, opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="inline-flex shrink-0"
        >
          <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
        </motion.span>
      ) : (
        <motion.span
          key="pending"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="inline-flex shrink-0"
        >
          <Circle className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600" aria-hidden="true" />
        </motion.span>
      )}
    </AnimatePresence>
  );
}

export function AutoPilotWorkspace(props: AutoPilotWorkspaceProps) {
  const {
    diagnostics,
    showDiagnosticsTab,
    onToggleDiagnosticsTab,
    queue,
    activeEvidence,
    activeStage,
    onSelectStage,
    queriesSubTab,
    onSelectQueriesSubTab,
    requestedBatchSubTab,
    onConsumeRequestedBatchSubTab,
    roi,
    reverseOptions,
    onChangeReverseOptions,
    reverseMatrix,
    allPivots,
    queryParams,
    onChangeQueryParams,
    onResetQueryParamsFromMetadata,
    pivotStatuses,
    onCyclePivotStatus,
    targetOffsetMinutes,
    onChangeTargetOffset,
    timelineOverrides,
    onUpdateTimelineOverride,
    notes,
    isLoadingQueue,
    isExtractingOcr,
    ocrError,
    onSelectEvidence,
    onRemoveEvidence,
    onUploadFiles,
    onLoadAllSamples,
    onSynthesizeDuplicateAndCrop,
    onAddGeotaggedDemoCluster,
    onApplyRemoteUrlToCurrent,
    onRunVisionOcr,
    onUpdateOcrForActive,
    onSaveOcrForEvidence,
    onUpdateSpecializedOcrForActive,
    onSaveSpecializedOcrForEvidence,
    onUpdateCodeScanForActive,
    onCodeScanningChange,
    onSendCodeToDorkHub,
    onSaveAiForEvidence,
    onSaveDeepOsintForActive,
    onSaveAutopilotHandoff,
    onEncodeActiveImageForAi,
    onApplyAllOcrToQueries,
    onApplyEntityToQueries,
    onApplyHypothesisToMaps,
    onApplyPivotQuery,
    onDownloadCropOrImage,
    onCopyCropToClipboard,
    onDownloadHtmlLaunchpad,
  } = props;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [scope, setScope] = useState<'single' | 'batch'>('single');
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>(() =>
    queue.map((q) => q.id),
  );
  const [isRunning, setIsRunning] = useState(false);
  const [isHandingOffAi, setIsHandingOffAi] = useState(false);
  const [reports, setReports] = useState<PipelineImageReport[]>([]);
  const [stageStatuses, setStageStatuses] = useState<Record<AutopilotStageKey, PipelineStageStatus>>({
    inspect: 'pending',
    batch: 'pending',
    forensics: 'pending',
    reverse: 'pending',
    queries: 'pending',
    ai_handoff: 'pending',
  });
  const [handoffResult, setHandoffResult] = useState<AutopilotHandoffResult | null>(
    activeEvidence?.autopilotHandoff ?? null,
  );
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [showRawPayload, setShowRawPayload] = useState(false);
  const [completedStages, setCompletedStages] = useState(0);

  // Real-time live progress & SSE token stream state
  const [liveStreamEnabled, setLiveStreamEnabled] = useState(true);
  const [liveStreamLogs, setLiveStreamLogs] = useState<
    Array<{
      id: string;
      time: string;
      stage: string;
      message: string;
      level: 'info' | 'active' | 'done' | 'warn';
    }>
  >([]);
  const [aiStreamBuffer, setAiStreamBuffer] = useState('');
  const [aiStreamPhase, setAiStreamPhase] = useState('');
  const [aiStreamProvider, setAiStreamProvider] = useState<'gemini' | 'groq-fallback' | null>(
    null,
  );
  const [aiStreamChars, setAiStreamChars] = useState(0);
  const [streamElapsedMs, setStreamElapsedMs] = useState(0);
  const streamScrollRef = useRef<HTMLDivElement>(null);
  const tokenScrollRef = useRef<HTMLPreElement>(null);

  const pushStreamLog = (
    stage: string,
    message: string,
    level: 'info' | 'active' | 'done' | 'warn' = 'info',
  ) => {
    const time = new Date().toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setLiveStreamLogs((prev) => [
      ...prev.slice(-39),
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time,
        stage,
        message,
        level,
      },
    ]);
    diagnostics.emitPipelineTelemetry({
      stage,
      action:
        level === 'done'
          ? 'done'
          : level === 'warn'
            ? 'error'
            : level === 'active'
              ? 'progress'
              : 'metric',
      message,
      activeClientThreads: level === 'active' ? 1 : level === 'done' && stage === 'Stage 6' ? 0 : undefined,
    });
  };

  // Live elapsed timer while AutoPilot or Final AI Handoff is active
  useEffect(() => {
    if (!isRunning && !isHandingOffAi) return;
    const startedAt = Date.now();
    setStreamElapsedMs(0);
    const id = window.setInterval(() => {
      setStreamElapsedMs(Date.now() - startedAt);
    }, 100);
    return () => window.clearInterval(id);
  }, [isRunning, isHandingOffAi]);

  // Auto-scroll live event feed and incoming AI token viewport
  useEffect(() => {
    if (streamScrollRef.current) {
      streamScrollRef.current.scrollTop = streamScrollRef.current.scrollHeight;
    }
  }, [liveStreamLogs.length]);

  useEffect(() => {
    if (tokenScrollRef.current) {
      tokenScrollRef.current.scrollTop = tokenScrollRef.current.scrollHeight;
    }
  }, [aiStreamBuffer.length]);

  // Track directional navigation between pipeline stages for smooth slide transitions
  const stageIdxNow = PIPELINE_STAGES.findIndex((s) => s.key === activeStage);
  const prevStageIndexRef = useRef<number>(stageIdxNow >= 0 ? stageIdxNow : 0);
  const stageDirection = stageIdxNow >= prevStageIndexRef.current ? 1 : -1;
  useEffect(() => {
    if (stageIdxNow >= 0) {
      prevStageIndexRef.current = stageIdxNow;
    }
  }, [stageIdxNow]);

  // Sync batch selection when queue changes
  useEffect(() => {
    setSelectedBatchIds((prev) => {
      const valid = prev.filter((id) => queue.some((q) => q.id === id));
      const newOnes = queue.filter((q) => !prev.includes(q.id)).map((q) => q.id);
      return [...valid, ...newOnes];
    });
  }, [queue]);

  // Sync saved handoff verdict when active evidence changes
  useEffect(() => {
    if (activeEvidence?.autopilotHandoff) {
      setHandoffResult(activeEvidence.autopilotHandoff);
    }
  }, [activeEvidence?.id, activeEvidence?.autopilotHandoff]);

  const targetItems = useMemo(() => {
    if (scope === 'single') {
      return activeEvidence ? [activeEvidence] : queue.slice(0, 1);
    }
    const idSet = new Set(selectedBatchIds);
    const chosen = queue.filter((q) => idSet.has(q.id));
    return chosen.length > 0 ? chosen : queue;
  }, [scope, activeEvidence, queue, selectedBatchIds]);

  const batchCorrelation = useMemo(() => computeBatchCorrelation(queue), [queue]);
  const batchDuplicates = useMemo(
    () => detectBatchDuplicates(queue, DEFAULT_DUPLICATE_CONFIG),
    [queue],
  );
  const normalizedTimeline = useMemo(
    () => buildNormalizedTimeline(queue, targetOffsetMinutes, timelineOverrides),
    [queue, targetOffsetMinutes, timelineOverrides],
  );

  // Always maintain a live, up-to-date compiled Stage 1-5 handoff packet ready for Stage 6 AI
  const liveHandoffPayload: AutopilotHandoffPayload = useMemo(
    () =>
      buildCompletePipelineHandoffPayload({
        targetItems,
        reports,
        correlation: batchCorrelation,
        duplicates: batchDuplicates,
        timeline: normalizedTimeline,
        reverseMatrixForActive: reverseMatrix,
        pivotQueriesForActive: allPivots,
        analystNotes: notes,
      }),
    [
      targetItems,
      reports,
      batchCorrelation,
      batchDuplicates,
      normalizedTimeline,
      reverseMatrix,
      allPivots,
      notes,
    ],
  );

  const stageSummaryBadges = useMemo(() => {
    const specCount = activeEvidence?.specializedOcr?.items.length ?? 0;
    const tagCount = activeEvidence?.metadata.entries.length ?? 0;
    const dupCount = batchDuplicates.pairs.length;
    const activeRep = reports.find((r) => r.evidenceId === activeEvidence?.id);
    const elaText = activeRep?.forensicSnapshot
      ? `ELA ${activeRep.forensicSnapshot.elaMeanDiff}`
      : 'Ready';
    return {
      inspect: `${tagCount} tags · ${specCount} targets`,
      batch: `${queue.length} queued · ${dupCount} dup`,
      forensics: elaText,
      reverse: `${reverseMatrix.length} engines`,
      queries: `${allPivots.length} pivots`,
      ai_handoff: handoffResult ? `Verdict (${handoffResult.authenticityRisk})` : '5 stages → AI',
    };
  }, [
    activeEvidence,
    batchDuplicates.pairs.length,
    reports,
    queue.length,
    reverseMatrix.length,
    allPivots.length,
    handoffResult,
  ]);

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) {
      onUploadFiles(files);
      if (files.length > 1) setScope('batch');
    }
    e.target.value = '';
  };

  const toggleBatchItem = (id: string) => {
    setSelectedBatchIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const executeFinalAiHandoff = async (
    payloadToSend: AutopilotHandoffPayload,
    itemsForImages: EvidenceItem[],
    signal?: AbortSignal,
  ) => {
    setIsHandingOffAi(true);
    setHandoffError(null);
    setAiStreamBuffer('');
    setAiStreamChars(0);
    setAiStreamProvider(null);
    setAiStreamPhase('Encoding evidence frames & compiling Stage 1–5 telemetry...');
    setStageStatuses((prev) => ({ ...prev, ai_handoff: 'running' }));
    pushStreamLog(
      'Stage 6',
      liveStreamEnabled
        ? 'Opening live SSE synthesis stream for Stages 1–5 handoff...'
        : 'Dispatching standard JSON synthesis request for Stages 1–5 handoff...',
      'active',
    );

    try {
      const encodedImages: Array<{ imageBase64: string; mimeType: string }> = [];
      for (const item of itemsForImages.slice(0, 3)) {
        if (!item.corsRestricted && item.objectUrl) {
          try {
            const useRoi = Boolean(roi && activeEvidence?.id === item.id);
            const enc = await encodeItemToJpegBase64(item.objectUrl, useRoi ? roi : null);
            encodedImages.push({ imageBase64: enc.base64, mimeType: enc.mimeType });
          } catch {
            // Skip image bytes if canvas encode failed; structured telemetry still goes to AI
          }
        }
      }

      pushStreamLog(
        'Stage 6',
        `Encoded ${encodedImages.length} evidence ${encodedImages.length === 1 ? 'frame' : 'frames'} + ${itemsForImages.length} telemetry dossier(s).`,
        'info',
      );

      const applyFinalResult = (
        result: AutopilotHandoffResult,
        provider?: 'gemini' | 'groq-fallback',
        fallbackModel?: string,
      ) => {
        const enrichedResult: AutopilotHandoffResult = {
          ...result,
          providerUsed: provider,
          fallbackModel,
        };
        setHandoffResult(enrichedResult);
        setAiStreamProvider(provider ?? 'gemini');
        setAiStreamPhase(
          provider === 'groq-fallback'
            ? `Synthesis complete via Groq fallback (${fallbackModel ?? 'llama-4-scout'})`
            : 'Final AI intelligence verdict synthesized',
        );
        setStageStatuses((prev) => ({ ...prev, ai_handoff: 'done' }));
        const focusId = activeEvidence?.id ?? itemsForImages[0]?.id;
        if (focusId) {
          onSaveAutopilotHandoff(focusId, enrichedResult);
        }
        setReports((prev) =>
          prev.map((r) => ({
            ...r,
            stages: {
              ...r.stages,
              ai: {
                ...r.stages.ai,
                status: 'done',
                detail: `Final AI Verdict ready (${result.geolocationHypotheses[0]?.placeName ?? 'Synthesized'})`,
              },
            },
          })),
        );
        pushStreamLog(
          'Stage 6',
          `Final AI Verdict ready · Risk: ${result.authenticityRisk} · Primary lead: ${
            result.geolocationHypotheses[0]?.placeName ?? 'Synthesized'
          }`,
          'done',
        );
      };

      if (liveStreamEnabled) {
        const res = await fetch('/api/ai-osint/autopilot-handoff-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            handoffPayload: payloadToSend,
            images: encodedImages,
            stageCountFed: 5,
          }),
        });

        if (!res.ok) {
          let errMsg = `Final AI live stream failed (HTTP ${res.status}).`;
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) errMsg = errJson.error;
          } catch {
            // ignore non-JSON error body
          }
          throw new Error(errMsg);
        }

        if (!res.body) {
          throw new Error('Live stream response body unavailable.');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';
        let receivedFinalResult = false;
        let runningChars = 0;

        const handleBlock = (rawBlock: string) => {
          const parsed = parseSseEventBlock(rawBlock);
          if (!parsed) return;
          if (parsed.event === 'status') {
            const payload = parsed.data as {
              message?: string;
              provider?: 'gemini' | 'groq-fallback';
              phase?: string;
            };
            if (payload.provider) setAiStreamProvider(payload.provider);
            if (payload.message) {
              setAiStreamPhase(payload.message);
              pushStreamLog(
                'Stage 6',
                payload.message,
                payload.phase === 'fallback' || payload.phase === 'groq-fallback'
                  ? 'warn'
                  : 'active',
              );
            }
          } else if (parsed.event === 'token') {
            const payload = parsed.data as {
              chunk?: string;
              text?: string;
              totalChars?: number;
              provider?: 'gemini' | 'groq-fallback';
            };
            if (payload.provider) setAiStreamProvider(payload.provider);
            const piece = payload.chunk ?? payload.text ?? '';
            if (piece) {
              runningChars =
                typeof payload.totalChars === 'number'
                  ? payload.totalChars
                  : runningChars + piece.length;
              setAiStreamChars(runningChars);
              setAiStreamBuffer((prev) => (prev + piece).slice(-6000));
            }
          } else if (parsed.event === 'result') {
            const payload = parsed.data as {
              result?: AutopilotHandoffResult;
              provider?: 'gemini' | 'groq-fallback';
              fallbackModel?: string;
            };
            if (payload.result) {
              receivedFinalResult = true;
              applyFinalResult(payload.result, payload.provider, payload.fallbackModel);
            }
          } else if (parsed.event === 'error') {
            const payload = parsed.data as { error?: string };
            throw new Error(payload.error || 'Live AI synthesis stream reported an error.');
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          const frames = sseBuffer.split(/\r?\n\r?\n/);
          sseBuffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (frame.trim()) handleBlock(frame);
          }
        }

        if (sseBuffer.trim()) {
          handleBlock(sseBuffer);
        }

        if (!receivedFinalResult && !signal?.aborted) {
          throw new Error('Live stream ended before final AI verdict was received.');
        }
      } else {
        const res = await fetch('/api/ai-osint/autopilot-handoff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            handoffPayload: payloadToSend,
            images: encodedImages,
            stageCountFed: 5,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          result?: AutopilotHandoffResult;
          provider?: 'gemini' | 'groq-fallback';
          fallbackModel?: string;
          error?: string;
        };
        if (!res.ok || !data.result) {
          throw new Error(data.error || `Final AI Handoff failed (HTTP ${res.status}).`);
        }
        applyFinalResult(data.result, data.provider, data.fallbackModel);
      }
    } catch (err) {
      if (signal?.aborted) {
        pushStreamLog('Stage 6', 'Live stream aborted by analyst.', 'warn');
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Final AI Handoff request failed.';
      setHandoffError(message);
      setAiStreamPhase('Stream halted with error');
      setStageStatuses((prev) => ({ ...prev, ai_handoff: 'error' }));
      pushStreamLog('Stage 6', message, 'warn');
    } finally {
      setIsHandingOffAi(false);
    }
  };

  const handleRunAutoPilot = async () => {
    if (targetItems.length === 0 || isRunning) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const signal = controller.signal;

    setIsRunning(true);
    setRunError(null);
    setHandoffError(null);
    setCompletedStages(0);
    setLiveStreamLogs([]);
    setAiStreamBuffer('');
    setAiStreamChars(0);
    setStageStatuses({
      inspect: 'running',
      batch: 'pending',
      forensics: 'pending',
      reverse: 'pending',
      queries: 'pending',
      ai_handoff: 'pending',
    });
    pushStreamLog(
      'Stage 1',
      `AutoPilot started for ${targetItems.length} ${targetItems.length === 1 ? 'photo' : 'photos'} — inspecting EXIF/APP1/XMP & running plate/sign OCR...`,
      'active',
    );

    const workingReports = targetItems.map(makeReport);
    setReports(workingReports);
    const updatedItems: EvidenceItem[] = [...targetItems];

    try {
      // --- STAGE 1: Inspect, Binary EXIF/XMP/Thumbnail + General OCR + Dedicated Plate/Sign/Billboard/Logo OCR ---
      for (let idx = 0; idx < updatedItems.length; idx++) {
        if (signal.aborted) break;
        const item = updatedItems[idx];
        const rep = workingReports[idx];
        rep.stages.metadata = {
          ...rep.stages.metadata,
          status: 'done',
          detail: `${item.metadata.entries.length} EXIF/XMP tags · ${item.findings.length} findings · ${
            item.metadata.embeddedThumbnail ? 'Thumbnail carved' : 'No thumbnail'
          }`,
        };

        // Run Specialized Plate/Sign/Billboard/Logo OCR + General OCR when pixels are accessible
        if (!item.corsRestricted && item.objectUrl) {
          rep.stages.ocr = {
            ...rep.stages.ocr,
            status: 'running',
            detail: 'Scanning plates, storefronts, billboards, corporate logos & full OCR...',
          };
          setReports([...workingReports]);

          let workingItem = item;
          try {
            const encoded = await encodeItemToJpegBase64(item.objectUrl);

            // Run both general OCR and specialized plate/sign/billboard/logo OCR
            const [ocrRes, specRes] = await Promise.all([
              fetch('/api/extract-text', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal,
                body: JSON.stringify({
                  imageBase64: encoded.base64,
                  mimeType: encoded.mimeType,
                  fileName: item.name,
                }),
              }),
              fetch('/api/ocr/specialized', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal,
                body: JSON.stringify({
                  imageBase64: encoded.base64,
                  mimeType: encoded.mimeType,
                  focusCategory: 'all',
                  fileName: item.name,
                }),
              }),
            ]);

            if (ocrRes.ok) {
              const ocrJson = (await ocrRes.json()) as { result?: Partial<OcrExtractionResult> };
              if (ocrJson.result) {
                const merged = mergeOcrWithDeterministic({
                  ...ocrJson.result,
                  source: 'vision-ai',
                  extractedAt: new Date().toISOString(),
                });
                workingItem = { ...workingItem, ocr: merged };
                rep.ocr = merged;
                onSaveOcrForEvidence(item.id, merged);
              }
            }

            if (specRes.ok) {
              const specJson = (await specRes.json()) as {
                result?: Partial<SpecializedOcrResult>;
              };
              if (specJson.result) {
                const normalizedSpec = normalizeSpecializedOcrResult(
                  specJson.result,
                  workingItem.ocr?.fullText ?? '',
                  'vision-ai',
                );
                workingItem = { ...workingItem, specializedOcr: normalizedSpec };
                rep.specializedOcr = normalizedSpec;
                onSaveSpecializedOcrForEvidence(item.id, normalizedSpec);
              }
            }

            // Fallback deterministic specialized extraction if API was unavailable
            if (!workingItem.specializedOcr) {
              const fallbackSpec = normalizeSpecializedOcrResult(
                {},
                [
                  workingItem.ocr?.fullText ?? '',
                  workingItem.metadata.headline ?? '',
                  workingItem.metadata.keywords.join(' '),
                ].join('\n'),
                'deterministic',
              );
              workingItem = { ...workingItem, specializedOcr: fallbackSpec };
              rep.specializedOcr = fallbackSpec;
              onSaveSpecializedOcrForEvidence(item.id, fallbackSpec);
            }

            updatedItems[idx] = workingItem;
            rep.stages.ocr = {
              ...rep.stages.ocr,
              status: 'done',
              detail: `${workingItem.ocr?.entities.length ?? 0} OCR entities · ${
                workingItem.specializedOcr?.items.length ?? 0
              } plate/sign/logo targets`,
            };
          } catch (err) {
            if (signal.aborted) break;
            rep.stages.ocr = {
              ...rep.stages.ocr,
              status: 'error',
              detail: err instanceof Error ? err.message : 'OCR scan error',
            };
          }
        } else {
          rep.stages.ocr = {
            ...rep.stages.ocr,
            status: 'skipped',
            detail: 'CORS-restricted remote image',
          };
        }
        setReports([...workingReports]);
      }

      if (signal.aborted) return;
      setCompletedStages(1);
      setStageStatuses((prev) => ({ ...prev, inspect: 'done', batch: 'running' }));
      pushStreamLog(
        'Stage 1',
        `Completed EXIF/XMP & OCR extraction across ${updatedItems.length} target(s).`,
        'done',
      );
      pushStreamLog(
        'Stage 2',
        'Correlating batch queue, UTC timeline normalizer, duplicates & GPS waypoints...',
        'active',
      );

      // --- STAGE 2: Batch Queue Correlation, Timeline Normalizer, Duplicate Detector & GPS ---
      const freshCorrelation = computeBatchCorrelation(
        queue.map((q) => updatedItems.find((u) => u.id === q.id) ?? q),
      );
      const freshDuplicates = detectBatchDuplicates(queue, DEFAULT_DUPLICATE_CONFIG);
      const freshTimeline = buildNormalizedTimeline(
        queue,
        targetOffsetMinutes,
        timelineOverrides,
      );

      for (const rep of workingReports) {
        const item = updatedItems.find((u) => u.id === rep.evidenceId)!;
        rep.stages.hashing = {
          ...rep.stages.hashing,
          status: 'done',
          detail: `SHA-256 ${item.hashes.sha256.slice(0, 12)}… · ${freshDuplicates.pairs.length} duplicate pairs · ${freshCorrelation.clusters.length} batch clusters`,
        };
      }
      setReports([...workingReports]);
      setCompletedStages(2);
      setStageStatuses((prev) => ({ ...prev, batch: 'done', forensics: 'running' }));
      pushStreamLog(
        'Stage 2',
        `Batch correlation complete (${freshCorrelation.clusters.length} clusters, ${freshDuplicates.pairs.length} duplicate pairs).`,
        'done',
      );
      pushStreamLog(
        'Stage 3',
        'Computing Error Level Analysis (ELA), Laplacian noise residual & optical acuity gain...',
        'active',
      );

      // --- STAGE 3: Automated Pixel Forensics (ELA + Laplacian Noise + Optical Enhancement Acuity) ---
      for (let idx = 0; idx < updatedItems.length; idx++) {
        if (signal.aborted) break;
        const item = updatedItems[idx];
        const rep = workingReports[idx];
        if (!item.corsRestricted && item.objectUrl) {
          try {
            const snap = await computeAutomatedForensicsAndClarity(item.objectUrl);
            rep.forensicSnapshot = snap;
            rep.stages.forensics = {
              ...rep.stages.forensics,
              status: 'done',
              detail: `ELA mean ${snap.elaMeanDiff} · hotspots ${snap.elaHotspotRatio}% · noise ${snap.noiseLevel} · clarity ${
                snap.enhancementAcuityGainPct !== undefined
                  ? `+${snap.enhancementAcuityGainPct}%`
                  : 'ready'
              }`,
            };
          } catch (err) {
            rep.stages.forensics = {
              ...rep.stages.forensics,
              status: 'error',
              detail: err instanceof Error ? err.message : 'Forensic canvas pass failed',
            };
          }
        } else {
          rep.stages.forensics = {
            ...rep.stages.forensics,
            status: 'skipped',
            detail: 'Skipped: CORS-restricted remote URL',
          };
        }
        setReports([...workingReports]);
      }

      if (signal.aborted) return;
      setCompletedStages(3);
      setStageStatuses((prev) => ({ ...prev, forensics: 'done', reverse: 'running' }));
      pushStreamLog(
        'Stage 3',
        'Pixel forensics & enhancement acuity probes finished.',
        'done',
      );
      pushStreamLog(
        'Stages 4–5',
        'Compiling 16-engine reverse search matrix, OSINT queries & solar shadow geometry...',
        'active',
      );

      // --- STAGE 4 & STAGE 5: Reverse Image Search Matrix + Queries, Maps & Solar Shadow ---
      for (let idx = 0; idx < updatedItems.length; idx++) {
        const item = updatedItems[idx];
        const rep = workingReports[idx];
        const engines = buildReverseSearchMatrix(
          item.remoteUrl,
          item.hashes.sha256,
          reverseOptions,
        );
        const win = exifDateToWindow(
          item.metadata.dateTimeOriginal,
          7,
          item.metadata.offsetTimeOriginal,
        );
        const placeFromMeta = [item.metadata.city, item.metadata.country]
          .filter(Boolean)
          .join(', ');
        const params = buildDefaultQueryParams({
          keywords:
            item.ocr?.suggestedKeywords ||
            item.metadata.keywords.slice(0, 4).join(' ') ||
            item.metadata.headline ||
            '',
          exactPhrase: item.ocr?.suggestedExactPhrases[0] || item.metadata.headline || '',
          fileName: item.name,
          cameraOrSoftware: [item.metadata.cameraMake, item.metadata.cameraModel]
            .filter(Boolean)
            .join(' '),
          authorOrCredit: item.metadata.artist || item.metadata.copyright || '',
          dateAfter: win.after,
          dateBefore: win.before,
          placeName: item.ocr?.suggestedPlace || placeFromMeta,
          latitude: item.metadata.gps ? item.metadata.gps.latitude.toFixed(5) : '',
          longitude: item.metadata.gps ? item.metadata.gps.longitude.toFixed(5) : '',
          remoteImageUrl: item.remoteUrl,
          sha256: item.hashes.sha256,
          md5: item.hashes.md5,
        });
        const generated = generateAllPivotQueries(params);

        let solarNote: string | undefined;
        if (item.metadata.gps && item.metadata.dateTimeOriginal) {
          const m = item.metadata.dateTimeOriginal.match(
            /^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/,
          );
          if (m) {
            const dt = new Date(
              Date.UTC(
                Number(m[1]),
                Number(m[2]) - 1,
                Number(m[3]),
                Number(m[4]),
                Number(m[5]),
                Number(m[6]),
              ),
            );
            const solar = calculateSolarPosition(
              item.metadata.gps.latitude,
              item.metadata.gps.longitude,
              dt,
            );
            solarNote = `Sun ${solar.elevationDeg}° elev / ${solar.azimuthDeg}° (${solar.compassLabel}) · Shadow → ${solar.shadowCompassLabel}`;
          }
        }

        rep.pivotSummary = {
          reverseEngineCount: engines.length,
          directReverseCount: engines.filter((e) => Boolean(e.directUrl)).length,
          queryCount: generated.length,
          solarNote,
          topQueries: generated.slice(0, 6),
        };
        rep.stages.pivots = {
          ...rep.stages.pivots,
          status: 'done',
          detail: `${engines.length} reverse engines · ${generated.length} OSINT queries${
            solarNote ? ` · ${solarNote}` : ''
          }`,
        };
      }
      setReports([...workingReports]);
      setCompletedStages(5);
      setStageStatuses((prev) => ({
        ...prev,
        reverse: 'done',
        queries: 'done',
        ai_handoff: 'running',
      }));
      pushStreamLog(
        'Stages 4–5',
        `Prepared ${reverseMatrix.length} reverse engines & ${allPivots.length} OSINT pivots. Transitioning to Stage 6 AI Handoff...`,
        'done',
      );

      // --- STAGE 6: GRAND FINALE — Hand Over ALL Outputs from Stages 1–5 to Gemini AI ---
      onSelectStage('ai_handoff');
      const compiledPayload = buildCompletePipelineHandoffPayload({
        targetItems: updatedItems,
        reports: workingReports,
        correlation: freshCorrelation,
        duplicates: freshDuplicates,
        timeline: freshTimeline,
        reverseMatrixForActive: reverseMatrix,
        pivotQueriesForActive: allPivots,
        analystNotes: notes,
      });

      await executeFinalAiHandoff(compiledPayload, updatedItems, signal);
      setCompletedStages(6);
    } catch (err) {
      if (!signal.aborted) {
        setRunError(err instanceof Error ? err.message : 'AutoPilot execution error.');
      }
    } finally {
      setIsRunning(false);
      abortRef.current = null;
      diagnostics.emitPipelineTelemetry({
        stage: 'AutoPilot',
        action: 'done',
        message: 'AutoPilot Reverse Image worker thread released.',
        activeClientThreads: 0,
      });
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleExportPipelineJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      pipeline: 'AutoPilot Reverse Image',
      handoffPayload: liveHandoffPayload,
      finalAiVerdict: handoffResult,
    };
    triggerFileDownload(
      JSON.stringify(payload, null, 2),
      `lenstrace_autopilot_reverse_image_${new Date().toISOString().slice(0, 10)}.json`,
      'application/json;charset=utf-8',
    );
  };

  const handleExportRawExifCsv = () => {
    const items = targetItems.length > 0 ? targetItems : activeEvidence ? [activeEvidence] : [];
    if (items.length === 0) return;
    const { csv, fileName } = buildBatchRawExifMetadataCsv(items);
    triggerFileDownload(csv, fileName, 'text/csv;charset=utf-8');
  };

  const currentStageIndex = PIPELINE_STAGES.findIndex((s) => s.key === activeStage);
  const currentStageMeta = PIPELINE_STAGES[currentStageIndex] ?? PIPELINE_STAGES[0];
  const prevStage = currentStageIndex > 0 ? PIPELINE_STAGES[currentStageIndex - 1] : null;
  const nextStage =
    currentStageIndex < PIPELINE_STAGES.length - 1
      ? PIPELINE_STAGES[currentStageIndex + 1]
      : null;

  const progressPct = Math.round((completedStages / 6) * 100);

  return (
    <div className="space-y-5" data-testid="autopilot-workspace">
      {/* 1. Unified AutoPilot Reverse Image Command Center & 6-Stage Pipeline Stepper */}
      <section className="relative surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <WorkspaceHeaderRadarBar active={isRunning || isHandingOffAi} />
        <div className="space-y-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5">
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2.5 whitespace-nowrap">
              <RadarSweepBadge
                active={isRunning || isHandingOffAi}
                label={
                  isRunning || isHandingOffAi
                    ? 'Active forensic radar sweep scanning evidence'
                    : 'Forensic radar sweep standing by'
                }
              />
              AutoPilot Reverse Image
            </h1>
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handleFilePick}
                aria-label="Upload single or batch photos for AutoPilot Reverse Image"
                className="sr-only"
              />
              <button
                type="button"
                disabled={isRunning || isLoadingQueue}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Add Photo(s)
              </button>
              {queue.length < 3 && (
                <button
                  type="button"
                  disabled={isRunning || isLoadingQueue}
                  onClick={onLoadAllSamples}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  Load All 3 Samples
                </button>
              )}
              <button
                type="button"
                data-testid="autopilot-export-exif-csv-btn"
                disabled={targetItems.length === 0 && !activeEvidence}
                onClick={handleExportRawExifCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-45 rounded-md whitespace-nowrap cursor-pointer"
                title="Export raw EXIF/XMP/IPTC metadata dictionary as a downloadable CSV file"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                EXIF CSV
              </button>
              <button
                type="button"
                onClick={handleExportPipelineJson}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                JSON
              </button>
              {isRunning ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <SquareStop className="w-3.5 h-3.5" aria-hidden="true" />
                  Stop AutoPilot
                </button>
              ) : (
                <button
                  type="button"
                  disabled={targetItems.length === 0 || isLoadingQueue}
                  onClick={() => void handleRunAutoPilot()}
                  className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  Run AutoPilot Reverse Image ({targetItems.length}{' '}
                  {targetItems.length === 1 ? 'Photo' : 'Photos'})
                </button>
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Unified 6-stage OSINT investigation pipeline combining Inspect &amp; Plate/Sign OCR, Batch Timeline &amp; GPS Heatmap, Pixel Forensics &amp; Enhancement, Reverse Image Search, and Queries &amp; Solar Geometry — handing all stage outputs directly into the Final AI Stage.
          </p>
        </div>

        {/* Scope Toggle: Single Photo vs Batch Queue */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg max-w-full">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => setScope('single')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer max-w-[260px] truncate ${
                scope === 'single'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
              title={activeEvidence?.name ?? 'Single Active Photo'}
            >
              Single Photo ({activeEvidence?.name ?? 'None'})
            </button>
            <button
              type="button"
              disabled={isRunning}
              onClick={() => setScope('batch')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                scope === 'batch'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Batch Queue ({selectedBatchIds.length}/{queue.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              role="tab"
              aria-selected={showDiagnosticsTab}
              data-testid="autopilot-tab-diagnostics"
              onClick={() => onToggleDiagnosticsTab(!showDiagnosticsTab)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                showDiagnosticsTab
                  ? 'bg-sky-700 border-sky-700 text-white shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-500 dark:hover:border-sky-500'
              }`}
              title="Open real-time WebSocket Diagnostics Monitor (pipeline telemetry, raw socket heartbeats, and live server logs)"
            >
              <Terminal className="w-3 h-3" aria-hidden="true" />
              WS Diagnostics
              <span
                className={`tabular-nums ${
                  showDiagnosticsTab ? 'text-sky-100' : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {diagnostics.latencyMs !== null ? `· ${diagnostics.latencyMs}ms` : ''}
              </span>
            </button>

            <button
              type="button"
              data-testid="toggle-live-stream"
              aria-pressed={liveStreamEnabled}
              onClick={() => setLiveStreamEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                liveStreamEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                  : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              }`}
              title="Toggle real-time Server-Sent Events (SSE) progress and AI token streaming"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  liveStreamEnabled
                    ? isRunning || isHandingOffAi
                      ? 'bg-emerald-500 animate-ping'
                      : 'bg-emerald-500'
                    : 'bg-slate-400'
                }`}
                aria-hidden="true"
              />
              <Radio className="w-3 h-3" aria-hidden="true" />
              Live Stream: {liveStreamEnabled ? 'ON' : 'OFF'}
            </button>

            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {isHandingOffAi && !isRunning
                ? `Live · Stage 6/6 AI Handoff (${(streamElapsedMs / 1000).toFixed(1)}s)`
                : isRunning
                  ? `Live · Stage ${Math.min(6, completedStages + 1)}/6 (${(
                      streamElapsedMs / 1000
                    ).toFixed(1)}s)`
                  : completedStages > 0
                    ? `Last AutoPilot run: ${completedStages}/6 stages completed`
                    : 'Select any stage to inspect manually, or Run AutoPilot to hand all 5 stages → AI'}
            </div>
          </div>
        </div>

        {scope === 'batch' && queue.length > 0 && (
          <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mr-1">
              Batch targets:
            </span>
            {queue.map((ev) => {
              const checked = selectedBatchIds.includes(ev.id);
              return (
                <button
                  key={ev.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => toggleBatchItem(ev.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                    checked
                      ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700 text-sky-900 dark:text-sky-200 font-medium'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {checked ? (
                    <CheckSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  ) : (
                    <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span className="max-w-[160px] truncate">{ev.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* 6-Stage Interactive Pipeline Stepper Rail (All Former Tabs Integrated Into One Linear Pipeline) */}
        <div
          role="tablist"
          aria-label="AutoPilot Reverse Image Pipeline Stages"
          className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 pt-1"
        >
          {PIPELINE_STAGES.map((st) => {
            const isSelected = !showDiagnosticsTab && activeStage === st.key;
            const status = stageStatuses[st.key];
            const isFinal = st.key === 'ai_handoff';
            return (
              <motion.button
                key={st.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`pipeline-stage-${st.key}`}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.985 }}
                transition={{ duration: 0.14 }}
                onClick={() => {
                  onToggleDiagnosticsTab(false);
                  onSelectStage(st.key);
                }}
                className={`relative overflow-hidden text-left p-2.5 rounded-md border transition-colors cursor-pointer flex flex-col justify-between gap-1 ${
                  isSelected
                    ? 'bg-sky-50/90 dark:bg-sky-950/60 border-sky-500 dark:border-sky-500 shadow-xs'
                    : status === 'running'
                      ? 'bg-sky-50/40 dark:bg-sky-950/30 border-sky-400/80 dark:border-sky-700'
                      : status === 'done'
                        ? 'bg-emerald-50/30 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/70 hover:border-emerald-400'
                        : isFinal
                          ? 'bg-slate-50/90 dark:bg-slate-950 border-sky-200 dark:border-sky-900 hover:border-sky-400'
                          : 'bg-slate-50/60 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {isSelected && (
                  <motion.span
                    layoutId="autopilot-active-stage-bar"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-x-0 top-0 h-0.5 bg-sky-600 dark:bg-sky-400"
                    aria-hidden="true"
                  />
                )}
                {status === 'running' && (
                  <motion.span
                    initial={{ x: '-100%' }}
                    animate={{ x: '200%' }}
                    transition={{ repeat: Infinity, duration: 1.4, ease: 'linear' }}
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-sky-400/15 to-transparent"
                    aria-hidden="true"
                  />
                )}
                <div className="relative flex items-center justify-between gap-1.5">
                  <span
                    className={`text-xs font-semibold truncate ${
                      isSelected
                        ? 'text-sky-900 dark:text-sky-200'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {st.shortTitle}
                  </span>
                  <StageBadgeIcon status={status} />
                </div>
                <span className="relative text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                  {stageSummaryBadges[st.key]}
                </span>
              </motion.button>
            );
          })}
        </div>

        {/* Connected Step-by-Step Animated Pipeline Progress Track */}
        <div
          className="pt-1 space-y-1.5"
          aria-label="Step-by-step pipeline progression"
          data-testid="autopilot-progress-rail"
        >
          <div className="relative h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-sky-600 via-sky-500 to-emerald-500 dark:from-sky-500 dark:via-sky-400 dark:to-emerald-400"
              initial={false}
              animate={{
                width: `${
                  isRunning || completedStages > 0
                    ? Math.max(8, progressPct)
                    : Math.round(((currentStageIndex + 1) / PIPELINE_STAGES.length) * 100)
                }%`,
              }}
              transition={{ type: 'spring', stiffness: 180, damping: 24 }}
            />
            {isRunning && (
              <motion.div
                className="pointer-events-none absolute inset-y-0 w-24 bg-gradient-to-r from-transparent via-white/50 to-transparent"
                initial={{ x: '-100%' }}
                animate={{ x: '600%' }}
                transition={{ repeat: Infinity, duration: 1.5, ease: 'easeInOut' }}
              />
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
            <span>
              {isHandingOffAi && !isRunning
                ? 'Executing Stage 6 of 6 · Final AI Handoff'
                : isRunning
                  ? `Executing Stage ${Math.min(6, completedStages + 1)} of 6`
                  : completedStages === 6
                    ? 'All 6 stages completed & handed off to AI'
                    : `Viewing Stage ${currentStageMeta.stepNum} of 6 · ${currentStageMeta.title}`}
            </span>
            <span>
              {isRunning || completedStages > 0
                ? `${progressPct}% pipeline complete`
                : `Step ${currentStageMeta.stepNum}/6`}
            </span>
          </div>
        </div>

        {/* Compact Live Stream Ticker while viewing Stages 1-5 during active execution */}
        {liveStreamEnabled && (isRunning || isHandingOffAi) && activeStage !== 'ai_handoff' && liveStreamLogs.length > 0 && (
          <div
            data-testid="autopilot-live-ticker"
            className="px-3 py-2 bg-slate-950 border border-slate-800 rounded-md flex items-center justify-between gap-3 text-[11px] font-mono text-slate-200"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-emerald-400 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                LIVE
              </span>
              <span className="text-sky-400 shrink-0">
                [{liveStreamLogs[liveStreamLogs.length - 1].stage}]
              </span>
              <span className="truncate text-slate-300">
                {liveStreamLogs[liveStreamLogs.length - 1].message}
              </span>
            </div>
            <span className="text-slate-400 shrink-0 tabular-nums">
              {(streamElapsedMs / 1000).toFixed(1)}s
            </span>
          </div>
        )}

        {runError && (
          <div
            role="alert"
            className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-md text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{runError}</span>
          </div>
        )}
      </section>

      {/* Active Stage Context Bar */}
      {!showDiagnosticsTab ? (
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="text-xs text-slate-600 dark:text-slate-400">
          <span className="font-mono font-semibold text-sky-800 dark:text-sky-400">
            Stage {currentStageMeta.stepNum} of 6
          </span>
          <span aria-hidden="true" className="mx-2 text-slate-300 dark:text-slate-700">
            ·
          </span>
          <strong className="text-slate-900 dark:text-slate-100">{currentStageMeta.title}</strong>
          <span aria-hidden="true" className="mx-2 text-slate-300 dark:text-slate-700 hidden md:inline">
            ·
          </span>
          <span className="hidden md:inline">{currentStageMeta.subtitle}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {prevStage && (
            <button
              type="button"
              onClick={() => onSelectStage(prevStage.key)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3 h-3" aria-hidden="true" />
              Stage {prevStage.stepNum}
            </button>
          )}
          {nextStage && (
            <button
              type="button"
              onClick={() => onSelectStage(nextStage.key)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 dark:hover:bg-sky-900/60 rounded-md cursor-pointer whitespace-nowrap"
            >
              Stage {nextStage.stepNum}: {nextStage.shortTitle.replace(/^\d+\.\s*/, '')}
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      ) : (
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="text-xs text-slate-600 dark:text-slate-400">
          <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
            Live Telemetry
          </span>
          <span aria-hidden="true" className="mx-2 text-slate-300 dark:text-slate-700">
            ·
          </span>
          <strong className="text-slate-900 dark:text-slate-100">
            WebSocket Diagnostics Monitor
          </strong>
          <span aria-hidden="true" className="mx-2 text-slate-300 dark:text-slate-700 hidden md:inline">
            ·
          </span>
          <span className="hidden md:inline">
            Incoming forensic pipeline telemetry, raw socket heartbeats &amp; live server log streams
          </span>
        </div>
        <button
          type="button"
          onClick={() => onToggleDiagnosticsTab(false)}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-3 h-3" aria-hidden="true" />
          Back to Stage {currentStageMeta.stepNum}
        </button>
      </div>
      )}

      {/* 2. Embedded Stage Workspace Body with Smooth Directional Transitions */}
      <AnimatePresence mode="wait" custom={stageDirection} initial={false}>
        <motion.div
          key={showDiagnosticsTab ? 'ws-diagnostics' : activeStage}
          custom={stageDirection}
          variants={STAGE_TRANSITION_VARIANTS}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
      {showDiagnosticsTab ? (
        <WsDiagnosticsMonitor diagnostics={diagnostics} />
      ) : activeStage === 'batch' ? (
        <BatchTimelinePanel
          queue={queue}
          activeEvidenceId={activeEvidence?.id ?? null}
          onSelectEvidence={onSelectEvidence}
          onRemoveEvidence={onRemoveEvidence}
          onUploadFiles={onUploadFiles}
          onLoadAllSamples={onLoadAllSamples}
          onSynthesizeDuplicateAndCrop={onSynthesizeDuplicateAndCrop}
          onAddGeotaggedDemoCluster={onAddGeotaggedDemoCluster}
          isLoading={isLoadingQueue}
          targetOffsetMinutes={targetOffsetMinutes}
          onChangeTargetOffset={onChangeTargetOffset}
          overrides={timelineOverrides}
          onUpdateOverride={onUpdateTimelineOverride}
          requestedSubTab={requestedBatchSubTab}
          onConsumeRequestedSubTab={onConsumeRequestedBatchSubTab}
        />
      ) : !activeEvidence ? (
        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-10 text-center space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {isLoadingQueue ? 'Loading forensic sample...' : 'Ready for Image Intake'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Upload local photographs, paste an image URL, or select a sample case from the evidence rail.
          </p>
        </div>
      ) : activeStage === 'inspect' ? (
        <MetadataPanel
          evidence={activeEvidence}
          isExtractingOcr={isExtractingOcr}
          ocrError={ocrError}
          onRunVisionOcr={onRunVisionOcr}
          onUpdateOcr={onUpdateOcrForActive}
          onUpdateSpecializedOcr={onUpdateSpecializedOcrForActive}
          onUpdateCodeScan={onUpdateCodeScanForActive}
          onCodeScanningChange={onCodeScanningChange}
          onApplyCodeToQuery={onSendCodeToDorkHub}
          onApplyAllOcrToQueries={onApplyAllOcrToQueries}
          onApplyEntityToQueries={onApplyEntityToQueries}
          onApplySpecializedLeadToQueries={onApplyPivotQuery}
          onJumpToMaps={() => {
            onSelectStage('queries');
            onSelectQueriesSubTab('maps');
          }}
          onJumpToForensics={() => onSelectStage('forensics')}
        />
      ) : activeStage === 'forensics' ? (
        <ForensicsPanel evidence={activeEvidence} />
      ) : activeStage === 'reverse' ? (
        <ReverseSearchPanel
          evidence={activeEvidence}
          roi={roi}
          remoteUrl={activeEvidence.remoteUrl}
          onApplyRemoteUrl={onApplyRemoteUrlToCurrent}
          options={reverseOptions}
          onChangeOptions={onChangeReverseOptions}
          pivotStatuses={pivotStatuses}
          onCycleStatus={onCyclePivotStatus}
          onDownloadCropOrImage={onDownloadCropOrImage}
          onCopyImageToClipboard={onCopyCropToClipboard}
          onDownloadHtmlLaunchpad={onDownloadHtmlLaunchpad}
        />
      ) : activeStage === 'queries' ? (
        <div className="space-y-4">
          <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
              <button
                type="button"
                onClick={() => onSelectQueriesSubTab('queries')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  queriesSubTab === 'queries'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                Search &amp; Social Queries
              </button>
              <button
                type="button"
                onClick={() => onSelectQueriesSubTab('maps')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  queriesSubTab === 'maps'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                Maps, Overpass &amp; Solar Geo
              </button>
            </div>
            <span className="hidden sm:inline text-xs font-mono text-slate-500 dark:text-slate-400 pr-2">
              Outputs feed directly into Stage 6 AI Handoff
            </span>
          </div>

          {queriesSubTab === 'queries' ? (
            <QueriesPanel
              params={queryParams}
              onChangeParams={onChangeQueryParams}
              onResetParamsFromMetadata={onResetQueryParamsFromMetadata}
              pivotStatuses={pivotStatuses}
              onCycleStatus={onCyclePivotStatus}
            />
          ) : (
            <MapsGeoPanel
              evidence={activeEvidence}
              params={queryParams}
              onChangeParams={onChangeQueryParams}
              pivotStatuses={pivotStatuses}
              onCycleStatus={onCyclePivotStatus}
            />
          )}
        </div>
      ) : (
        /* STAGE 6: FINAL AI INTELLIGENCE HANDOFF + INTERACTIVE AI LAB */
        <div className="space-y-6" data-testid="autopilot-final-ai-stage">
          {/* 6a. Complete Stage 1-5 Output Handoff Console & Unified AI Verdict */}
          <section className="surface-card bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-900 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                  Final Step: All-Stages Output Handoff to AI
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Packages every output from Stages 1–5 (EXIF/Hex/Thumbnail, License Plate/Sign/Billboard/Logo OCR, Batch Timeline &amp; Duplicates, ELA/Noise/Clarity, Reverse Search, and Queries/Solar Geometry) together with the evidence image(s) for unified AI synthesis (with automatic server-side Groq fallback if Gemini hits quota).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowRawPayload((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
                  {showRawPayload ? 'Hide Handoff JSON' : 'Inspect Handoff JSON'}
                </button>
                <button
                  type="button"
                  disabled={isHandingOffAi || isRunning || targetItems.length === 0}
                  onClick={() => void executeFinalAiHandoff(liveHandoffPayload, targetItems)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  {isHandingOffAi ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Synthesizing All 5 Stages...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      Hand Over All Outputs to AI
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* 5-Stage Telemetry Handoff Manifest Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5 text-xs">
              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Stage 1 · Inspect &amp; OCR
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {activeEvidence.metadata.entries.length} EXIF ·{' '}
                  {activeEvidence.specializedOcr?.items.length ?? 0} Plates/Signs
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Stage 2 · Batch &amp; Timeline
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {queue.length} photos · {batchDuplicates.pairs.length} duplicates
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Stage 3 · Forensics &amp; Clarity
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {reports.find((r) => r.evidenceId === activeEvidence.id)?.forensicSnapshot
                    ? `ELA ${
                        reports.find((r) => r.evidenceId === activeEvidence.id)?.forensicSnapshot
                          ?.elaMeanDiff
                      } / Noise ${
                        reports.find((r) => r.evidenceId === activeEvidence.id)?.forensicSnapshot
                          ?.noiseLevel
                      }`
                    : 'Run AutoPilot for ELA metrics'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Stage 4 · Reverse Search
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {reverseMatrix.length} engines · SHA-256 synced
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Stage 5 · Queries &amp; Solar
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {allPivots.length} queries ·{' '}
                  {activeEvidence.metadata.gps ? 'GPS + Solar ready' : 'Dorks ready'}
                </div>
              </div>
            </div>

            {showRawPayload && (
              <pre className="p-3.5 bg-slate-950 text-slate-100 text-[11px] font-mono rounded-md overflow-x-auto max-h-72 leading-relaxed">
                {JSON.stringify(liveHandoffPayload, null, 2)}
              </pre>
            )}

            {handoffError && (
              <div
                role="alert"
                className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-md text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{handoffError}</span>
              </div>
            )}

            {/* Real-Time Live Progress & SSE AI Token Stream Console */}
            {(isHandingOffAi ||
              (liveStreamEnabled &&
                (liveStreamLogs.length > 0 || aiStreamBuffer.length > 0))) && (
              <div
                data-testid="autopilot-live-stream-panel"
                className="rounded-lg bg-slate-950 border border-slate-800 overflow-hidden text-slate-100"
              >
                <div className="px-3.5 py-2 border-b border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold ${
                        isHandingOffAi || isRunning
                          ? 'text-emerald-400'
                          : 'text-slate-400'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isHandingOffAi || isRunning
                            ? 'bg-emerald-400 animate-pulse'
                            : 'bg-emerald-600'
                        }`}
                      />
                      {isHandingOffAi || isRunning ? 'LIVE STREAM' : 'STREAM LOG'}
                    </span>
                    <span className="text-slate-600">·</span>
                    <Terminal className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                    <span className="text-slate-300 truncate">
                      {aiStreamPhase || 'Pipeline telemetry ready'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 tabular-nums">
                    {aiStreamProvider && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] border ${
                          aiStreamProvider === 'groq-fallback'
                            ? 'bg-amber-950/70 text-amber-300 border-amber-800'
                            : 'bg-sky-950/70 text-sky-300 border-sky-800'
                        }`}
                      >
                        {aiStreamProvider === 'groq-fallback'
                          ? 'GROQ SSE STREAM'
                          : 'GEMINI SSE STREAM'}
                      </span>
                    )}
                    {aiStreamChars > 0 && (
                      <span className="text-slate-400">
                        {aiStreamChars.toLocaleString()} chars
                      </span>
                    )}
                    <span className="text-sky-400">
                      {(streamElapsedMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                </div>

                <div
                  className={`grid grid-cols-1 ${
                    isHandingOffAi || aiStreamBuffer ? 'lg:grid-cols-2' : ''
                  } divide-y lg:divide-y-0 lg:divide-x divide-slate-800`}
                >
                  {/* Timestamped Stage Progress Feed */}
                  <div
                    ref={streamScrollRef}
                    className="p-3 max-h-48 overflow-y-auto space-y-1 font-mono text-[11px]"
                  >
                    {liveStreamLogs.length === 0 ? (
                      <div className="text-slate-500">
                        Waiting for live pipeline telemetry events...
                      </div>
                    ) : (
                      liveStreamLogs.map((entry) => (
                        <div key={entry.id} className="flex items-start gap-2 leading-relaxed">
                          <span className="text-slate-500 shrink-0 tabular-nums">
                            {entry.time}
                          </span>
                          <span
                            className={`shrink-0 font-semibold ${
                              entry.level === 'done'
                                ? 'text-emerald-400'
                                : entry.level === 'warn'
                                  ? 'text-amber-400'
                                  : entry.level === 'active'
                                    ? 'text-sky-400'
                                    : 'text-slate-400'
                            }`}
                          >
                            [{entry.stage}]
                          </span>
                          <span className="text-slate-200 break-words">{entry.message}</span>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Live Incoming AI Response Token Stream */}
                  {(isHandingOffAi || aiStreamBuffer) && (
                    <div className="p-3 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 uppercase tracking-wider">
                        <span>Live AI Synthesis Output Stream</span>
                        {isHandingOffAi && (
                          <span className="text-sky-400 inline-flex items-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                            Streaming tokens...
                          </span>
                        )}
                      </div>
                      <pre
                        ref={tokenScrollRef}
                        className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-emerald-200/90"
                      >
                        {aiStreamBuffer ||
                          'Connecting to multimodal synthesis model and awaiting first token...'}
                        {isHandingOffAi && (
                          <span className="inline-block w-1.5 h-3.5 ml-0.5 align-middle bg-sky-400 animate-pulse" />
                        )}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            )}

            {handoffResult ? (
              <div className="space-y-4 pt-2" data-testid="autopilot-ai-verdict">
                <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-sky-800 dark:text-sky-400">
                    <span className="flex flex-wrap items-center gap-2">
                      <span>
                        FINAL AI EXECUTIVE VERDICT ({handoffResult.stageCountFed} STAGES ·{' '}
                        {handoffResult.imageCount} PHOTO
                        {handoffResult.imageCount === 1 ? '' : 'S'})
                      </span>
                      {handoffResult.providerUsed === 'groq-fallback' && (
                        <span
                          data-testid="autopilot-groq-provider-tag"
                          className="px-1.5 py-0.5 text-[10px] rounded bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800"
                        >
                          GROQ FALLBACK ({handoffResult.fallbackModel ?? 'llama-4-scout'})
                        </span>
                      )}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {new Date(handoffResult.synthesizedAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                    {handoffResult.executiveVerdict}
                  </p>
                </div>

                {/* Ranked Geolocation Hypotheses */}
                {handoffResult.geolocationHypotheses.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Consolidated Geolocation Hypotheses
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {handoffResult.geolocationHypotheses.map((hyp) => (
                        <div
                          key={`${hyp.rank}-${hyp.placeName}`}
                          className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              #{hyp.rank} {hyp.placeName}, {hyp.country}
                            </div>
                            <span className="text-[11px] font-mono text-sky-700 dark:text-sky-400 shrink-0">
                              {hyp.confidence}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                            {hyp.evidence}
                          </p>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                              {typeof hyp.latitude === 'number' && typeof hyp.longitude === 'number'
                                ? `${hyp.latitude.toFixed(5)}, ${hyp.longitude.toFixed(5)}`
                                : hyp.regionOrCity || 'Coordinates unverified'}
                            </span>
                            <button
                              type="button"
                              onClick={() => onApplyHypothesisToMaps(hyp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded cursor-pointer"
                            >
                              <MapPin className="w-3 h-3" aria-hidden="true" />
                              Apply to Stage 5 Maps
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Authenticity + Chronolocation + Plate/Sign Leads */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      {handoffResult.authenticityRisk === 'Low' ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                      )}
                      Authenticity Risk: {handoffResult.authenticityRisk}
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {handoffResult.forensicAndAuthenticityVerdict}
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Chronolocation &amp; Batch Timeline
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {handoffResult.chronolocationAndBatchVerdict}
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Plate, Sign, Billboard &amp; Logo Leads
                    </div>
                    {handoffResult.plateSignLogoLeads.length > 0 ? (
                      <ul className="list-disc pl-4 space-y-0.5 text-xs text-slate-700 dark:text-slate-300">
                        {handoffResult.plateSignLogoLeads.map((lead, idx) => (
                          <li key={idx}>{lead}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No high-confidence plate or logo strings extracted.
                      </p>
                    )}
                  </div>
                </div>

                {/* Stage-by-Stage Cross-Verification Matrix */}
                {handoffResult.stageCrossVerification.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Cross-Stage Verification Matrix
                    </h3>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                      {handoffResult.stageCrossVerification.map((row, i) => (
                        <div
                          key={`${row.stageName}-${i}`}
                          className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="font-medium text-slate-900 dark:text-slate-100 sm:w-52 shrink-0">
                            {row.stageName}
                          </div>
                          <div className="flex-1 text-slate-600 dark:text-slate-300">
                            {row.takeaway}
                          </div>
                          <span
                            className={`font-mono text-[11px] font-semibold uppercase shrink-0 ${
                              row.alignment === 'corroborated'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : row.alignment === 'contradiction'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {row.alignment}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Next Action Pivots */}
                {handoffResult.nextActionPivots.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Recommended Next Pivots:
                    </span>
                    {handoffResult.nextActionPivots.map((piv, idx) => (
                      <button
                        key={`${piv.label}-${idx}`}
                        type="button"
                        onClick={() => onApplyPivotQuery(piv.query, piv.target)}
                        className="px-2.5 py-1 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md cursor-pointer"
                      >
                        {piv.label} →
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : !isHandingOffAi ? (
              <div className="p-6 text-center bg-slate-50 dark:bg-slate-950 border border-dashed border-slate-200 dark:border-slate-800 rounded-md space-y-1.5">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Ready to hand over all 5 upstream stages to Gemini AI
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
                  Click &ldquo;Run AutoPilot Reverse Image&rdquo; above to automatically execute Stages 1–5 and stream the final AI intelligence verdict live, or click &ldquo;Hand Over All Outputs to AI&rdquo; to synthesize your current workspace state right now.
                </p>
              </div>
            ) : null}
          </section>

          {/* 6b. Interactive AI Visual OSINT Lab (Deep Analysis, Ultra-Deep Micro-Clues, Deblur Lab, Grounding & Chat) */}
          <AiOsintPanel
            evidence={activeEvidence}
            roi={roi}
            onSaveAnalysis={(analysis) => onSaveAiForEvidence(activeEvidence.id, analysis)}
            onSaveDeepOsint={onSaveDeepOsintForActive}
            onEncodeActiveImage={onEncodeActiveImageForAi}
            evidenceSummary={buildAiEvidenceSummary(activeEvidence)}
            onApplyHypothesisToMaps={onApplyHypothesisToMaps}
            onApplyPivotQuery={onApplyPivotQuery}
          />
        </div>
      )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
