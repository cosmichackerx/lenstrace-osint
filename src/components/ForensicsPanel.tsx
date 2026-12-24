import { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { EvidenceItem } from '../types/osint';
import {
  applyForensicEnhancementPixels,
  computeEdgeSharpnessMetric,
  FORENSIC_ENHANCEMENT_PRESETS,
  renderForensicCanvas,
  type ElaMaskMode,
  type ElaTamperAnalysis,
  type ForensicEnhancementParams,
  type ForensicEnhancementPresetId,
  type ForensicViewMode,
  type HistogramData,
} from '../utils/forensics';
import { TacticalScanlineOverlay } from './TacticalScanlineOverlay';

interface ForensicsPanelProps {
  evidence: EvidenceItem;
}

const MODES: Array<{ id: ForensicViewMode; label: string; desc: string }> = [
  {
    id: 'ela',
    label: 'Error Level Analysis',
    desc: 'Re-compresses the image at a known JPEG quality and amplifies absolute pixel differences. Brighter isolated patches relative to uniform surfaces can indicate spliced or retouched regions.',
  },
  {
    id: 'noise',
    label: 'Noise Residual',
    desc: 'High-pass Laplacian filter isolating sensor noise and compression block edges. Cloned or airbrushed zones often appear unusually smooth compared to surrounding natural texture.',
  },
  {
    id: 'lsb',
    label: 'LSB Bit-Plane',
    desc: 'Extracts the least significant bit (bit 0) of RGB channels. Uniform static noise is typical for JPEGs; sharp geometric bands or structured blocks can reveal LSB steganography or digital watermarks.',
  },
  {
    id: 'luminance',
    label: 'Luminance',
    desc: 'Monochrome luminance map useful for evaluating shadow directions, lighting consistency, and specular reflections across subjects.',
  },
  {
    id: 'red',
    label: 'Red Channel',
    desc: 'Isolates the red color channel to highlight skin tone composites, infrared leakage, and chroma subsampling artifacts.',
  },
  {
    id: 'green',
    label: 'Green Channel',
    desc: 'Isolates the green channel (highest Bayer sensor spatial resolution on digital cameras).',
  },
  {
    id: 'blue',
    label: 'Blue Channel',
    desc: 'Isolates the blue channel where digital camera sensor noise and sky compositing mismatches are most visible.',
  },
  {
    id: 'original',
    label: 'Original',
    desc: 'Unprocessed reference view for side-by-side comparison.',
  },
];

export function ForensicsPanel({ evidence }: ForensicsPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const enhanceOrigCanvasRef = useRef<HTMLCanvasElement>(null);
  const enhanceOutCanvasRef = useRef<HTMLCanvasElement>(null);

  const [mode, setMode] = useState<ForensicViewMode>('ela');
  const [elaQuality, setElaQuality] = useState(85);
  const [elaScale, setElaScale] = useState(18);
  const [elaThresholdLow, setElaThresholdLow] = useState(8);
  const [elaThresholdHigh, setElaThresholdHigh] = useState(24);
  const [elaMaskMode, setElaMaskMode] = useState<ElaMaskMode>('overlay');
  const [elaOverlayOpacity, setElaOverlayOpacity] = useState(0.8);
  const [elaAnalysis, setElaAnalysis] = useState<ElaTamperAnalysis | null>(null);
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Client-side Image Enhancement Studio state (Unsharp Masking, Deconvolution Sharpening, Bilateral Noise Reduction)
  const [enhParams, setEnhParams] = useState<ForensicEnhancementParams>(
    FORENSIC_ENHANCEMENT_PRESETS.license_plate.params,
  );
  const [splitPct, setSplitPct] = useState(50);
  const [compareMode, setCompareMode] = useState<'split' | 'enhanced' | 'original'>('split');
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [acuityStats, setAcuityStats] = useState<{
    before: number;
    after: number;
    gainPct: number;
    width: number;
    height: number;
    durationMs: number;
  } | null>(null);

  const activeModeMeta = MODES.find((m) => m.id === mode) ?? MODES[0];

  // 1. Primary Forensic Canvas (ELA, Noise, LSB, Channels)
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas || !evidence.objectUrl || evidence.corsRestricted) {
      setHistogram(null);
      return;
    }

    setIsProcessing(true);
    setRenderError(null);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = async () => {
      if (cancelled) return;
      try {
        const rendered = await renderForensicCanvas(img, canvas, mode, {
          elaQuality,
          elaScale,
          elaThresholdLow,
          elaThresholdHigh,
          elaMaskMode,
          elaOverlayOpacity,
        });
        if (!cancelled) {
          setHistogram(rendered?.histogram ?? null);
          setElaAnalysis(rendered?.elaAnalysis ?? null);
          if (!rendered) {
            setRenderError('Browser canvas access was blocked by remote CORS policy.');
          }
        }
      } catch {
        if (!cancelled) setRenderError('Unable to compute pixel filter on this image.');
      } finally {
        if (!cancelled) setIsProcessing(false);
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        setIsProcessing(false);
        setRenderError('Image pixels could not be loaded for forensic rendering.');
      }
    };
    img.src = evidence.objectUrl;

    return () => {
      cancelled = true;
    };
  }, [
    evidence.objectUrl,
    evidence.corsRestricted,
    mode,
    elaQuality,
    elaScale,
    elaThresholdLow,
    elaThresholdHigh,
    elaMaskMode,
    elaOverlayOpacity,
  ]);

  // 2. Client-side Optical Enhancement & Clarification Canvas (Bilateral Denoise + RL Deconvolution + Unsharp Mask)
  useEffect(() => {
    let cancelled = false;
    if (!evidence.objectUrl || evidence.corsRestricted) {
      setAcuityStats(null);
      return;
    }

    const timer = window.setTimeout(() => {
      const origCanvas = enhanceOrigCanvasRef.current;
      const outCanvas = enhanceOutCanvasRef.current;
      if (!origCanvas || !outCanvas) return;

      setIsEnhancing(true);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        try {
          const t0 = performance.now();
          const maxDim = 640;
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          const w = Math.max(16, Math.round((img.naturalWidth || 480) * scale));
          const h = Math.max(16, Math.round((img.naturalHeight || 360) * scale));

          origCanvas.width = w;
          origCanvas.height = h;
          outCanvas.width = w;
          outCanvas.height = h;

          const oCtx = origCanvas.getContext('2d', { willReadFrequently: true });
          const eCtx = outCanvas.getContext('2d', { willReadFrequently: true });
          if (!oCtx || !eCtx) return;

          oCtx.drawImage(img, 0, 0, w, h);
          const srcData = oCtx.getImageData(0, 0, w, h);
          const beforeScore = computeEdgeSharpnessMetric(srcData.data, w, h);
          const enhanced = applyForensicEnhancementPixels(srcData.data, w, h, enhParams);
          const afterScore = computeEdgeSharpnessMetric(enhanced, w, h);

          eCtx.putImageData(new ImageData(new Uint8ClampedArray(enhanced), w, h), 0, 0);
          const durationMs = Math.round(performance.now() - t0);
          const gainPct =
            beforeScore > 0
              ? Math.round(((afterScore - beforeScore) / beforeScore) * 100)
              : 0;

          if (!cancelled) {
            setAcuityStats({
              before: beforeScore,
              after: afterScore,
              gainPct,
              width: w,
              height: h,
              durationMs,
            });
          }
        } catch {
          // CORS or canvas failure handled silently via fallback state
        } finally {
          if (!cancelled) setIsEnhancing(false);
        }
      };
      img.onerror = () => {
        if (!cancelled) setIsEnhancing(false);
      };
      img.src = evidence.objectUrl;
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [evidence.objectUrl, evidence.corsRestricted, enhParams]);

  const handleSaveCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evidence.name.replace(/\.[^.]+$/, '')}_${mode}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleSaveEnhancedCanvas = () => {
    const canvas = enhanceOutCanvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evidence.name.replace(/\.[^.]+$/, '')}_enhanced_${enhParams.preset}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const applyPreset = (id: Exclude<ForensicEnhancementPresetId, 'custom'>) => {
    setEnhParams(FORENSIC_ENHANCEMENT_PRESETS[id].params);
  };

  const updateEnhParam = <K extends keyof ForensicEnhancementParams>(
    key: K,
    value: ForensicEnhancementParams[K],
  ) => {
    setEnhParams((prev) => ({ ...prev, preset: 'custom', [key]: value }));
  };

  const buildPolyline = (bins: number[], maxVal: number) => {
    const width = 320;
    const height = 84;
    return bins
      .map((v, i) => {
        const x = (i / (bins.length - 1)) * width;
        const y = height - (v / Math.max(maxVal, 1)) * (height - 6);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <div className="space-y-6">
      {/* 1. Client-Side Image Enhancement & Clarification Tool (Unsharp Masking, Deconvolution Sharpening, Bilateral Noise Reduction) */}
      <section
        data-testid="forensics-enhancement-tool"
        className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              Client-Side Image Enhancement &amp; Clarification Tool
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Unsharp masking, Richardson-Lucy deconvolution sharpening, and edge-preserving bilateral noise reduction to clarify blurry text, distant faces, and vehicle license plates — 100% mathematical, zero AI hallucination
            </p>
          </div>
          {!evidence.corsRestricted && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => applyPreset('license_plate')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset
              </button>
              <button
                type="button"
                onClick={handleSaveEnhancedCanvas}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Save Enhanced PNG
              </button>
            </div>
          )}
        </div>

        {/* Target Presets: License Plates | Blurry Text | Distant Faces */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {(
            Object.entries(FORENSIC_ENHANCEMENT_PRESETS) as Array<
              [
                Exclude<ForensicEnhancementPresetId, 'custom'>,
                (typeof FORENSIC_ENHANCEMENT_PRESETS)['license_plate'],
              ]
            >
          ).map(([id, preset]) => {
            const active = enhParams.preset === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => applyPreset(id)}
                aria-pressed={active}
                className={`text-left p-3 rounded-md border transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-400 dark:border-sky-600'
                    : 'bg-slate-50/70 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {preset.label}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  {preset.targetNote}
                </p>
              </button>
            );
          })}
        </div>

        {evidence.corsRestricted ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
            Pixel enhancement requires local image access (remote host blocked CORS pixel reads).
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Optical Filter Sliders */}
            <div className="xl:col-span-5 space-y-3 p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 pb-2 border-b border-slate-200 dark:border-slate-800">
                Optical Filter Stack Controls
              </div>

              {/* 1. Unsharp Masking */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="enh-unsharp-amount" className="font-medium text-slate-700 dark:text-slate-300">
                    Unsharp Mask Strength
                  </label>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {enhParams.unsharpAmount.toFixed(2)}×
                  </span>
                </div>
                <input
                  id="enh-unsharp-amount"
                  type="range"
                  min={0}
                  max={2.4}
                  step={0.05}
                  value={enhParams.unsharpAmount}
                  onChange={(e) => updateEnhParam('unsharpAmount', Number(e.target.value))}
                  className="w-full accent-sky-700"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="enh-unsharp-radius" className="font-medium text-slate-700 dark:text-slate-300">
                    Unsharp Mask Radius
                  </label>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {enhParams.unsharpRadius.toFixed(1)} px
                  </span>
                </div>
                <input
                  id="enh-unsharp-radius"
                  type="range"
                  min={0.5}
                  max={2.5}
                  step={0.1}
                  value={enhParams.unsharpRadius}
                  onChange={(e) => updateEnhParam('unsharpRadius', Number(e.target.value))}
                  className="w-full accent-sky-700"
                />
              </div>

              {/* 2. Deconvolution Sharpening */}
              <div className="space-y-1 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="enh-deconv-iters" className="font-medium text-slate-700 dark:text-slate-300">
                    Deconvolution Sharpening Passes
                  </label>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {enhParams.deconvIterations} iters
                  </span>
                </div>
                <input
                  id="enh-deconv-iters"
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={enhParams.deconvIterations}
                  onChange={(e) => updateEnhParam('deconvIterations', Number(e.target.value))}
                  className="w-full accent-sky-700"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="enh-deconv-psf" className="font-medium text-slate-700 dark:text-slate-300">
                    Deconvolution Optical PSF Radius
                  </label>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {enhParams.deconvPsfRadius.toFixed(2)} σ
                  </span>
                </div>
                <input
                  id="enh-deconv-psf"
                  type="range"
                  min={0.6}
                  max={2.4}
                  step={0.05}
                  value={enhParams.deconvPsfRadius}
                  onChange={(e) => updateEnhParam('deconvPsfRadius', Number(e.target.value))}
                  className="w-full accent-sky-700"
                />
              </div>

              {/* 3. Edge-Preserving Noise Reduction */}
              <div className="space-y-1 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="enh-denoise-strength" className="font-medium text-slate-700 dark:text-slate-300">
                    Noise Reduction (Bilateral Denoise)
                  </label>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {Math.round(enhParams.denoiseStrength * 100)}%
                  </span>
                </div>
                <input
                  id="enh-denoise-strength"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={enhParams.denoiseStrength}
                  onChange={(e) => updateEnhParam('denoiseStrength', Number(e.target.value))}
                  className="w-full accent-sky-700"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="enh-local-contrast" className="font-medium text-slate-700 dark:text-slate-300">
                    Local Contrast Recovery
                  </label>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {Math.round(enhParams.localContrast * 100)}%
                  </span>
                </div>
                <input
                  id="enh-local-contrast"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={enhParams.localContrast}
                  onChange={(e) => updateEnhParam('localContrast', Number(e.target.value))}
                  className="w-full accent-sky-700"
                />
              </div>
            </div>

            {/* Split Before / After Live Preview Stage */}
            <div className="xl:col-span-7 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Enhancement preview mode"
                  className="inline-flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md"
                >
                  {(
                    [
                      { id: 'split', label: 'Split Compare' },
                      { id: 'enhanced', label: 'Enhanced' },
                      { id: 'original', label: 'Original' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setCompareMode(m.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        compareMode === m.id
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {acuityStats && (
                  <span
                    data-testid="forensics-acuity-readout"
                    className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums"
                  >
                    Edge Acuity: {acuityStats.before} →{' '}
                    <strong className="text-emerald-700 dark:text-emerald-400">
                      {acuityStats.after} ({acuityStats.gainPct >= 0 ? '+' : ''}
                      {acuityStats.gainPct}%)
                    </strong>{' '}
                    · {acuityStats.durationMs}ms
                  </span>
                )}
              </div>

              <div className="relative rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950 overflow-hidden flex items-center justify-center min-h-[280px]">
                <div className="relative inline-block max-w-full">
                  <canvas
                    ref={enhanceOutCanvasRef}
                    data-testid="forensics-enhanced-canvas"
                    className={`max-w-full max-h-[400px] block object-contain ${
                      compareMode === 'original' ? 'opacity-0' : 'opacity-100'
                    }`}
                  />
                  <canvas
                    ref={enhanceOrigCanvasRef}
                    className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                    style={{
                      clipPath:
                        compareMode === 'original'
                          ? 'inset(0 0 0 0)'
                          : compareMode === 'enhanced'
                            ? 'inset(0 100% 0 0)'
                            : `inset(0 ${100 - splitPct}% 0 0)`,
                    }}
                  />
                  {compareMode === 'split' && (
                    <div
                      aria-hidden="true"
                      className="absolute top-0 bottom-0 w-0.5 bg-amber-400 pointer-events-none"
                      style={{ left: `${splitPct}%` }}
                    />
                  )}
                  <span className="absolute top-2 left-2 px-1.5 py-0.5 text-[10px] font-mono bg-slate-950/75 text-slate-200 rounded">
                    Original
                  </span>
                  <span className="absolute top-2 right-2 px-1.5 py-0.5 text-[10px] font-mono bg-sky-900/85 text-sky-100 rounded">
                    Enhanced
                  </span>
                </div>

                {isEnhancing && (
                  <div className="absolute inset-0 bg-slate-950/55 flex items-center justify-center text-xs font-mono text-white">
                    Applying bilateral denoise, deconvolution &amp; unsharp mask...
                  </div>
                )}
              </div>

              {compareMode === 'split' && (
                <div className="flex items-center gap-3 text-xs">
                  <label htmlFor="enh-split-slider" className="text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    Before / After Split
                  </label>
                  <input
                    id="enh-split-slider"
                    type="range"
                    min={5}
                    max={95}
                    value={splitPct}
                    onChange={(e) => setSplitPct(Number(e.target.value))}
                    className="flex-1 accent-sky-700"
                  />
                  <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums w-9 text-right">
                    {splitPct}%
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 2. Error Level Analysis, Noise Residual, LSB & Color Channels */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Visual Pixel Forensics Lab (ELA, Noise Residual &amp; LSB)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Client-side Error Level Analysis, high-pass noise residuals, LSB bit-plane inspection, and color histograms
            </p>
          </div>
          {!evidence.corsRestricted && (
            <button
              type="button"
              onClick={handleSaveCanvas}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              Save Rendered View
            </button>
          )}
        </div>

        {/* Mode Selector */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Forensic filter mode">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              aria-pressed={mode === m.id}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === m.id
                  ? 'bg-sky-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* ELA Quality, Tamper Threshold Sliders & Color-Coded Probability Mask Controls */}
        {mode === 'ela' && (
          <div
            data-testid="ela-tamper-controls"
            className="space-y-4 p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
          >
            {/* Mask Rendering Mode Switcher + Quantitative Verdict */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div
                role="group"
                aria-label="ELA tamper probability mask mode"
                className="inline-flex flex-wrap items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md"
              >
                {(
                  [
                    { id: 'overlay', label: 'Color Tamper Mask' },
                    { id: 'probability-mask', label: 'Pure Probability Heatmap' },
                    { id: 'standard', label: 'Classic ELA Diff' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`ela-mask-mode-${opt.id}`}
                    onClick={() => setElaMaskMode(opt.id)}
                    aria-pressed={elaMaskMode === opt.id}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      elaMaskMode === opt.id
                        ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {elaAnalysis && (
                <div
                  data-testid="ela-tamper-verdict"
                  className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums"
                >
                  <span
                    className={`px-2 py-0.5 rounded border font-semibold ${
                      elaAnalysis.overallTamperScore >= 65
                        ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300'
                        : elaAnalysis.overallTamperScore >= 36
                          ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                          : 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {elaAnalysis.verdict} · {elaAnalysis.overallTamperScore}%
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    Mean {elaAnalysis.meanDiff} · Peak {elaAnalysis.peakDiff}
                  </span>
                </div>
              )}
            </div>

            {/* Adjustable Quality & Threshold Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="ela-quality-slider"
                    className="font-medium text-slate-700 dark:text-slate-300"
                  >
                    JPEG Quality
                  </label>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {elaQuality}%
                  </span>
                </div>
                <input
                  id="ela-quality-slider"
                  type="range"
                  min={40}
                  max={98}
                  step={1}
                  value={elaQuality}
                  onChange={(e) => setElaQuality(Number(e.target.value))}
                  className="w-full accent-sky-700"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="ela-threshold-low-slider"
                    className="font-medium text-slate-700 dark:text-slate-300"
                  >
                    Tamper Threshold (Low)
                  </label>
                  <span
                    data-testid="ela-threshold-low-val"
                    className="font-mono text-slate-900 dark:text-slate-100 tabular-nums"
                  >
                    Δ {elaThresholdLow}
                  </span>
                </div>
                <input
                  id="ela-threshold-low-slider"
                  data-testid="ela-threshold-low-slider"
                  type="range"
                  min={2}
                  max={30}
                  step={1}
                  value={elaThresholdLow}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setElaThresholdLow(next);
                    if (elaThresholdHigh < next + 4) {
                      setElaThresholdHigh(next + 4);
                    }
                  }}
                  className="w-full accent-amber-600"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="ela-threshold-high-slider"
                    className="font-medium text-slate-700 dark:text-slate-300"
                  >
                    Critical Mask Ceiling
                  </label>
                  <span
                    data-testid="ela-threshold-high-val"
                    className="font-mono text-slate-900 dark:text-slate-100 tabular-nums"
                  >
                    Δ {elaThresholdHigh}
                  </span>
                </div>
                <input
                  id="ela-threshold-high-slider"
                  data-testid="ela-threshold-high-slider"
                  type="range"
                  min={10}
                  max={65}
                  step={1}
                  value={elaThresholdHigh}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setElaThresholdHigh(Math.max(elaThresholdLow + 4, next));
                  }}
                  className="w-full accent-rose-600"
                />
              </div>

              {elaMaskMode === 'standard' ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="ela-scale-slider"
                      className="font-medium text-slate-700 dark:text-slate-300"
                    >
                      Error Amplification
                    </label>
                    <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                      {elaScale}×
                    </span>
                  </div>
                  <input
                    id="ela-scale-slider"
                    type="range"
                    min={5}
                    max={40}
                    step={1}
                    value={elaScale}
                    onChange={(e) => setElaScale(Number(e.target.value))}
                    className="w-full accent-sky-700"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="ela-opacity-slider"
                      className="font-medium text-slate-700 dark:text-slate-300"
                    >
                      Mask Overlay Opacity
                    </label>
                    <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                      {Math.round(elaOverlayOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    id="ela-opacity-slider"
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.05}
                    value={elaOverlayOpacity}
                    onChange={(e) => setElaOverlayOpacity(Number(e.target.value))}
                    className="w-full accent-sky-700"
                  />
                </div>
              )}
            </div>

            {/* Color-Coded Tamper Probability Legend & Pixel Distribution Bar */}
            {elaAnalysis && (
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="h-2 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
                  <div
                    style={{ width: `${elaAnalysis.lowPct}%` }}
                    className="bg-slate-500/70 transition-all"
                    title={`Baseline / Low: ${elaAnalysis.lowPct}%`}
                  />
                  <div
                    style={{ width: `${elaAnalysis.moderatePct}%` }}
                    className="bg-cyan-500 transition-all"
                    title={`Moderate: ${elaAnalysis.moderatePct}%`}
                  />
                  <div
                    style={{ width: `${elaAnalysis.elevatedPct}%` }}
                    className="bg-amber-500 transition-all"
                    title={`Elevated: ${elaAnalysis.elevatedPct}%`}
                  />
                  <div
                    style={{ width: `${elaAnalysis.criticalPct}%` }}
                    className="bg-rose-600 transition-all"
                    title={`Critical Tamper Hotspot: ${elaAnalysis.criticalPct}%`}
                  />
                </div>

                <div
                  data-testid="ela-probability-breakdown"
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-slate-500 inline-block" />
                    Baseline (&lt;Δ{elaAnalysis.thresholdLow}):{' '}
                    <strong className="text-slate-900 dark:text-slate-100">{elaAnalysis.lowPct}%</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-cyan-500 inline-block" />
                    Moderate:{' '}
                    <strong className="text-sky-700 dark:text-sky-400">{elaAnalysis.moderatePct}%</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
                    Elevated:{' '}
                    <strong className="text-amber-700 dark:text-amber-400">{elaAnalysis.elevatedPct}%</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-600 inline-block" />
                    Critical (≥Δ{elaAnalysis.thresholdHigh}):{' '}
                    <strong className="text-rose-700 dark:text-rose-400">{elaAnalysis.criticalPct}%</strong>
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          {activeModeMeta.desc}
        </p>

        {/* Forensic Canvas Stage */}
        {evidence.corsRestricted || renderError ? (
          <div className="p-8 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Pixel-level canvas analysis unavailable for this remote URL
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {renderError ??
                'The remote host does not send CORS headers permitting browser pixel reads. Download the image locally and upload it in the left rail to unlock ELA, Noise Residual, and LSB Bit-Plane inspection.'}
            </p>
          </div>
        ) : (
          <div className="relative rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950 overflow-hidden flex items-center justify-center min-h-[300px]">
            <canvas
              ref={canvasRef}
              data-testid="forensics-canvas"
              data-mode={mode}
              className="max-w-full max-h-[460px] object-contain block"
            />
            <TacticalScanlineOverlay
              active={isProcessing || isEnhancing}
              testId="forensics-tactical-scanline"
              label={isProcessing ? `COMPUTING ${activeModeMeta.label}` : 'OPTICAL CLARITY SWEEP'}
            />
            {isProcessing && (
              <div className="absolute inset-0 bg-slate-950/35 flex items-center justify-center text-xs font-mono text-white">
                Computing {activeModeMeta.label}...
              </div>
            )}
          </div>
        )}
      </section>

      {/* RGB + Luminance Histogram & Binary Container Structure */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-baseline justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              RGB &amp; Luminance Histogram
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              64 tonal bins
            </span>
          </div>
          {histogram ? (
            <div className="space-y-2">
              <svg
                viewBox="0 0 320 88"
                className="w-full h-28 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded"
                role="img"
                aria-label="RGB and luminance tonal distribution histogram"
              >
                <polyline
                  fill="none"
                  stroke="#94a3b8"
                  strokeWidth="1.4"
                  points={buildPolyline(histogram.luma, histogram.maxVal)}
                />
                <polyline
                  fill="none"
                  stroke="#dc2626"
                  strokeWidth="1.2"
                  strokeOpacity="0.85"
                  points={buildPolyline(histogram.r, histogram.maxVal)}
                />
                <polyline
                  fill="none"
                  stroke="#16a34a"
                  strokeWidth="1.2"
                  strokeOpacity="0.85"
                  points={buildPolyline(histogram.g, histogram.maxVal)}
                />
                <polyline
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth="1.2"
                  strokeOpacity="0.85"
                  points={buildPolyline(histogram.b, histogram.maxVal)}
                />
              </svg>
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span>0 (Shadows)</span>
                <span>Red · Green · Blue · Luma</span>
                <span>255 (Highlights)</span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
              Histogram unavailable for CORS-restricted URLs.
            </p>
          )}
        </section>

        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-baseline justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Container &amp; Provenance Signals
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {evidence.metadata.structure.format}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">EXIF Segment</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {evidence.metadata.structure.hasExif ? 'Present' : 'Absent / Stripped'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">XMP / IPTC</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {evidence.metadata.structure.hasXmp ? 'XMP' : 'No XMP'} ·{' '}
                {evidence.metadata.structure.hasIptc ? 'IPTC' : 'No IPTC'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">C2PA / Content Credentials</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {evidence.metadata.structure.hasC2pa ? 'Detected' : 'Not Detected'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Trailing Bytes After EOF</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {evidence.metadata.structure.trailingBytes.toLocaleString()} bytes
              </dd>
            </div>
            <div className="col-span-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <dt className="text-slate-500 dark:text-slate-400">Filename Platform Heuristic</dt>
              <dd className="text-slate-800 dark:text-slate-200 mt-0.5 leading-relaxed">
                <strong className="font-semibold">{evidence.filenameHeuristic.likelyOrigin}</strong> —{' '}
                {evidence.filenameHeuristic.notes}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
