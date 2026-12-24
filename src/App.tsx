import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Layers, MapPin, Moon, Sun } from 'lucide-react';
import type {
  AiGeolocationHypothesis,
  AiOsintAnalysisResult,
  AutopilotHandoffResult,
  AutopilotStageKey,
  CodeScanResult,
  DeepOsintResult,
  EvidenceItem,
  ExtractedOsintEntity,
  OcrExtractionResult,
  PivotStatus,
  QueryBuilderParams,
  ReverseSearchOptions,
  RoiRect,
  SampleCaseDefinition,
  SavedCaseRecord,
  SpecializedOcrResult,
  ThemeId,
  TimelineOverride,
} from './types/osint';
import {
  injectSampleMetadataIntoJpeg,
  parseImageMetadata,
} from './utils/metadataParser';
import {
  computeCryptoHashes,
  computePerceptualHashesFromImage,
} from './utils/hashing';
import {
  analyzeFilenameOrigin,
  buildForensicFindings,
} from './utils/forensics';
import {
  buildDefaultQueryParams,
  exifDateToWindow,
  generateAllPivotQueries,
} from './utils/queryBuilder';
import {
  buildReverseSearchMatrix,
  DEFAULT_REVERSE_OPTIONS,
} from './utils/reverseSearch';
import { SAMPLE_CASES } from './utils/sampleCases';
import {
  buildHtmlLaunchpad,
  buildMarkdownReport,
  triggerFileDownload,
} from './utils/reportExporter';
import { prepareEvidencePreviews } from './utils/archiveExporter';
import { mergeOcrWithDeterministic } from './utils/textOsint';
import { GEOTAGGED_DEMO_WAYPOINTS } from './utils/batchGeoMap';
import { useDiagnosticsSocket } from './hooks/useDiagnosticsSocket';
import { TopBar, type TopWorkspaceTab } from './components/TopBar';
import { EvidenceSidebar } from './components/EvidenceSidebar';
import type { BatchSubTab } from './components/BatchTimelinePanel';
import { AutoPilotWorkspace } from './components/AutoPilotWorkspace';
import { AiImageDetectorPanel } from './components/AiImageDetectorPanel';
import { GeoSolarLabPanel } from './components/GeoSolarLabPanel';
import { PivotGraphPanel } from './components/PivotGraphPanel';
import { DorkArchiveHubPanel } from './components/DorkArchiveHubPanel';
import { FaceObjectIntelPanel } from './components/FaceObjectIntelPanel';
import { ClusterMapModal } from './components/ClusterMapModal';
import { ExportDossierModal } from './components/ExportDossierModal';
import { ExportToast, type ExportToastState } from './components/ExportToast';
import type { FaceObjectIntelResult } from './utils/plateAndIntel';

const STORAGE_CASES_KEY = 'lenstrace_saved_cases_v1';
const STORAGE_STATE_KEY = 'lenstrace_active_state_v1';
const STORAGE_THEME_KEY = 'lenstrace_theme_v1';

interface PersistedWorkspaceState {
  notes: string;
  pivotStatuses: Record<string, PivotStatus>;
}

function readImageDimensions(objectUrl: string): Promise<{
  img: HTMLImageElement;
  width: number;
  height: number;
}> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () =>
      resolve({
        img,
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
    img.onerror = () => reject(new Error('Image failed to decode'));
    img.src = objectUrl;
  });
}

async function encodeImageForOcr(
  objectUrl: string,
  roiRect?: RoiRect | null,
): Promise<{
  base64: string;
  mimeType: string;
}> {
  const { img, width, height } = await readImageDimensions(objectUrl);
  const sx = roiRect ? Math.round(roiRect.x * width) : 0;
  const sy = roiRect ? Math.round(roiRect.y * height) : 0;
  const sw = roiRect ? Math.max(16, Math.round(roiRect.width * width)) : width;
  const sh = roiRect ? Math.max(16, Math.round(roiRect.height * height)) : height;

  const maxDim = 1600;
  const scale = Math.min(1, maxDim / Math.max(sw, sh, 1));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const base64 = dataUrl.split(',')[1] ?? '';
  if (!base64) throw new Error('Failed to encode image for AI visual analysis.');
  return { base64, mimeType: 'image/jpeg' };
}

/**
 * Generates an authentic low-resolution camera preview JPEG (160x120) from raw image bytes
 * to embed inside EXIF IFD1 for forensic sample cases so binary extraction runs on real bytes.
 */
async function generateSampleExifThumbnailBytes(
  rawBuffer: ArrayBuffer,
): Promise<Uint8Array | undefined> {
  const blobUrl = URL.createObjectURL(new Blob([rawBuffer], { type: 'image/jpeg' }));
  try {
    const { img, width, height } = await readImageDimensions(blobUrl);
    if (width <= 0 || height <= 0) return undefined;
    const thumbW = 160;
    const thumbH = Math.max(90, Math.min(160, Math.round((height / width) * thumbW)));
    const canvas = document.createElement('canvas');
    canvas.width = thumbW;
    canvas.height = thumbH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, thumbW, thumbH);
    const thumbBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84),
    );
    if (!thumbBlob) return undefined;
    const buf = await thumbBlob.arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

function seedParamsFromEvidence(
  ev: EvidenceItem,
  extra?: { seedKeywords?: string; seedPlace?: string },
): QueryBuilderParams {
  const win = exifDateToWindow(
    ev.metadata.dateTimeOriginal,
    7,
    ev.metadata.offsetTimeOriginal,
  );
  const placeFromMeta = [ev.metadata.city, ev.metadata.country]
    .filter(Boolean)
    .join(', ');
  const kwFromMeta = ev.metadata.keywords.slice(0, 4).join(' ');

  return buildDefaultQueryParams({
    keywords:
      extra?.seedKeywords ||
      ev.ocr?.suggestedKeywords ||
      kwFromMeta ||
      ev.metadata.headline ||
      '',
    exactPhrase: ev.ocr?.suggestedExactPhrases[0] || ev.metadata.headline || '',
    fileName: ev.name,
    cameraOrSoftware: [ev.metadata.cameraMake, ev.metadata.cameraModel]
      .filter(Boolean)
      .join(' '),
    authorOrCredit: ev.metadata.artist || ev.metadata.copyright || '',
    dateAfter: win.after,
    dateBefore: win.before,
    placeName: extra?.seedPlace || ev.ocr?.suggestedPlace || placeFromMeta,
    latitude: ev.metadata.gps ? ev.metadata.gps.latitude.toFixed(5) : '',
    longitude: ev.metadata.gps ? ev.metadata.gps.longitude.toFixed(5) : '',
    remoteImageUrl: ev.remoteUrl,
    sha256: ev.hashes.sha256,
    md5: ev.hashes.md5,
  });
}

async function parseBufferToEvidence(
  buffer: ArrayBuffer,
  fileName: string,
  mimeType: string,
  sourceType: EvidenceItem['sourceType'],
  remoteUrl = '',
): Promise<EvidenceItem> {
  const bytes = new Uint8Array(buffer);
  const metadata = parseImageMetadata(buffer, fileName, mimeType);
  const cryptoHashes = await computeCryptoHashes(bytes);
  const blob = new Blob([bytes], { type: mimeType || 'image/jpeg' });
  const objectUrl = URL.createObjectURL(blob);

  let width = metadata.structure.width ?? 0;
  let height = metadata.structure.height ?? 0;
  let perceptual: { aHash?: string; dHash?: string } = {};

  try {
    const decoded = await readImageDimensions(objectUrl);
    width = decoded.width;
    height = decoded.height;
    perceptual = computePerceptualHashesFromImage(decoded.img);
  } catch {
    // Non-decodable raw TIFF or exotic format still preserves binary metadata
  }

  // Compute perceptual dHash of extracted EXIF/XMP thumbnail for tampering/crop comparison
  if (metadata.embeddedThumbnail?.dataUrl) {
    try {
      const thumbDecoded = await readImageDimensions(metadata.embeddedThumbnail.dataUrl);
      const thumbHashes = computePerceptualHashesFromImage(thumbDecoded.img);
      metadata.embeddedThumbnail = {
        ...metadata.embeddedThumbnail,
        width: metadata.embeddedThumbnail.width ?? thumbDecoded.width,
        height: metadata.embeddedThumbnail.height ?? thumbDecoded.height,
        aHash: thumbHashes.aHash,
        dHash: thumbHashes.dHash,
      };
    } catch {
      // Malformed embedded preview bytes still retain offset/size info
    }
  }

  const heuristic = analyzeFilenameOrigin(fileName);
  const findings = buildForensicFindings(metadata, heuristic, false);

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: fileName,
    sourceType,
    remoteUrl,
    objectUrl,
    width,
    height,
    byteLength: bytes.byteLength,
    mimeType,
    loadedAt: new Date().toISOString(),
    metadata,
    hashes: { ...cryptoHashes, ...perceptual },
    filenameHeuristic: heuristic,
    findings,
    rawBytes: bytes,
  };
}

export default function App() {
  const diagnostics = useDiagnosticsSocket();
  const [activeTopTab, setActiveTopTab] = useState<TopWorkspaceTab>('autopilot');
  const [showDiagnosticsTab, setShowDiagnosticsTab] = useState(false);
  const [clusterMapOpen, setClusterMapOpen] = useState(false);
  const [isScanningCodes, setIsScanningCodes] = useState(false);
  const [dorkInitialKeyword, setDorkInitialKeyword] = useState('');
  const [activeStage, setActiveStage] = useState<AutopilotStageKey>('inspect');
  const [requestedBatchSubTab, setRequestedBatchSubTab] = useState<BatchSubTab | null>(null);
  const [queriesSubTab, setQueriesSubTab] = useState<'queries' | 'maps'>('queries');
  const [evidenceQueue, setEvidenceQueue] = useState<EvidenceItem[]>([]);
  const [activeEvidenceId, setActiveEvidenceId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isExtractingOcr, setIsExtractingOcr] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [roi, setRoi] = useState<RoiRect | null>(null);
  const [reverseOptions, setReverseOptions] = useState<ReverseSearchOptions>(
    DEFAULT_REVERSE_OPTIONS,
  );
  const [queryParams, setQueryParams] = useState<QueryBuilderParams>(() =>
    buildDefaultQueryParams(),
  );
  const [exportOpen, setExportOpen] = useState(false);
  const [exportToast, setExportToast] = useState<ExportToastState | null>(null);

  // Multi-photo Timeline Normalizer state
  const [targetOffsetMinutes, setTargetOffsetMinutes] = useState<number>(0); // Default UTC
  const [timelineOverrides, setTimelineOverrides] = useState<
    Record<string, TimelineOverride>
  >({});

  // Multi-theme system: Clinical Light | Obsidian Dark | Archive Paper
  const [theme, setTheme] = useState<ThemeId>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_THEME_KEY) as ThemeId | null;
      if (saved === 'light' || saved === 'obsidian' || saved === 'paper') return saved;
    } catch {
      // ignore
    }
    return 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'theme-paper');
    if (theme === 'obsidian') root.classList.add('dark');
    if (theme === 'paper') root.classList.add('theme-paper');
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const [notes, setNotes] = useState<string>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_STATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceState>;
        return parsed.notes ?? '';
      }
    } catch {
      // ignore
    }
    return '';
  });

  const [pivotStatuses, setPivotStatuses] = useState<Record<string, PivotStatus>>(
    () => {
      try {
        const raw = localStorage.getItem(STORAGE_STATE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceState>;
          return parsed.pivotStatuses ?? {};
        }
      } catch {
        // ignore
      }
      return {};
    },
  );

  const [savedCases, setSavedCases] = useState<SavedCaseRecord[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_CASES_KEY);
      if (raw) return JSON.parse(raw) as SavedCaseRecord[];
    } catch {
      // ignore
    }
    return [];
  });

  const evidence = useMemo(
    () =>
      evidenceQueue.find((item) => item.id === activeEvidenceId) ??
      evidenceQueue[0] ??
      null,
    [evidenceQueue, activeEvidenceId],
  );

  const sampleSeedMapRef = useRef<
    Record<string, { seedKeywords?: string; seedPlace?: string }>
  >({});

  useEffect(() => {
    try {
      const payload: PersistedWorkspaceState = { notes, pivotStatuses };
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(payload));
    } catch {
      // ignore quota errors
    }
  }, [notes, pivotStatuses]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CASES_KEY, JSON.stringify(savedCases));
    } catch {
      // ignore
    }
  }, [savedCases]);

  const handleSelectEvidence = useCallback(
    (id: string) => {
      const found = evidenceQueue.find((item) => item.id === id);
      if (!found) return;
      setActiveEvidenceId(id);
      setRoi(null);
      setOcrError(null);
      setQueryParams(seedParamsFromEvidence(found, sampleSeedMapRef.current[found.name]));
    },
    [evidenceQueue],
  );

  const handleRemoveEvidence = useCallback(
    (id: string) => {
      setEvidenceQueue((prev) => {
        const target = prev.find((p) => p.id === id);
        if (target?.objectUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(target.objectUrl);
        }
        const remaining = prev.filter((p) => p.id !== id);
        if (activeEvidenceId === id) {
          const next = remaining[0] ?? null;
          setActiveEvidenceId(next?.id ?? null);
          if (next) {
            setQueryParams(seedParamsFromEvidence(next, sampleSeedMapRef.current[next.name]));
          }
        }
        return remaining;
      });
    },
    [activeEvidenceId],
  );

  const enqueueEvidenceItems = useCallback(
    (
      items: EvidenceItem[],
      seedExtra?: { seedKeywords?: string; seedPlace?: string },
      allowDuplicates = false,
    ) => {
      if (items.length === 0) return;
      setEvidenceQueue((prev) => {
        if (allowDuplicates) {
          return [...prev, ...items];
        }
        const existingNames = new Set(prev.map((p) => `${p.name}:${p.hashes.sha256}`));
        const additions = items.filter(
          (it) => !existingNames.has(`${it.name}:${it.hashes.sha256}`),
        );
        return [...prev, ...additions];
      });
      const focus = items[items.length - 1];
      setActiveEvidenceId(focus.id);
      setRoi(null);
      setOcrError(null);
      setQueryParams(seedParamsFromEvidence(focus, seedExtra));
    },
    [],
  );

  const fetchSampleAsEvidence = useCallback(
    async (sample: SampleCaseDefinition): Promise<EvidenceItem> => {
      const res = await fetch(sample.assetPath);
      if (!res.ok) throw new Error(`Unable to fetch sample asset (${res.status}).`);
      const rawBuf = await res.arrayBuffer();
      const thumbBytes = sample.metadataProfile.injectExif
        ? await generateSampleExifThumbnailBytes(rawBuf)
        : undefined;
      const enrichedBuf = injectSampleMetadataIntoJpeg(
        rawBuf,
        sample.metadataProfile,
        thumbBytes,
      );
      sampleSeedMapRef.current[sample.fileName] = {
        seedKeywords: sample.seedKeywords,
        seedPlace: sample.seedPlace,
      };
      return parseBufferToEvidence(
        enrichedBuf,
        sample.fileName,
        'image/jpeg',
        'sample',
        sample.defaultRemoteUrl,
      );
    },
    [],
  );

  const handleLoadSampleCase = useCallback(
    async (sample: SampleCaseDefinition) => {
      // If already in queue, simply select it cleanly
      const existing = evidenceQueue.find((it) => it.name === sample.fileName);
      if (existing) {
        setActiveEvidenceId(existing.id);
        setRoi(null);
        setOcrError(null);
        setQueryParams(
          seedParamsFromEvidence(existing, {
            seedKeywords: sample.seedKeywords,
            seedPlace: sample.seedPlace,
          }),
        );
        return;
      }

      setIsLoading(true);
      setErrorMsg(null);
      try {
        const item = await fetchSampleAsEvidence(sample);
        enqueueEvidenceItems([item], {
          seedKeywords: sample.seedKeywords,
          seedPlace: sample.seedPlace,
        });
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Failed to load sample case.',
        );
      } finally {
        setIsLoading(false);
      }
    },
    [evidenceQueue, fetchSampleAsEvidence, enqueueEvidenceItems],
  );

  const handleLoadAllSamples = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const existingNames = new Set(evidenceQueue.map((e) => e.name));
      const toFetch = SAMPLE_CASES.filter((s) => !existingNames.has(s.fileName));
      if (toFetch.length === 0) {
        setIsLoading(false);
        return;
      }
      const parsedItems = await Promise.all(toFetch.map(fetchSampleAsEvidence));
      enqueueEvidenceItems(parsedItems, {
        seedKeywords: toFetch[toFetch.length - 1].seedKeywords,
        seedPlace: toFetch[toFetch.length - 1].seedPlace,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to load all sample cases.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [evidenceQueue, fetchSampleAsEvidence, enqueueEvidenceItems]);

  // Load first realistic forensic sample automatically on initial mount
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    void (async () => {
      setIsLoading(true);
      try {
        const first = await fetchSampleAsEvidence(SAMPLE_CASES[0]);
        enqueueEvidenceItems([first], {
          seedKeywords: SAMPLE_CASES[0].seedKeywords,
          seedPlace: SAMPLE_CASES[0].seedPlace,
        });
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Failed to load initial forensic sample.',
        );
      } finally {
        setIsLoading(false);
      }
    })();
  }, [fetchSampleAsEvidence, enqueueEvidenceItems]);

  const handleUploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const created: EvidenceItem[] = [];
        for (const file of files) {
          const buf = await file.arrayBuffer();
          const ev = await parseBufferToEvidence(
            buf,
            file.name,
            file.type || 'image/jpeg',
            'file',
            '',
          );
          created.push(ev);
        }
        // Preserve duplicate uploads in the batch queue so the Duplicate Detector can flag exact/cropped copies
        enqueueEvidenceItems(created, undefined, true);
        if (created.length > 1) {
          setActiveStage('batch');
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Failed to parse uploaded image(s).',
        );
      } finally {
        setIsLoading(false);
      }
    },
    [enqueueEvidenceItems],
  );

  // Synthesize a genuine byte-identical copy + a real 65% cropped re-encoded JPEG of the active image
  const handleSynthesizeDuplicateAndCrop = useCallback(async () => {
    const source = evidence ?? evidenceQueue[0];
    if (!source || source.corsRestricted || !source.objectUrl) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const stem = source.name.replace(/\.[^.]+$/, '');
      const ext = source.name.match(/\.([^.]+)$/)?.[1] ?? 'jpg';
      const created: EvidenceItem[] = [];

      // 1. Exact byte-for-byte copy (identical SHA-256 / SHA-1 / MD5)
      if (source.rawBytes && source.rawBytes.byteLength > 0) {
        const copyBuf = new Uint8Array(source.rawBytes).buffer;
        const exactItem = await parseBufferToEvidence(
          copyBuf,
          `${stem}_exact_copy.${ext}`,
          source.mimeType || 'image/jpeg',
          'file',
          '',
        );
        created.push(exactItem);
      }

      // 2. Genuine 65% center-cropped canvas re-encode (different SHA-256, different full dHash, matches sub-crop dHash)
      const { img, width, height } = await readImageDimensions(source.objectUrl);
      if (width > 32 && height > 32) {
        const sx = Math.round(width * 0.175);
        const sy = Math.round(height * 0.175);
        const sw = Math.max(16, Math.round(width * 0.65));
        const sh = Math.max(16, Math.round(height * 0.65));
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
          const cropBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.86),
          );
          if (cropBlob) {
            const cropBuf = await cropBlob.arrayBuffer();
            const cropItem = await parseBufferToEvidence(
              cropBuf,
              `${stem}_cropped_65pct.jpg`,
              'image/jpeg',
              'file',
              '',
            );
            created.push(cropItem);
          }
        }
      }

      if (created.length > 0) {
        enqueueEvidenceItems(created, undefined, true);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to generate test duplicate and crop.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [evidence, evidenceQueue, enqueueEvidenceItems]);

  // Add 4 genuine EXIF-GPS geotagged field captures around Innsbruck & Tyrol for clustered heatmap testing
  const handleAddGeotaggedDemoCluster = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const existingNames = new Set(evidenceQueue.map((e) => e.name));
      const pending = GEOTAGGED_DEMO_WAYPOINTS.filter((wp) => !existingNames.has(wp.fileName));
      if (pending.length === 0) {
        setIsLoading(false);
        return;
      }

      // Fetch our 3 local sample image buffers to frame visually distinct JPEG variants
      const assetUrls = SAMPLE_CASES.map((s) => s.assetPath);
      const rawBuffers = await Promise.all(
        assetUrls.map(async (u) => {
          const r = await fetch(u);
          if (!r.ok) throw new Error(`Failed to fetch base image (${r.status}).`);
          return r.arrayBuffer();
        }),
      );

      const created: EvidenceItem[] = [];
      for (let i = 0; i < pending.length; i++) {
        const wp = pending[i];
        const baseBuf = rawBuffers[i % rawBuffers.length];
        const enrichedBuf = injectSampleMetadataIntoJpeg(baseBuf, {
          injectExif: true,
          make: wp.make,
          model: wp.model,
          software: 'LensTrace Field Capture',
          dateTimeOriginal: wp.dateTimeOriginal,
          offsetTime: wp.offsetTime,
          exposureTime: wp.exposureTime,
          fNumber: wp.fNumber,
          iso: wp.iso,
          focalLength: wp.focalLength,
          gps: {
            lat: wp.lat,
            lon: wp.lon,
            alt: wp.alt,
            direction: wp.direction,
            dateStamp: wp.dateTimeOriginal.slice(0, 10),
          },
          iptcHeadline: wp.headline,
          iptcCity: wp.city,
          iptcCountry: wp.country,
          iptcKeywords: [wp.city, wp.country, 'Field Survey'],
        });
        const item = await parseBufferToEvidence(
          enrichedBuf,
          wp.fileName,
          'image/jpeg',
          'sample',
          '',
        );
        created.push(item);
      }

      if (created.length > 0) {
        enqueueEvidenceItems(created);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to load geotagged field cluster.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [evidenceQueue, enqueueEvidenceItems]);

  // Global clipboard paste support (Ctrl+V an image screenshot directly into LensTrace)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            pastedFiles.push(
              new File([file], `clipboard_${Date.now()}.png`, {
                type: file.type,
              }),
            );
          }
        }
      }
      if (pastedFiles.length > 0) {
        void handleUploadFiles(pastedFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleUploadFiles]);

  const handleLoadRemoteUrl = useCallback(
    async (url: string) => {
      setIsLoading(true);
      setErrorMsg(null);
      setRoi(null);

      let fileName = 'remote_image.jpg';
      try {
        const parsed = new URL(url);
        const seg = parsed.pathname.split('/').filter(Boolean).pop();
        if (seg) fileName = decodeURIComponent(seg);
      } catch {
        // fallback filename
      }

      try {
        const res = await fetch(url, { mode: 'cors' });
        if (!res.ok) throw new Error('CORS or HTTP fetch declined');
        const mime = res.headers.get('content-type') || 'image/jpeg';
        const buf = await res.arrayBuffer();
        const ev = await parseBufferToEvidence(buf, fileName, mime, 'url', url);
        enqueueEvidenceItems([ev]);
      } catch {
        const emptyMeta = parseImageMetadata(new ArrayBuffer(0), fileName, 'image/unknown');
        const heuristic = analyzeFilenameOrigin(fileName);
        const findings = buildForensicFindings(emptyMeta, heuristic, true);
        const fallbackEv: EvidenceItem = {
          id: `${Date.now()}-remote`,
          name: fileName,
          sourceType: 'url',
          remoteUrl: url,
          objectUrl: url,
          width: 0,
          height: 0,
          byteLength: 0,
          mimeType: 'image/unknown',
          loadedAt: new Date().toISOString(),
          corsRestricted: true,
          metadata: emptyMeta,
          hashes: { sha256: 'unavailable', sha1: 'unavailable', md5: 'unavailable' },
          filenameHeuristic: heuristic,
          findings,
        };
        enqueueEvidenceItems([fallbackEv]);
      } finally {
        setIsLoading(false);
      }
    },
    [enqueueEvidenceItems],
  );

  const handleApplyRemoteUrlToCurrent = useCallback(
    (url: string) => {
      if (!evidence) return;
      setEvidenceQueue((prev) =>
        prev.map((item) => (item.id === evidence.id ? { ...item, remoteUrl: url } : item)),
      );
      setQueryParams((prev) => ({ ...prev, remoteImageUrl: url }));
    },
    [evidence],
  );

  // Vision OCR extraction via server-side POST /api/extract-text
  const handleUpdateOcrForActive = useCallback(
    (result: OcrExtractionResult) => {
      if (!evidence) return;
      setEvidenceQueue((prev) =>
        prev.map((item) => (item.id === evidence.id ? { ...item, ocr: result } : item)),
      );
    },
    [evidence],
  );

  const handleRunVisionOcr = useCallback(async () => {
    if (!evidence || evidence.corsRestricted || !evidence.objectUrl) return;
    setIsExtractingOcr(true);
    setOcrError(null);
    setActiveStage('inspect');

    try {
      const encoded = await encodeImageForOcr(evidence.objectUrl);
      const res = await fetch('/api/extract-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: encoded.base64,
          mimeType: encoded.mimeType,
          fileName: evidence.name,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: Partial<OcrExtractionResult>;
        error?: string;
      } & Partial<OcrExtractionResult>;
      if (!res.ok) {
        throw new Error(data.error || `Vision OCR server returned HTTP ${res.status}.`);
      }
      const extracted = data.result ?? data;
      const merged = mergeOcrWithDeterministic({
        ...extracted,
        source: 'vision-ai',
        extractedAt: new Date().toISOString(),
      });
      handleUpdateOcrForActive(merged);
    } catch (err) {
      setOcrError(
        err instanceof Error
          ? err.message
          : 'Vision OCR request failed. Check network or server status.',
      );
    } finally {
      setIsExtractingOcr(false);
    }
  }, [evidence, handleUpdateOcrForActive]);

  const handleSaveOcrForEvidence = useCallback(
    (evidenceId: string, ocr: OcrExtractionResult) => {
      setEvidenceQueue((prev) =>
        prev.map((item) => (item.id === evidenceId ? { ...item, ocr } : item)),
      );
    },
    [],
  );

  const handleSaveSpecializedOcrForEvidence = useCallback(
    (evidenceId: string, specializedOcr: SpecializedOcrResult) => {
      setEvidenceQueue((prev) =>
        prev.map((item) =>
          item.id === evidenceId ? { ...item, specializedOcr } : item,
        ),
      );
    },
    [],
  );

  const handleUpdateSpecializedOcrForActive = useCallback(
    (specializedOcr: SpecializedOcrResult) => {
      if (!evidence) return;
      handleSaveSpecializedOcrForEvidence(evidence.id, specializedOcr);
    },
    [evidence, handleSaveSpecializedOcrForEvidence],
  );

  const handleSaveCodeScanForEvidence = useCallback(
    (evidenceId: string, codeScan: CodeScanResult) => {
      setEvidenceQueue((prev) =>
        prev.map((item) =>
          item.id === evidenceId ? { ...item, codeScan } : item,
        ),
      );
    },
    [],
  );

  const handleUpdateCodeScanForActive = useCallback(
    (codeScan: CodeScanResult) => {
      if (!evidence) return;
      handleSaveCodeScanForEvidence(evidence.id, codeScan);
    },
    [evidence, handleSaveCodeScanForEvidence],
  );

  const handleSendCodeToDorkHub = useCallback((value: string) => {
    setDorkInitialKeyword(value);
    setActiveTopTab('dork-archive');
  }, []);

  const handleSaveAiForEvidence = useCallback(
    (evidenceId: string, analysis: AiOsintAnalysisResult) => {
      setEvidenceQueue((prev) =>
        prev.map((item) =>
          item.id === evidenceId ? { ...item, aiAnalysis: analysis } : item,
        ),
      );
    },
    [],
  );

  const handleSaveDeepOsint = useCallback(
    (deepResult: DeepOsintResult) => {
      if (!evidence) return;
      setEvidenceQueue((prev) =>
        prev.map((item) =>
          item.id === evidence.id ? { ...item, deepOsint: deepResult } : item,
        ),
      );
    },
    [evidence],
  );

  const handleSaveAutopilotHandoff = useCallback(
    (evidenceId: string, autopilotHandoff: AutopilotHandoffResult) => {
      setEvidenceQueue((prev) =>
        prev.map((item) =>
          item.id === evidenceId ? { ...item, autopilotHandoff } : item,
        ),
      );
    },
    [],
  );

  const handleSaveFaceObjectIntel = useCallback(
    (evidenceId: string, faceObjectIntel: FaceObjectIntelResult) => {
      setEvidenceQueue((prev) =>
        prev.map((item) =>
          item.id === evidenceId ? { ...item, faceObjectIntel } : item,
        ),
      );
    },
    [],
  );

  const handleEncodeActiveImageForAi = useCallback(
    async (useRoi: boolean) => {
      if (!evidence || !evidence.objectUrl) {
        throw new Error('No active image loaded.');
      }
      return encodeImageForOcr(evidence.objectUrl, useRoi ? roi : null);
    },
    [evidence, roi],
  );

  const handleApplyHypothesisToMaps = useCallback((hyp: AiGeolocationHypothesis) => {
    setQueryParams((prev) => ({
      ...prev,
      placeName: [hyp.placeName, hyp.regionOrCity, hyp.country].filter(Boolean).join(', '),
      latitude:
        typeof hyp.latitude === 'number' ? hyp.latitude.toFixed(5) : prev.latitude,
      longitude:
        typeof hyp.longitude === 'number' ? hyp.longitude.toFixed(5) : prev.longitude,
    }));
    setActiveStage('queries');
    setQueriesSubTab('maps');
  }, []);

  const handleApplyAiPivotQuery = useCallback(
    (query: string, target: 'search' | 'maps' | 'social') => {
      setQueryParams((prev) => ({
        ...prev,
        keywords: target === 'maps' ? prev.keywords : query,
        placeName: target === 'maps' ? query : prev.placeName,
      }));
      setActiveStage('queries');
      setQueriesSubTab(target === 'maps' ? 'maps' : 'queries');
    },
    [],
  );

  const handleApplyAllOcrToQueries = useCallback(
    (ocr: OcrExtractionResult, jumpToQueries: boolean) => {
      setQueryParams((prev) => {
        const personOrOrg = ocr.entities.find(
          (e) => e.type === 'person' || e.type === 'organization',
        )?.value;
        const handleEnt = ocr.entities.find(
          (e) => e.type === 'contact' && e.value.startsWith('@'),
        )?.value;
        const primaryExact =
          ocr.suggestedExactPhrases[0] ||
          ocr.entities.find((e) => e.type === 'identifier')?.value ||
          prev.exactPhrase;

        return {
          ...prev,
          keywords: ocr.suggestedKeywords || prev.keywords,
          exactPhrase: primaryExact,
          placeName: ocr.suggestedPlace || prev.placeName,
          authorOrCredit: personOrOrg || prev.authorOrCredit,
          username: handleEnt ? handleEnt.replace(/^@/, '') : prev.username,
        };
      });
      if (jumpToQueries) {
        setActiveStage('queries');
        setQueriesSubTab('queries');
      }
    },
    [],
  );

  const handleApplyEntityToQueries = useCallback((entity: ExtractedOsintEntity) => {
    setQueryParams((prev) => ({
      ...prev,
      exactPhrase:
        entity.type === 'address' || entity.type === 'location'
          ? prev.exactPhrase
          : entity.value,
      placeName:
        entity.type === 'address' || entity.type === 'location'
          ? entity.value
          : prev.placeName,
      authorOrCredit:
        entity.type === 'person' || entity.type === 'organization'
          ? entity.value
          : prev.authorOrCredit,
      username:
        entity.type === 'contact' && entity.value.startsWith('@')
          ? entity.value.slice(1)
          : prev.username,
    }));
    setActiveStage('queries');
    setQueriesSubTab(
      entity.type === 'address' || entity.type === 'location' ? 'maps' : 'queries',
    );
  }, []);

  const handleUpdateTimelineOverride = useCallback(
    (evidenceId: string, next: TimelineOverride | null) => {
      setTimelineOverrides((prev) => {
        if (next === null) {
          const copy = { ...prev };
          delete copy[evidenceId];
          return copy;
        }
        return { ...prev, [evidenceId]: next };
      });
    },
    [],
  );

  const renderCropOrImageBlob = useCallback(
    async (useRoi: boolean, mime = 'image/png'): Promise<Blob | null> => {
      if (!evidence || !evidence.objectUrl || evidence.corsRestricted) return null;
      const { img, width, height } = await readImageDimensions(evidence.objectUrl);
      const sx = useRoi && roi ? Math.round(roi.x * width) : 0;
      const sy = useRoi && roi ? Math.round(roi.y * height) : 0;
      const sw = useRoi && roi ? Math.max(8, Math.round(roi.width * width)) : width;
      const sh = useRoi && roi ? Math.max(8, Math.round(roi.height * height)) : height;

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      return new Promise((resolve) => canvas.toBlob((b) => resolve(b), mime, 0.94));
    },
    [evidence, roi],
  );

  const handleDownloadCropOrImage = useCallback(async () => {
    const blob = await renderCropOrImageBlob(Boolean(roi), 'image/png');
    if (!blob || !evidence) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evidence.name.replace(/\.[^.]+$/, '')}_${roi ? 'roi_crop' : 'copy'}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [evidence, roi, renderCropOrImageBlob]);

  const handleDownloadScrubbed = useCallback(async () => {
    const blob = await renderCropOrImageBlob(false, 'image/jpeg');
    if (!blob || !evidence) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evidence.name.replace(/\.[^.]+$/, '')}_scrubbed.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [evidence, renderCropOrImageBlob]);

  const handleCopyCropToClipboard = useCallback(async (): Promise<boolean> => {
    try {
      const blob = await renderCropOrImageBlob(Boolean(roi), 'image/png');
      if (!blob || typeof ClipboardItem === 'undefined') return false;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return true;
    } catch {
      return false;
    }
  }, [roi, renderCropOrImageBlob]);

  const handleCycleStatus = useCallback((id: string) => {
    setPivotStatuses((prev) => {
      const current = prev[id] ?? 'pending';
      const next: PivotStatus =
        current === 'pending' ? 'checked' : current === 'checked' ? 'lead' : 'pending';
      return { ...prev, [id]: next };
    });
  }, []);

  const reverseMatrix = useMemo(
    () =>
      evidence
        ? buildReverseSearchMatrix(
            evidence.remoteUrl,
            evidence.hashes.sha256,
            reverseOptions,
          )
        : [],
    [evidence, reverseOptions],
  );

  const allPivots = useMemo(
    () => generateAllPivotQueries(queryParams),
    [queryParams],
  );

  const checkedCount = useMemo(
    () => Object.values(pivotStatuses).filter((s) => s !== 'pending').length,
    [pivotStatuses],
  );
  const leadCount = useMemo(
    () => Object.values(pivotStatuses).filter((s) => s === 'lead').length,
    [pivotStatuses],
  );

  const handleExportMarkdown = () => {
    if (!evidence) return;
    const md = buildMarkdownReport(
      evidence,
      queryParams,
      reverseMatrix,
      allPivots,
      pivotStatuses,
      notes,
    );
    triggerFileDownload(
      md,
      `${evidence.name.replace(/\.[^.]+$/, '')}_osint_dossier.md`,
      'text/markdown;charset=utf-8',
    );
  };

  const handleExportJson = () => {
    if (!evidence) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      evidence: {
        name: evidence.name,
        sourceType: evidence.sourceType,
        remoteUrl: evidence.remoteUrl,
        dimensions: { width: evidence.width, height: evidence.height },
        byteLength: evidence.byteLength,
        hashes: evidence.hashes,
        filenameHeuristic: evidence.filenameHeuristic,
        findings: evidence.findings,
        ocr: evidence.ocr ?? null,
        specializedOcr: evidence.specializedOcr ?? null,
        aiAnalysis: evidence.aiAnalysis ?? null,
        autopilotHandoff: evidence.autopilotHandoff ?? null,
        gps: evidence.metadata.gps,
        metadataEntries: evidence.metadata.entries,
      },
      batchQueueCount: evidenceQueue.length,
      queryParams,
      pivotStatuses,
      notes,
    };
    triggerFileDownload(
      JSON.stringify(payload, null, 2),
      `${evidence.name.replace(/\.[^.]+$/, '')}_osint_dossier.json`,
      'application/json;charset=utf-8',
    );
  };

  const handleExportHtmlLaunchpad = () => {
    if (!evidence) return;
    void (async () => {
      const previews = await prepareEvidencePreviews([evidence]);
      const html = buildHtmlLaunchpad(
        evidence,
        reverseMatrix,
        allPivots,
        previews[evidence.id]?.dataUrl,
      );
      triggerFileDownload(
        html,
        `${evidence.name.replace(/\.[^.]+$/, '')}_launchpad.html`,
        'text/html;charset=utf-8',
      );
    })();
  };

  const handleSaveCurrentCase = () => {
    if (!evidence) return;
    const record: SavedCaseRecord = {
      id: `${Date.now()}`,
      name: evidence.name,
      savedAt: new Date().toISOString(),
      sourceType: evidence.sourceType,
      remoteUrl: evidence.remoteUrl,
      sha256: evidence.hashes.sha256,
      notes,
      pivotStatuses,
      params: queryParams,
      gps: evidence.metadata.gps,
    };
    setSavedCases((prev) => [record, ...prev.slice(0, 14)]);
  };

  const handleRestoreCase = (rec: SavedCaseRecord) => {
    setQueryParams(rec.params);
    setNotes(rec.notes);
    setPivotStatuses(rec.pivotStatuses);
    if (rec.remoteUrl) {
      handleApplyRemoteUrlToCurrent(rec.remoteUrl);
    }
    setExportOpen(false);
  };

  const handleDeleteSavedCase = (id: string) => {
    setSavedCases((prev) => prev.filter((c) => c.id !== id));
  };

  return (
    <div
      id="top"
      data-theme={theme}
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors"
    >
      <TopBar
        activeTopTab={activeTopTab}
        onSelectTopTab={(tab) => {
          setActiveTopTab(tab);
          if (tab === 'autopilot') {
            setShowDiagnosticsTab(false);
          }
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onFocusPipelineTop={() => {
          setActiveTopTab('autopilot');
          setShowDiagnosticsTab(false);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenExport={() => setExportOpen(true)}
        diagnostics={diagnostics}
        onOpenDiagnostics={() => {
          setActiveTopTab('autopilot');
          setShowDiagnosticsTab(true);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Workspace Control Bar (Theme Switcher + Batch Queue Quick Status) */}
        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
            <span className="font-mono tabular-nums">
              <strong className="text-slate-900 dark:text-slate-100">
                {evidenceQueue.length}
              </strong>{' '}
              {evidenceQueue.length === 1 ? 'photo' : 'photos'} in queue
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveTopTab('autopilot');
                setShowDiagnosticsTab(false);
                setRequestedBatchSubTab('timeline');
                setActiveStage('batch');
              }}
              className="text-sky-700 dark:text-sky-400 hover:underline font-medium cursor-pointer"
            >
              Timeline &amp; Diff
            </button>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveTopTab('autopilot');
                setShowDiagnosticsTab(false);
                setRequestedBatchSubTab('duplicates');
                setActiveStage('batch');
              }}
              className="text-sky-700 dark:text-sky-400 hover:underline font-medium cursor-pointer"
            >
              Duplicate Scan
            </button>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveTopTab('autopilot');
                setShowDiagnosticsTab(false);
                setRequestedBatchSubTab('geomap');
                setActiveStage('batch');
              }}
              className="text-sky-700 dark:text-sky-400 hover:underline font-medium cursor-pointer"
            >
              GPS Heatmap
            </button>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <button
              type="button"
              data-testid="open-cluster-map-modal-btn"
              onClick={() => setClusterMapOpen(true)}
              className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400 hover:underline font-semibold cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              Cluster Map Modal
            </button>
            {evidenceQueue.length < 3 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <button
                  type="button"
                  onClick={handleLoadAllSamples}
                  disabled={isLoading}
                  className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 hover:text-sky-700 dark:hover:text-sky-400 font-medium cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  Load All 3 Samples
                </button>
              </>
            )}
          </div>

          {/* 3-Theme Analyst Switcher */}
          <div
            role="group"
            aria-label="Workspace color theme"
            className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md"
          >
            <button
              type="button"
              onClick={() => setTheme('light')}
              aria-pressed={theme === 'light'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
              Light
            </button>
            <button
              type="button"
              onClick={() => setTheme('obsidian')}
              aria-pressed={theme === 'obsidian'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                theme === 'obsidian'
                  ? 'bg-slate-950 text-sky-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
              Obsidian
            </button>
            <button
              type="button"
              onClick={() => setTheme('paper')}
              aria-pressed={theme === 'paper'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                theme === 'paper'
                  ? 'bg-[#fdfcf9] text-stone-900 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              Archive
            </button>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row items-start gap-6">
          <EvidenceSidebar
            evidence={evidence}
            queue={evidenceQueue}
            onSelectEvidence={handleSelectEvidence}
            onRemoveEvidence={handleRemoveEvidence}
            isLoading={isLoading}
            isExtractingOcr={isExtractingOcr}
            isForensicScanning={isScanningCodes || diagnostics.activeThreads > 0}
            errorMsg={errorMsg}
            roi={roi}
            onChangeRoi={setRoi}
            onUploadFiles={handleUploadFiles}
            onLoadRemoteUrl={handleLoadRemoteUrl}
            onLoadSampleCase={handleLoadSampleCase}
            onLoadAllSamples={handleLoadAllSamples}
            onRunVisionOcr={handleRunVisionOcr}
            onDownloadScrubbed={handleDownloadScrubbed}
            onDownloadCrop={handleDownloadCropOrImage}
            onCopyCropToClipboard={handleCopyCropToClipboard}
            notes={notes}
            onChangeNotes={setNotes}
            checkedCount={checkedCount}
            leadCount={leadCount}
          />

          <div className="flex-1 min-w-0 w-full">
            {activeTopTab === 'ai-detector' ? (
              <AiImageDetectorPanel
                evidence={evidence}
                queue={evidenceQueue}
                onSelectEvidence={handleSelectEvidence}
                onEncodeActiveImage={handleEncodeActiveImageForAi}
                onOpenElaLab={() => {
                  setActiveTopTab('autopilot');
                  setShowDiagnosticsTab(false);
                  setActiveStage('forensics');
                }}
                onEmitTelemetry={(action, message, activeClientThreads) => {
                  diagnostics.emitPipelineTelemetry({
                    stage: 'AI Image Detector',
                    action,
                    message,
                    activeClientThreads,
                  });
                }}
              />
            ) : activeTopTab === 'geo-solar' ? (
              <GeoSolarLabPanel
                evidence={evidence}
                queue={evidenceQueue}
                onOpenClusterMap={() => setClusterMapOpen(true)}
                onSelectEvidence={handleSelectEvidence}
                isTelemetryActive={diagnostics.activeThreads > 0}
              />
            ) : activeTopTab === 'pivot-graph' ? (
              <PivotGraphPanel
                queue={evidenceQueue}
                activeEvidenceId={evidence?.id ?? null}
                onSelectEvidence={handleSelectEvidence}
                onLoadAllSamples={handleLoadAllSamples}
                onSynthesizeDuplicateAndCrop={handleSynthesizeDuplicateAndCrop}
                isLoading={isLoading}
                isTelemetryActive={diagnostics.activeThreads > 0}
              />
            ) : activeTopTab === 'face-object' ? (
              <FaceObjectIntelPanel
                evidence={evidence}
                queue={evidenceQueue}
                onSaveIntelResult={handleSaveFaceObjectIntel}
                onSelectEvidence={handleSelectEvidence}
                isTelemetryActive={diagnostics.activeThreads > 0}
              />
            ) : activeTopTab === 'dork-archive' ? (
              <DorkArchiveHubPanel
                evidence={evidence}
                queue={evidenceQueue}
                initialKeyword={dorkInitialKeyword}
                isTelemetryActive={diagnostics.activeThreads > 0}
              />
            ) : (
              <AutoPilotWorkspace
                diagnostics={diagnostics}
                showDiagnosticsTab={showDiagnosticsTab}
                onToggleDiagnosticsTab={setShowDiagnosticsTab}
                queue={evidenceQueue}
                activeEvidence={evidence}
                activeStage={activeStage}
                onSelectStage={setActiveStage}
                queriesSubTab={queriesSubTab}
                onSelectQueriesSubTab={setQueriesSubTab}
                requestedBatchSubTab={requestedBatchSubTab}
                onConsumeRequestedBatchSubTab={() => setRequestedBatchSubTab(null)}
                roi={roi}
                reverseOptions={reverseOptions}
                onChangeReverseOptions={setReverseOptions}
                reverseMatrix={reverseMatrix}
                allPivots={allPivots}
                queryParams={queryParams}
                onChangeQueryParams={setQueryParams}
                onResetQueryParamsFromMetadata={() => {
                  if (!evidence) return;
                  setQueryParams(
                    seedParamsFromEvidence(
                      evidence,
                      sampleSeedMapRef.current[evidence.name],
                    ),
                  );
                }}
                pivotStatuses={pivotStatuses}
                onCyclePivotStatus={handleCycleStatus}
                targetOffsetMinutes={targetOffsetMinutes}
                onChangeTargetOffset={setTargetOffsetMinutes}
                timelineOverrides={timelineOverrides}
                onUpdateTimelineOverride={handleUpdateTimelineOverride}
                notes={notes}
                isLoadingQueue={isLoading}
                isExtractingOcr={isExtractingOcr}
                ocrError={ocrError}
                onSelectEvidence={handleSelectEvidence}
                onRemoveEvidence={handleRemoveEvidence}
                onUploadFiles={handleUploadFiles}
                onLoadAllSamples={handleLoadAllSamples}
                onSynthesizeDuplicateAndCrop={handleSynthesizeDuplicateAndCrop}
                onAddGeotaggedDemoCluster={handleAddGeotaggedDemoCluster}
                onApplyRemoteUrlToCurrent={handleApplyRemoteUrlToCurrent}
                onRunVisionOcr={handleRunVisionOcr}
                onUpdateOcrForActive={handleUpdateOcrForActive}
                onSaveOcrForEvidence={handleSaveOcrForEvidence}
                onUpdateSpecializedOcrForActive={handleUpdateSpecializedOcrForActive}
                onSaveSpecializedOcrForEvidence={handleSaveSpecializedOcrForEvidence}
                onUpdateCodeScanForActive={handleUpdateCodeScanForActive}
                onCodeScanningChange={setIsScanningCodes}
                onSendCodeToDorkHub={handleSendCodeToDorkHub}
                onSaveAiForEvidence={handleSaveAiForEvidence}
                onSaveDeepOsintForActive={handleSaveDeepOsint}
                onSaveAutopilotHandoff={handleSaveAutopilotHandoff}
                onEncodeActiveImageForAi={handleEncodeActiveImageForAi}
                onApplyAllOcrToQueries={handleApplyAllOcrToQueries}
                onApplyEntityToQueries={handleApplyEntityToQueries}
                onApplyHypothesisToMaps={handleApplyHypothesisToMaps}
                onApplyPivotQuery={handleApplyAiPivotQuery}
                onDownloadCropOrImage={handleDownloadCropOrImage}
                onCopyCropToClipboard={handleCopyCropToClipboard}
                onDownloadHtmlLaunchpad={handleExportHtmlLaunchpad}
              />
            )}
          </div>
        </div>
      </main>

      <footer className="surface-card border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 mt-8">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>LensTrace · Local-first OSINT image forensics, OCR, and timeline workbench</span>
          <span>Binary EXIF, ELA, hashing &amp; timeline math run locally; Vision OCR runs on demand</span>
        </div>
      </footer>

      <ClusterMapModal
        isOpen={clusterMapOpen}
        onClose={() => setClusterMapOpen(false)}
        queue={evidenceQueue}
        activeEvidenceId={evidence?.id ?? null}
        isLoading={isLoading}
        onSelectEvidence={handleSelectEvidence}
        onAddGeotaggedDemoCluster={handleAddGeotaggedDemoCluster}
      />

      <ExportDossierModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        evidence={evidence}
        queue={evidenceQueue}
        queryParams={queryParams}
        reverseMatrix={reverseMatrix}
        allPivots={allPivots}
        pivotStatuses={pivotStatuses}
        notes={notes}
        savedCases={savedCases}
        onExportMarkdown={handleExportMarkdown}
        onExportJson={handleExportJson}
        onExportHtmlLaunchpad={handleExportHtmlLaunchpad}
        onSaveCurrentCase={handleSaveCurrentCase}
        onRestoreCase={handleRestoreCase}
        onDeleteSavedCase={handleDeleteSavedCase}
        onNotifyExport={setExportToast}
        onEmitExportTelemetry={(action, message, activeClientThreads) => {
          diagnostics.emitPipelineTelemetry({
            stage: 'Export Dossier',
            action,
            message,
            activeClientThreads,
          });
        }}
      />

      <ExportToast toast={exportToast} onDismiss={() => setExportToast(null)} />
    </div>
  );
}
