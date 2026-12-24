import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  FileSearch,
  Layers,
  Loader2,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { EvidenceItem } from '../types/osint';
import {
  computeLocalPixelMetrics,
  evaluateLocalAiDetection,
  type DeepAiDetectorResult,
  type LocalAiDetectionReport,
  type LocalPixelMetrics,
} from '../utils/aiImageDetector';
import { triggerFileDownload } from '../utils/reportExporter';
import { RadarSweepBadge, WorkspaceHeaderRadarBar } from './RadarSweepBadge';

interface AiImageDetectorPanelProps {
  evidence: EvidenceItem | null;
  queue: EvidenceItem[];
  onSelectEvidence: (id: string) => void;
  onEncodeActiveImage: (useRoi: boolean) => Promise<{ base64: string; mimeType: string }>;
  onOpenElaLab: () => void;
  onEmitTelemetry?: (
    action: 'start' | 'progress' | 'done' | 'error' | 'metric',
    message: string,
    activeClientThreads?: number,
  ) => void;
}

async function sampleImagePixelMetrics(objectUrl: string): Promise<LocalPixelMetrics | undefined> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = objectUrl;
    });
    const maxDim = 320;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(16, Math.round((img.naturalWidth || 256) * scale));
    const h = Math.max(16, Math.round((img.naturalHeight || 256) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, w, h);
    const srcData = ctx.getImageData(0, 0, w, h);

    // Recompress once at 85% JPEG to measure ELA spatial block variance
    let reData: ImageData | undefined;
    try {
      const reUrl = canvas.toDataURL('image/jpeg', 0.85);
      const reImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = reUrl;
      });
      const rCanvas = document.createElement('canvas');
      rCanvas.width = w;
      rCanvas.height = h;
      const rCtx = rCanvas.getContext('2d', { willReadFrequently: true });
      if (rCtx) {
        rCtx.drawImage(reImg, 0, 0, w, h);
        reData = rCtx.getImageData(0, 0, w, h);
      }
    } catch {
      // Optional ELA pass skipped
    }

    return computeLocalPixelMetrics(srcData.data, w, h, reData?.data);
  } catch {
    return undefined;
  }
}

export function AiImageDetectorPanel({
  evidence,
  queue,
  onSelectEvidence,
  onEncodeActiveImage,
  onOpenElaLab,
  onEmitTelemetry,
}: AiImageDetectorPanelProps) {
  const [pixelMetricsById, setPixelMetricsById] = useState<
    Record<string, LocalPixelMetrics | undefined>
  >({});
  const [isScanningPixels, setIsScanningPixels] = useState(false);
  const [deepResultsById, setDeepResultsById] = useState<
    Record<string, DeepAiDetectorResult>
  >({});
  const [isRunningDeepAi, setIsRunningDeepAi] = useState(false);
  const [deepError, setDeepError] = useState<string | null>(null);

  // Run fast local pixel forensic scan automatically whenever the active photo changes
  useEffect(() => {
    if (!evidence || evidence.corsRestricted || !evidence.objectUrl) return;
    if (evidence.id in pixelMetricsById) return;

    let cancelled = false;
    setIsScanningPixels(true);
    void (async () => {
      const metrics = await sampleImagePixelMetrics(evidence.objectUrl);
      if (!cancelled) {
        setPixelMetricsById((prev) => ({ ...prev, [evidence.id]: metrics }));
        setIsScanningPixels(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [evidence, pixelMetricsById]);

  const activeLocalReport: LocalAiDetectionReport | null = useMemo(() => {
    if (!evidence) return null;
    return evaluateLocalAiDetection(evidence, pixelMetricsById[evidence.id]);
  }, [evidence, pixelMetricsById]);

  const activeDeepResult = evidence ? deepResultsById[evidence.id] ?? null : null;

  // Deterministic local batch summary across all queued photos
  const batchReports = useMemo(() => {
    return queue.map((item) => ({
      item,
      local: evaluateLocalAiDetection(item, pixelMetricsById[item.id]),
      deep: deepResultsById[item.id] ?? null,
    }));
  }, [queue, pixelMetricsById, deepResultsById]);

  // Combined headline score (prefers Deep Vision AI when run, blended cleanly with local signals)
  const headlineScore = activeDeepResult
    ? activeDeepResult.aiProbabilityPct
    : activeLocalReport?.syntheticProbabilityPct ?? 0;

  const headlineVerdict = activeDeepResult
    ? activeDeepResult.verdict
    : activeLocalReport?.verdict ?? 'Inconclusive';

  const handleRunDeepAiAudit = async () => {
    if (!evidence || evidence.corsRestricted) return;
    setIsRunningDeepAi(true);
    setDeepError(null);
    onEmitTelemetry?.(
      'start',
      `Running Deep Vision AI Image Detector on ${evidence.name}...`,
      1,
    );

    try {
      const encoded = await onEncodeActiveImage(false);
      const localSummaryLines = activeLocalReport
        ? [
            `Local Synthetic Score: ${activeLocalReport.syntheticProbabilityPct}% (${activeLocalReport.verdict})`,
            ...activeLocalReport.signals.map(
              (s) => `- ${s.label} [${s.score}%]: ${s.finding}`,
            ),
          ].join('\n')
        : '';

      const res = await fetch('/api/ai-detector/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: encoded.base64,
          mimeType: encoded.mimeType,
          fileName: evidence.name,
          localForensicSummary: localSummaryLines,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        result?: DeepAiDetectorResult;
        error?: string;
      };

      if (!res.ok || !data.result) {
        throw new Error(
          data.error || `AI Image Detector server returned HTTP ${res.status}.`,
        );
      }

      setDeepResultsById((prev) => ({
        ...prev,
        [evidence.id]: data.result!,
      }));

      onEmitTelemetry?.(
        'done',
        `AI Detector verdict for ${evidence.name}: ${data.result.verdict} (${data.result.aiProbabilityPct}%).`,
        0,
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to run deep Vision AI image detection.';
      setDeepError(msg);
      onEmitTelemetry?.('error', msg, 0);
    } finally {
      setIsRunningDeepAi(false);
    }
  };

  const handleExportReport = () => {
    if (!evidence || !activeLocalReport) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      fileName: evidence.name,
      sha256: evidence.hashes.sha256,
      dimensions: { width: evidence.width, height: evidence.height },
      localForensicReport: activeLocalReport,
      deepVisionAiResult: activeDeepResult,
    };
    triggerFileDownload(
      JSON.stringify(payload, null, 2),
      `${evidence.name.replace(/\.[^.]+$/, '')}_ai_detector_report.json`,
      'application/json;charset=utf-8',
    );
  };

  if (!evidence || !activeLocalReport) {
    return (
      <section
        data-testid="ai-image-detector-panel"
        className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-10 text-center space-y-2"
      >
        <ScanSearch className="w-7 h-7 mx-auto text-sky-700 dark:text-sky-400" aria-hidden="true" />
        <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          AI Image Detector
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Upload an image or pick a forensic sample from the left evidence rail to run provenance, noise-floor, ELA variance, and multimodal synthetic media detection.
        </p>
      </section>
    );
  }

  const verdictTone =
    headlineScore >= 66
      ? {
          badge:
            'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300',
          bar: 'bg-rose-600',
          ring: 'text-rose-700 dark:text-rose-400',
        }
      : headlineScore <= 36
        ? {
            badge:
              'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300',
            bar: 'bg-emerald-600',
            ring: 'text-emerald-700 dark:text-emerald-400',
          }
        : {
            badge:
              'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300',
            bar: 'bg-amber-500',
            ring: 'text-amber-700 dark:text-amber-400',
          };

  return (
    <div data-testid="ai-image-detector-panel" className="space-y-5">
      {/* Top Hero & Primary Action Card */}
      <section className="relative surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
        <WorkspaceHeaderRadarBar active={isScanningPixels || isRunningDeepAi} />
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
              <RadarSweepBadge
                active={isScanningPixels || isRunningDeepAi}
                label={
                  isScanningPixels || isRunningDeepAi
                    ? 'Active synthetic media radar sweep scanning image'
                    : 'Synthetic media radar sweep standing by'
                }
              />
              AI Image Detector
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Dual-layer synthetic media forensics combining instant local C2PA/EXIF/sensor-noise analysis with multimodal Vision AI artifact auditing
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenElaLab}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              Open ELA Tamper Mask
            </button>
            <button
              type="button"
              onClick={handleExportReport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => void handleRunDeepAiAudit()}
              disabled={isRunningDeepAi || evidence.corsRestricted}
              data-testid="ai-detector-run-deep-btn"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md cursor-pointer"
            >
              {isRunningDeepAi ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Auditing Pixels &amp; Semantics...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Run Deep Vision AI Audit
                </>
              )}
            </button>
          </div>
        </div>

        {/* Verdict & Synthetic Probability Gauge */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-center">
          <div className="xl:col-span-4 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {activeDeepResult ? 'Deep Vision AI Verdict' : 'Local Forensic Pre-Scan'}
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {activeDeepResult
                  ? activeDeepResult.confidence
                  : activeLocalReport.confidence}{' '}
                conf.
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <div
                data-testid="ai-detector-probability"
                className={`text-3xl font-bold font-mono tabular-nums ${verdictTone.ring}`}
              >
                {headlineScore}%
              </div>
              <span
                data-testid="ai-detector-verdict-badge"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded border ${verdictTone.badge}`}
              >
                {headlineScore >= 66 ? (
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                ) : headlineScore <= 36 ? (
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {headlineVerdict}
              </span>
            </div>

            {/* Synthetic Probability Spectrum Bar */}
            <div className="space-y-1">
              <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${verdictTone.bar}`}
                  style={{ width: `${headlineScore}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400">
                <span>0% Authentic Camera</span>
                <span>50% Mixed</span>
                <span>100% Synthetic AI</span>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span className="truncate">{evidence.name}</span>
              <span className="shrink-0 tabular-nums">
                {evidence.width}×{evidence.height}
              </span>
            </div>
          </div>

          {/* Executive Summary + Live Pixel Telemetry Readouts */}
          <div className="xl:col-span-8 space-y-3">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <FileSearch className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                Forensic Assessment
                {activeDeepResult && (
                  <span className="ml-1 px-2 py-0.5 text-[10px] font-mono rounded bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                    {activeDeepResult.suspectedGeneratorFamily} · {activeDeepResult.modelUsed}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {activeDeepResult ? activeDeepResult.summary : activeLocalReport.summary}
              </p>
            </div>

            {/* Measured Pixel Metrics Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950">
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  Noise Residual
                </div>
                <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {isScanningPixels
                    ? '...'
                    : activeLocalReport.pixelMetrics
                      ? activeLocalReport.pixelMetrics.noiseMean
                      : 'N/A'}
                </div>
              </div>
              <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950">
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  Noise Variance Ratio
                </div>
                <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {isScanningPixels
                    ? '...'
                    : activeLocalReport.pixelMetrics
                      ? activeLocalReport.pixelMetrics.noiseUniformityRatio
                      : 'N/A'}
                </div>
              </div>
              <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950">
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  RGB Micro-Corr (r)
                </div>
                <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {isScanningPixels
                    ? '...'
                    : activeLocalReport.pixelMetrics
                      ? activeLocalReport.pixelMetrics.rgbMicroCorrelation
                      : 'N/A'}
                </div>
              </div>
              <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950">
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  ELA Block Variance
                </div>
                <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {isScanningPixels
                    ? '...'
                    : activeLocalReport.pixelMetrics
                      ? activeLocalReport.pixelMetrics.elaBlockVariance
                      : 'N/A'}
                </div>
              </div>
            </div>

            {deepError && (
              <div
                role="alert"
                className="p-3 rounded-md bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200"
              >
                {deepError}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Deep Vision AI Semantic Artifact Inspection (shown once run) */}
      {activeDeepResult && (
        <section
          data-testid="ai-detector-deep-results"
          className="surface-card bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 rounded-lg p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Eye className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              Deep Vision AI Artifact Audit ({activeDeepResult.visualArtifacts.length} findings)
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Provider: {activeDeepResult.provider === 'groq-fallback' ? 'Groq Fallback' : 'Gemini'} ·{' '}
              {activeDeepResult.modelUsed}
            </span>
          </div>

          {activeDeepResult.visualArtifacts.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {activeDeepResult.visualArtifacts.map((art, i) => (
                <div
                  key={`${art.category}-${i}`}
                  className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {art.category}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-mono uppercase rounded ${
                        art.severity === 'high'
                          ? 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300'
                          : art.severity === 'medium'
                            ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {art.severity}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-sky-700 dark:text-sky-400">
                    Region: {art.region}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {art.finding}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                Authentic Camera Indicators
              </h3>
              {activeDeepResult.authenticityIndicators.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No strong optical-camera authenticity cues observed.
                </p>
              ) : (
                <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                  {activeDeepResult.authenticityIndicators.map((ind, idx) => (
                    <li key={idx}>{ind}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
                Recommended Verification Steps
              </h3>
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                {activeDeepResult.recommendedVerificationSteps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* Local Deterministic Forensic Signals Breakdown */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Local Forensic Detection Signals ({activeLocalReport.signals.length})
          </h2>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            100% client-side deterministic analysis
          </span>
        </div>

        <div
          data-testid="ai-detector-signals-list"
          className="grid grid-cols-1 md:grid-cols-2 gap-3"
        >
          {activeLocalReport.signals.map((sig) => (
            <div
              key={sig.id}
              className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {sig.label}
                </span>
                <span
                  className={`px-2 py-0.5 text-[11px] font-mono rounded tabular-nums ${
                    sig.status === 'synthetic'
                      ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300'
                      : sig.status === 'suspicious'
                        ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                        : sig.status === 'authentic'
                          ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {sig.score}% risk
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    sig.score >= 70
                      ? 'bg-rose-600'
                      : sig.score >= 48
                        ? 'bg-amber-500'
                        : 'bg-emerald-600'
                  }`}
                  style={{ width: `${sig.score}%` }}
                />
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {sig.finding}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Batch Queue Authenticity Triage Table */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Batch Queue AI Authenticity Triage ({batchReports.length})
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Select any photo to inspect or run Deep Vision AI Audit
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {batchReports.map(({ item, local, deep }) => {
            const pct = deep ? deep.aiProbabilityPct : local.syntheticProbabilityPct;
            const verdict = deep ? deep.verdict : local.verdict;
            const isSelected = item.id === evidence.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectEvidence(item.id)}
                className={`w-full py-2.5 px-2.5 flex items-center justify-between gap-3 text-left rounded transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-sky-50/75 dark:bg-sky-950/40'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded overflow-hidden bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
                    {item.objectUrl && (
                      <img
                        src={item.objectUrl}
                        alt={item.name}
                        className="w-full h-full object-cover block"
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                      {item.metadata.structure.hasC2pa ? 'C2PA Present · ' : ''}
                      {item.width}×{item.height} · {deep ? `Deep AI (${deep.modelUsed})` : 'Local Pre-Scan'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0 font-mono text-xs tabular-nums">
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                      pct >= 66
                        ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300'
                        : pct <= 36
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                          : 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {verdict} · {pct}%
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
