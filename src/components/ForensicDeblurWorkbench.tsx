import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crop,
  Download,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type {
  DeblurParams,
  DeblurPresetId,
  EvidenceItem,
  RoiRect,
} from '../types/osint';
import {
  computeEdgeSharpnessMetric,
  DEBLUR_PRESETS,
  enhanceImagePixels,
} from '../utils/forensics';

interface ForensicDeblurWorkbenchProps {
  evidence: EvidenceItem;
  region: RoiRect | null;
  regionLabel?: string;
  presetRequest?: { preset: Exclude<DeblurPresetId, 'custom'>; seq: number } | null;
  onChangeRegion: (next: RoiRect | null, label?: string) => void;
  onReadEnhancedCrop: (payload: {
    base64: string;
    mimeType: string;
    focusLabel: string;
    enhancementNote: string;
  }) => Promise<void>;
  isReadingEnhanced: boolean;
}

const MAX_PROCESSING_DIM = 680;

export function ForensicDeblurWorkbench({
  evidence,
  region,
  regionLabel,
  presetRequest,
  onChangeRegion,
  onReadEnhancedCrop,
  isReadingEnhanced,
}: ForensicDeblurWorkbenchProps) {
  const [params, setParams] = useState<DeblurParams>(DEBLUR_PRESETS.plate.params);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [viewMode, setViewMode] = useState<'split' | 'enhanced' | 'original'>('split');
  const [metrics, setMetrics] = useState<{
    beforeAcuity: number;
    afterAcuity: number;
    gainPct: number;
    outputW: number;
    outputH: number;
    processMs: number;
  } | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Interactive crop drag state on the mini navigator
  const navRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [draftBox, setDraftBox] = useState<RoiRect | null>(null);

  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const enhancedCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Honor external preset jump requests (e.g., from AI "Deblur & Zoom This Region" buttons)
  useEffect(() => {
    if (!presetRequest) return;
    const presetObj = DEBLUR_PRESETS[presetRequest.preset];
    if (presetObj) {
      setParams({ ...presetObj.params });
    }
  }, [presetRequest?.seq]);

  const activeBox = draftBox ?? region;

  const applyPreset = (id: Exclude<DeblurPresetId, 'custom'>) => {
    setParams({ ...DEBLUR_PRESETS[id].params });
  };

  const updateParam = <K extends keyof DeblurParams>(key: K, value: DeblurParams[K]) => {
    setParams((prev) => ({ ...prev, preset: 'custom', [key]: value }));
  };

  const enhancementSummary = useMemo(() => {
    const parts: string[] = [];
    if (params.rlIterations > 0) {
      parts.push(`Richardson-Lucy ${params.rlIterations}× (PSF ${params.psfRadius.toFixed(1)}px)`);
    }
    if (params.motionLength >= 2) {
      parts.push(`Motion Deblur ${params.motionLength}px @ ${params.motionAngleDeg}°`);
    }
    if (params.localContrast > 0.05) {
      parts.push(`Local Contrast ${Math.round(params.localContrast * 100)}%`);
    }
    if (Math.abs(params.gamma - 1) > 0.03) {
      parts.push(`Gamma ${params.gamma.toFixed(2)}`);
    }
    if (params.unsharpAmount > 0.05) {
      parts.push(`Unsharp ${params.unsharpAmount.toFixed(2)}`);
    }
    parts.push(`${params.zoomScale}× Zoom`);
    return parts.join(' · ');
  }, [params]);

  // Execute mathematical deblurring pipeline onto hidden/visible canvases whenever image, crop, or params change
  useEffect(() => {
    if (evidence.corsRestricted) {
      setRenderError(
        'Direct pixel access is blocked by CORS on this remote image. Download and upload the file locally to run mathematical deblurring.',
      );
      return;
    }

    let cancelled = false;
    setIsProcessing(true);
    setRenderError(null);

    const timer = window.setTimeout(() => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        const origCanvas = originalCanvasRef.current;
        const enhCanvas = enhancedCanvasRef.current;
        if (!origCanvas || !enhCanvas) return;

        const natW = img.naturalWidth || 640;
        const natH = img.naturalHeight || 480;

        const box = region ?? { x: 0, y: 0, width: 1, height: 1 };
        const sx = Math.max(0, Math.min(natW - 1, Math.round(box.x * natW)));
        const sy = Math.max(0, Math.min(natH - 1, Math.round(box.y * natH)));
        const sw = Math.max(16, Math.min(natW - sx, Math.round(box.width * natW)));
        const sh = Math.max(16, Math.min(natH - sy, Math.round(box.height * natH)));

        const desiredW = Math.round(sw * params.zoomScale);
        const desiredH = Math.round(sh * params.zoomScale);
        const scaleCap = Math.min(1, MAX_PROCESSING_DIM / Math.max(desiredW, desiredH, 1));
        const outW = Math.max(32, Math.round(desiredW * scaleCap));
        const outH = Math.max(32, Math.round(desiredH * scaleCap));

        origCanvas.width = outW;
        origCanvas.height = outH;
        enhCanvas.width = outW;
        enhCanvas.height = outH;

        const oCtx = origCanvas.getContext('2d', { willReadFrequently: true });
        const eCtx = enhCanvas.getContext('2d', { willReadFrequently: true });
        if (!oCtx || !eCtx) return;

        oCtx.imageSmoothingEnabled = true;
        oCtx.imageSmoothingQuality = 'high';
        oCtx.clearRect(0, 0, outW, outH);
        oCtx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

        try {
          const t0 = performance.now();
          const srcData = oCtx.getImageData(0, 0, outW, outH);
          const beforeAcuity = computeEdgeSharpnessMetric(srcData.data, outW, outH);
          const restored = enhanceImagePixels(srcData.data, outW, outH, params);
          const afterAcuity = computeEdgeSharpnessMetric(restored, outW, outH);
          const processMs = Math.round(performance.now() - t0);

          eCtx.putImageData(new ImageData(new Uint8ClampedArray(restored), outW, outH), 0, 0);
          const gainPct =
            beforeAcuity > 0.1
              ? Math.round(((afterAcuity - beforeAcuity) / beforeAcuity) * 100)
              : 0;
          setMetrics({
            beforeAcuity,
            afterAcuity,
            gainPct,
            outputW: outW,
            outputH: outH,
            processMs,
          });
        } catch {
          setRenderError('Canvas pixel extraction failed (cross-origin restriction).');
        } finally {
          if (!cancelled) setIsProcessing(false);
        }
      };
      img.onerror = () => {
        if (!cancelled) {
          setRenderError('Unable to load image pixels for deconvolution.');
          setIsProcessing(false);
        }
      };
      img.src = evidence.objectUrl;
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [evidence.objectUrl, evidence.corsRestricted, region, params]);

  const getRelativePoint = useCallback((clientX: number, clientY: number) => {
    const el = navRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  }, []);

  const handleNavPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragStart(pt);
    setDraftBox({ x: pt.x, y: pt.y, width: 0.02, height: 0.02 });
  };

  const handleNavPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    const x = Math.min(dragStart.x, pt.x);
    const y = Math.min(dragStart.y, pt.y);
    const width = Math.max(0.03, Math.abs(pt.x - dragStart.x));
    const height = Math.max(0.03, Math.abs(pt.y - dragStart.y));
    setDraftBox({
      x,
      y,
      width: Math.min(1 - x, width),
      height: Math.min(1 - y, height),
    });
  };

  const handleNavPointerUp = () => {
    if (!dragStart || !draftBox) {
      setDragStart(null);
      setDraftBox(null);
      return;
    }
    if (draftBox.width >= 0.04 && draftBox.height >= 0.04) {
      onChangeRegion(draftBox, 'Custom Cropped Region');
    }
    setDragStart(null);
    setDraftBox(null);
  };

  const handleDownloadEnhanced = () => {
    const canvas = enhancedCanvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evidence.name.replace(/\.[^.]+$/, '')}-deblurred.png`;
    a.click();
  };

  const handleTriggerReadEnhanced = async () => {
    const canvas = enhancedCanvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] ?? '';
    if (!base64) return;
    await onReadEnhancedCrop({
      base64,
      mimeType: 'image/png',
      focusLabel: regionLabel || (region ? 'Custom Cropped Region' : 'Full Frame Enhanced'),
      enhancementNote: enhancementSummary,
    });
  };

  return (
    <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            Forensic Deblur &amp; Optical Clarity Workbench
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Pure mathematical Richardson-Lucy deconvolution, directional motion deblur, local contrast &amp; shadow lift — sharpens real pixels without generative hallucination.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isProcessing || Boolean(renderError)}
            onClick={handleDownloadEnhanced}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 disabled:opacity-45 rounded-md cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export PNG
          </button>
          <button
            type="button"
            disabled={isProcessing || isReadingEnhanced || Boolean(renderError)}
            onClick={() => void handleTriggerReadEnhanced()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
          >
            {isReadingEnhanced ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Reading Enhanced Crop...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Read Enhanced Crop with Deep AI
              </>
            )}
          </button>
        </div>
      </div>

      {/* Presets Strip */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Optical Restoration Presets
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
          {(Object.keys(DEBLUR_PRESETS) as Array<Exclude<DeblurPresetId, 'custom'>>).map((key) => {
            const p = DEBLUR_PRESETS[key];
            const isActive = params.preset === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => applyPreset(key)}
                className={`p-2.5 text-left rounded-md border transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-500 text-sky-950 dark:text-sky-100'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-semibold">{p.label}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                  {p.description}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split: Left (Interactive Crop Navigator + Sliders) | Right (Before/After Comparison Canvas) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left Controls Column */}
        <div className="xl:col-span-5 space-y-4">
          {/* Drag-to-Crop Mini Navigator */}
          <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Crop className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
                Drag on Image to Isolate Plate / Sign
              </span>
              {region && (
                <button
                  type="button"
                  onClick={() => onChangeRegion(null)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-sky-700 dark:hover:text-sky-400 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Full Frame
                </button>
              )}
            </div>

            <div
              ref={navRef}
              onPointerDown={handleNavPointerDown}
              onPointerMove={handleNavPointerMove}
              onPointerUp={handleNavPointerUp}
              className="relative w-full aspect-[16/10] bg-slate-900 rounded overflow-hidden cursor-crosshair select-none touch-none border border-slate-300 dark:border-slate-700"
            >
              <img
                src={evidence.objectUrl}
                alt={`Crop selector for ${evidence.name}`}
                draggable={false}
                className="w-full h-full object-contain pointer-events-none"
              />
              {activeBox && (
                <div
                  style={{
                    left: `${activeBox.x * 100}%`,
                    top: `${activeBox.y * 100}%`,
                    width: `${activeBox.width * 100}%`,
                    height: `${activeBox.height * 100}%`,
                  }}
                  className="absolute border-2 border-amber-400 bg-amber-400/15 pointer-events-none"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span className="truncate">
                Target: <strong className="text-slate-800 dark:text-slate-200">{regionLabel || (region ? 'Cropped ROI' : 'Full Frame')}</strong>
              </span>
              {region && (
                <span className="tabular-nums">
                  {Math.round(region.width * 100)}% × {Math.round(region.height * 100)}%
                </span>
              )}
            </div>
          </div>

          {/* Mathematical Restoration Sliders */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-slate-700 dark:text-slate-300">R-L Deconvolution</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {params.rlIterations} iter
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={params.rlIterations}
                  onChange={(e) => updateParam('rlIterations', Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-slate-700 dark:text-slate-300">PSF Blur Radius</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {params.psfRadius.toFixed(1)} px
                  </span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={2.8}
                  step={0.1}
                  value={params.psfRadius}
                  onChange={(e) => updateParam('psfRadius', Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-slate-700 dark:text-slate-300">Motion Deblur Length</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {params.motionLength} px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={params.motionLength}
                  onChange={(e) => updateParam('motionLength', Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-slate-700 dark:text-slate-300">Motion Vector Angle</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {params.motionAngleDeg}°
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={180}
                  step={5}
                  value={params.motionAngleDeg}
                  onChange={(e) => updateParam('motionAngleDeg', Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-slate-700 dark:text-slate-300">Unsharp Edge Gain</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {params.unsharpAmount.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={params.unsharpAmount}
                  onChange={(e) => updateParam('unsharpAmount', Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-slate-700 dark:text-slate-300">Local Micro-Contrast</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {Math.round(params.localContrast * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={params.localContrast}
                  onChange={(e) => updateParam('localContrast', Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-slate-700 dark:text-slate-300">Gamma / Shadow Lift</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {params.gamma.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.65}
                  max={2.0}
                  step={0.05}
                  value={params.gamma}
                  onChange={(e) => updateParam('gamma', Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-slate-700 dark:text-slate-300">Optical Super-Zoom</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {params.zoomScale}×
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={4}
                  step={0.5}
                  value={params.zoomScale}
                  onChange={(e) => updateParam('zoomScale', Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Right Live Comparison Canvas Column */}
        <div className="xl:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Deblur comparison view mode"
              className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md border border-slate-200 dark:border-slate-700"
            >
              {(
                [
                  { id: 'split', label: 'Split Before / After' },
                  { id: 'enhanced', label: 'Enhanced Only' },
                  { id: 'original', label: 'Original Only' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                    viewMode === m.id
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {metrics && (
              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                Acuity: {metrics.beforeAcuity} →{' '}
                <strong className="text-emerald-700 dark:text-emerald-400">
                  {metrics.afterAcuity} ({metrics.gainPct >= 0 ? '+' : ''}
                  {metrics.gainPct}%)
                </strong>{' '}
                · {metrics.outputW}×{metrics.outputH}px · {metrics.processMs}ms
              </div>
            )}
          </div>

          {renderError ? (
            <div className="p-6 border border-dashed border-rose-300 dark:border-rose-800 rounded-md text-center text-xs text-rose-700 dark:text-rose-300">
              {renderError}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div
                data-testid="deblur-comparison-stage"
                className="relative w-full min-h-[260px] max-h-[430px] bg-slate-950 border border-slate-800 rounded-md overflow-hidden flex items-center justify-center"
              >
                {/* Base Layer: Enhanced Canvas */}
                <canvas
                  ref={enhancedCanvasRef}
                  className={`max-w-full max-h-[420px] object-contain block ${
                    viewMode === 'original' ? 'opacity-0' : 'opacity-100'
                  }`}
                />

                {/* Overlay Layer: Original Canvas clipped by split percentage */}
                <canvas
                  ref={originalCanvasRef}
                  style={
                    viewMode === 'split'
                      ? { clipPath: `inset(0 ${100 - splitPct}% 0 0)` }
                      : viewMode === 'enhanced'
                        ? { opacity: 0, pointerEvents: 'none' }
                        : undefined
                  }
                  className="absolute inset-0 m-auto max-w-full max-h-[420px] object-contain pointer-events-none"
                />

                {viewMode === 'split' && (
                  <>
                    <div
                      style={{ left: `${splitPct}%` }}
                      className="absolute top-0 bottom-0 w-0.5 bg-amber-400 pointer-events-none"
                    />
                    <span className="absolute top-2 left-2 px-2 py-0.5 text-[10px] font-mono font-semibold bg-slate-950/80 text-slate-200 border border-slate-700 rounded">
                      ORIGINAL
                    </span>
                    <span className="absolute top-2 right-2 px-2 py-0.5 text-[10px] font-mono font-semibold bg-sky-950/90 text-sky-200 border border-sky-700 rounded">
                      DEBLURRED
                    </span>
                  </>
                )}

                {isProcessing && (
                  <div className="absolute bottom-2 right-2 inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono bg-slate-950/85 text-slate-200 border border-slate-700 rounded">
                    <Loader2 className="w-3 h-3 animate-spin text-sky-400" aria-hidden="true" />
                    Computing deconvolution...
                  </div>
                )}
              </div>

              {viewMode === 'split' && (
                <label className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-mono text-[11px] whitespace-nowrap">Split Curtain</span>
                  <input
                    type="range"
                    min={5}
                    max={95}
                    value={splitPct}
                    onChange={(e) => setSplitPct(Number(e.target.value))}
                    aria-label="Before and after deblur split position"
                    className="flex-1 accent-amber-500 cursor-pointer"
                  />
                  <span className="font-mono text-[11px] w-10 text-right tabular-nums">
                    {splitPct}%
                  </span>
                </label>
              )}

              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Pipeline: {enhancementSummary}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
