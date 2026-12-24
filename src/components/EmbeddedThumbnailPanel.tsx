import { useMemo, useState } from 'react';
import { Binary, Check, Copy, Download, Eye, Layers, SplitSquareHorizontal } from 'lucide-react';
import type { EvidenceItem } from '../types/osint';
import { computeHexHammingDistance } from '../utils/hashing';

interface EmbeddedThumbnailPanelProps {
  evidence: EvidenceItem;
  onInspectOffsetInHex: (offset: number) => void;
}

type CompareMode = 'side-by-side' | 'wipe' | 'blend';

export function EmbeddedThumbnailPanel({
  evidence,
  onInspectOffsetInHex,
}: EmbeddedThumbnailPanelProps) {
  const thumb = evidence.metadata.embeddedThumbnail;
  const [mode, setMode] = useState<CompareMode>('side-by-side');
  const [wipePercent, setWipePercent] = useState<number>(50);
  const [blendOpacity, setBlendOpacity] = useState<number>(55);
  const [copiedMd5, setCopiedMd5] = useState(false);

  const comparison = useMemo(() => {
    if (!thumb) return null;
    const mainW = evidence.width || evidence.metadata.structure.width || 0;
    const mainH = evidence.height || evidence.metadata.structure.height || 0;
    const thumbW = thumb.width ?? 0;
    const thumbH = thumb.height ?? 0;

    let ratioDeltaPct: number | null = null;
    if (mainW > 0 && mainH > 0 && thumbW > 0 && thumbH > 0) {
      const mainRatio = mainW / mainH;
      const thumbRatio = thumbW / thumbH;
      ratioDeltaPct = Number(
        ((Math.abs(mainRatio - thumbRatio) / Math.max(mainRatio, thumbRatio)) * 100).toFixed(1),
      );
    }

    const dHashDist =
      thumb.dHash && evidence.hashes.dHash
        ? computeHexHammingDistance(thumb.dHash, evidence.hashes.dHash)
        : null;
    const aHashDist =
      thumb.aHash && evidence.hashes.aHash
        ? computeHexHammingDistance(thumb.aHash, evidence.hashes.aHash)
        : null;
    const bestPerceptualDist =
      aHashDist !== null && dHashDist !== null
        ? Math.min(aHashDist, dHashDist)
        : aHashDist ?? dHashDist;

    let verdict = 'Embedded preview extracted — inspect visually for cropped edges or altered subjects.';
    let severity: 'ok' | 'caution' | 'alert' = 'ok';
    if (ratioDeltaPct !== null && ratioDeltaPct > 8) {
      verdict = `Aspect ratio diverges by ${ratioDeltaPct}% — main image was likely cropped after camera capture.`;
      severity = 'alert';
    } else if (bestPerceptualDist !== null && bestPerceptualDist > 16) {
      verdict = `High perceptual divergence (${bestPerceptualDist}/64 bits) — thumbnail may preserve pre-edit content.`;
      severity = 'alert';
    } else if (bestPerceptualDist !== null && bestPerceptualDist > 8) {
      verdict = `Moderate visual delta (${bestPerceptualDist}/64 bits) — possible tonal grading, minor crop, or localized edit.`;
      severity = 'caution';
    } else if (bestPerceptualDist !== null) {
      verdict = `Consistent framing (perceptual Δ ${bestPerceptualDist}/64 bits) — camera preview aligns closely with main image.`;
      severity = 'ok';
    }

    return {
      mainW,
      mainH,
      thumbW,
      thumbH,
      ratioDeltaPct,
      dHashDist,
      aHashDist,
      bestPerceptualDist,
      verdict,
      severity,
    };
  }, [
    thumb,
    evidence.width,
    evidence.height,
    evidence.metadata.structure,
    evidence.hashes.aHash,
    evidence.hashes.dHash,
  ]);

  const handleDownloadThumb = () => {
    if (!thumb) return;
    const a = document.createElement('a');
    a.href = thumb.dataUrl;
    a.download = `${evidence.name.replace(/\.[^.]+$/, '')}_exif_thumbnail.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleCopyMd5 = async () => {
    if (!thumb) return;
    try {
      await navigator.clipboard.writeText(thumb.md5);
      setCopiedMd5(true);
      setTimeout(() => setCopiedMd5(false), 1600);
    } catch {
      // ignore
    }
  };

  if (!thumb || !comparison) {
    return (
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Embedded EXIF Thumbnail Extraction
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No IFD1, IFD0, ExifIFD, or XMP preview thumbnail was found in this file (messengers and social platforms strip embedded previews on upload).
          </p>
        </div>
        <button
          type="button"
          onClick={() => onInspectOffsetInHex(0)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          <Binary className="w-3.5 h-3.5" aria-hidden="true" />
          Inspect Raw Hex
        </button>
      </section>
    );
  }

  const verdictStyle =
    comparison.severity === 'alert'
      ? 'text-rose-700 dark:text-rose-400'
      : comparison.severity === 'caution'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-emerald-700 dark:text-emerald-400';

  return (
    <section
      id="embedded-thumbnail-panel"
      className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Embedded EXIF Thumbnail Comparison
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Compare the original low-res camera preview carved from{' '}
            <span className="font-mono text-slate-700 dark:text-slate-300">{thumb.source}</span>{' '}
            against the main ingested image to uncover crops, edits, or redacted regions.
          </p>
        </div>

        {/* Comparison View Mode Switcher */}
        <div
          role="group"
          aria-label="Thumbnail comparison mode"
          className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start shrink-0"
        >
          <button
            type="button"
            onClick={() => setMode('side-by-side')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'side-by-side'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <SplitSquareHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            Side-by-Side
          </button>
          <button
            type="button"
            onClick={() => setMode('wipe')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'wipe'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            Overlay Wipe
          </button>
          <button
            type="button"
            onClick={() => setMode('blend')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'blend'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            Opacity Blend
          </button>
        </div>
      </div>

      {/* Verdict & Unboxed Forensic Readout */}
      <div className="space-y-1.5">
        <div className={`text-xs font-medium ${verdictStyle}`}>
          {comparison.severity === 'alert'
            ? '▲ '
            : comparison.severity === 'caution'
              ? '◆ '
              : '● '}
          {comparison.verdict}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
          <span>
            Source: <strong className="text-slate-900 dark:text-slate-100">{thumb.source}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Offset:{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              0x{thumb.byteOffset.toString(16).toUpperCase().padStart(6, '0')}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Size:{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {(thumb.byteLength / 1024).toFixed(1)} KB
            </strong>
          </span>
          {comparison.thumbW > 0 && comparison.thumbH > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Preview:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {comparison.thumbW}×{comparison.thumbH}
                </strong>{' '}
                vs Main{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {comparison.mainW}×{comparison.mainH}
                </strong>
              </span>
            </>
          )}
          {comparison.ratioDeltaPct !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Aspect Δ:{' '}
                <strong
                  className={
                    comparison.ratioDeltaPct > 8
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }
                >
                  {comparison.ratioDeltaPct}%
                </strong>
              </span>
            </>
          )}
          {comparison.bestPerceptualDist !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Perceptual Δ:{' '}
                <strong
                  className={
                    comparison.bestPerceptualDist > 16
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }
                >
                  {comparison.bestPerceptualDist}/64 bits
                </strong>
              </span>
            </>
          )}
        </div>
      </div>

      {/* Visual Comparison Stage */}
      {mode === 'side-by-side' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <figure className="space-y-2">
            <div className="bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden flex items-center justify-center min-h-[200px] max-h-64 p-2">
              <img
                src={thumb.dataUrl}
                alt={`Embedded ${thumb.source} camera thumbnail`}
                className="max-h-60 w-auto object-contain rounded-sm"
              />
            </div>
            <figcaption className="flex items-center justify-between text-[11px] font-mono text-slate-600 dark:text-slate-400">
              <span>Embedded {thumb.source} Preview</span>
              <span>
                {comparison.thumbW && comparison.thumbH
                  ? `${comparison.thumbW} × ${comparison.thumbH}`
                  : `${thumb.byteLength.toLocaleString()} B`}
              </span>
            </figcaption>
          </figure>

          <figure className="space-y-2">
            <div className="bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden flex items-center justify-center min-h-[200px] max-h-64 p-2">
              <img
                src={evidence.objectUrl}
                alt={`Main ingested image ${evidence.name}`}
                className="max-h-60 w-auto object-contain rounded-sm"
              />
            </div>
            <figcaption className="flex items-center justify-between text-[11px] font-mono text-slate-600 dark:text-slate-400">
              <span>Main Ingested Image</span>
              <span>
                {comparison.mainW && comparison.mainH
                  ? `${comparison.mainW} × ${comparison.mainH}`
                  : evidence.metadata.structure.format}
              </span>
            </figcaption>
          </figure>
        </div>
      )}

      {mode === 'wipe' && (
        <div className="space-y-3">
          <div className="relative bg-slate-950 border border-slate-800 rounded-md overflow-hidden flex items-center justify-center h-72 select-none">
            <img
              src={evidence.objectUrl}
              alt="Main ingested image (right side)"
              className="w-full h-full object-contain"
            />
            <div
              className="absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - wipePercent}% 0 0)` }}
            >
              <img
                src={thumb.dataUrl}
                alt="Embedded EXIF thumbnail (left side)"
                className="w-full h-full object-contain"
              />
            </div>
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-sky-400 pointer-events-none"
              style={{ left: `${wipePercent}%` }}
            />
            <span className="absolute top-2 left-2 px-2 py-0.5 text-[11px] font-mono bg-slate-950/80 text-emerald-300 rounded">
              EXIF Thumbnail ({wipePercent}%)
            </span>
            <span className="absolute top-2 right-2 px-2 py-0.5 text-[11px] font-mono bg-slate-950/80 text-sky-300 rounded">
              Main Image
            </span>
          </div>

          <div className="flex items-center gap-3">
            <label
              htmlFor="thumb-wipe-slider"
              className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
            >
              Wipe Split
            </label>
            <input
              id="thumb-wipe-slider"
              type="range"
              min={0}
              max={100}
              value={wipePercent}
              onChange={(e) => setWipePercent(Number(e.target.value))}
              className="flex-1 accent-sky-600 cursor-pointer"
            />
            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 w-10 text-right">
              {wipePercent}%
            </span>
          </div>
        </div>
      )}

      {mode === 'blend' && (
        <div className="space-y-3">
          <div className="relative bg-slate-950 border border-slate-800 rounded-md overflow-hidden flex items-center justify-center h-72 select-none">
            <img
              src={evidence.objectUrl}
              alt="Main ingested image base layer"
              className="w-full h-full object-contain"
            />
            <img
              src={thumb.dataUrl}
              alt="Embedded EXIF thumbnail overlay"
              style={{ opacity: blendOpacity / 100 }}
              className="absolute inset-0 w-full h-full object-contain"
            />
            <span className="absolute top-2 left-2 px-2 py-0.5 text-[11px] font-mono bg-slate-950/80 text-emerald-300 rounded">
              Thumbnail Opacity: {blendOpacity}%
            </span>
          </div>

          <div className="flex items-center gap-3">
            <label
              htmlFor="thumb-opacity-slider"
              className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
            >
              Preview Opacity
            </label>
            <input
              id="thumb-opacity-slider"
              type="range"
              min={0}
              max={100}
              value={blendOpacity}
              onChange={(e) => setBlendOpacity(Number(e.target.value))}
              className="flex-1 accent-sky-600 cursor-pointer"
            />
            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 w-10 text-right">
              {blendOpacity}%
            </span>
          </div>
        </div>
      )}

      {/* Footer Actions & Thumbnail MD5 */}
      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-mono text-slate-600 dark:text-slate-400 min-w-0">
          <span className="truncate">
            Thumb MD5:{' '}
            <strong className="text-slate-900 dark:text-slate-200">{thumb.md5}</strong>
          </span>
          <button
            type="button"
            onClick={handleCopyMd5}
            aria-label="Copy embedded thumbnail MD5 digest"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded cursor-pointer whitespace-nowrap shrink-0"
          >
            {copiedMd5 ? (
              <>
                <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" aria-hidden="true" />
                Copy
              </>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onInspectOffsetInHex(thumb.byteOffset)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Binary className="w-3.5 h-3.5" aria-hidden="true" />
            Inspect in Raw Hex Dump
          </button>
          <button
            type="button"
            onClick={handleDownloadThumb}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download Thumbnail
          </button>
        </div>
      </div>
    </section>
  );
}
