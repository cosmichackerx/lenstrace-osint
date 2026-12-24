import React, { useRef, useState } from 'react';
import {
  Crop,
  Download,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  QrCode,
  ScanLine,
  ScanText,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { EvidenceItem, RoiRect, SampleCaseDefinition } from '../types/osint';
import { SAMPLE_CASES } from '../utils/sampleCases';
import { TacticalScanlineOverlay } from './TacticalScanlineOverlay';

interface EvidenceSidebarProps {
  evidence: EvidenceItem | null;
  queue: EvidenceItem[];
  onSelectEvidence: (id: string) => void;
  onRemoveEvidence: (id: string) => void;
  isLoading: boolean;
  isExtractingOcr: boolean;
  isForensicScanning?: boolean;
  errorMsg: string | null;
  roi: RoiRect | null;
  onChangeRoi: (roi: RoiRect | null) => void;
  onUploadFiles: (files: File[]) => void;
  onLoadRemoteUrl: (url: string) => void;
  onLoadSampleCase: (sample: SampleCaseDefinition) => void;
  onLoadAllSamples: () => void;
  onRunVisionOcr: () => void;
  onDownloadScrubbed: () => void;
  onDownloadCrop: () => void;
  onCopyCropToClipboard: () => Promise<boolean>;
  notes: string;
  onChangeNotes: (notes: string) => void;
  checkedCount: number;
  leadCount: number;
}

export function EvidenceSidebar({
  evidence,
  queue,
  onSelectEvidence,
  onRemoveEvidence,
  isLoading,
  isExtractingOcr,
  isForensicScanning = false,
  errorMsg,
  roi,
  onChangeRoi,
  onUploadFiles,
  onLoadRemoteUrl,
  onLoadSampleCase,
  onLoadAllSamples,
  onRunVisionOcr,
  onDownloadScrubbed,
  onDownloadCrop,
  onCopyCropToClipboard,
  notes,
  onChangeNotes,
  checkedCount,
  leadCount,
}: EvidenceSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [cropMode, setCropMode] = useState(false);
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [scanOverlayManual, setScanOverlayManual] = useState(false);

  const isScanlineActive =
    Boolean(evidence) && (isLoading || isExtractingOcr || isForensicScanning || scanOverlayManual);
  const detectedCodeBoxes = (evidence?.codeScan?.items ?? []).filter((c) => Boolean(c.box));
  const detectedCodeTotal = evidence?.codeScan?.items.length ?? 0;

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) {
      setImgFailed(false);
      onUploadFiles(files);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const files = Array.from(e.dataTransfer.files ?? []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) {
      setImgFailed(false);
      onUploadFiles(files);
    }
  };

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setUrlError('Enter a direct http:// or https:// image URL.');
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setUrlError('URL must start with http:// or https://.');
        return;
      }
      setUrlError(null);
      setImgFailed(false);
      onLoadRemoteUrl(parsed.toString());
    } catch {
      setUrlError('Invalid URL format. Include https:// and full image path.');
    }
  };

  const pointerToNorm = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = pointerToNorm(e);
    setDragOrigin(pt);
    onChangeRoi({ x: pt.x, y: pt.y, width: 0.01, height: 0.01 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropMode || !dragOrigin) return;
    const pt = pointerToNorm(e);
    const x = Math.min(dragOrigin.x, pt.x);
    const y = Math.min(dragOrigin.y, pt.y);
    const width = Math.abs(pt.x - dragOrigin.x);
    const height = Math.abs(pt.y - dragOrigin.y);
    onChangeRoi({ x, y, width, height });
  };

  const handlePointerUp = () => {
    if (!cropMode) return;
    setDragOrigin(null);
    if (roi && (roi.width < 0.03 || roi.height < 0.03)) {
      onChangeRoi(null);
    }
  };

  const handleCopyCrop = async () => {
    const ok = await onCopyCropToClipboard();
    setCopyFeedback(ok ? 'Copied image to clipboard' : 'Clipboard unavailable — use Download');
    setTimeout(() => setCopyFeedback(null), 2400);
  };

  return (
    <aside className="surface-card w-full lg:w-[348px] shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 self-start">
      {/* Section 1: Active Evidence Preview & ROI Cropper */}
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Evidence Canvas
          </h2>
          {evidence && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="toggle-canvas-scanline-btn"
                onClick={() => setScanOverlayManual((prev) => !prev)}
                aria-pressed={isScanlineActive}
                title="Toggle tactical scanline HUD sweep over the inspection canvas (auto-activates during analysis)"
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isScanlineActive
                    ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-500 text-sky-800 dark:text-sky-300'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <ScanLine className="w-3.5 h-3.5" aria-hidden="true" />
                Scan
              </button>
              <button
                type="button"
                onClick={() => {
                  setCropMode((prev) => {
                    const next = !prev;
                    if (!next) onChangeRoi(null);
                    return next;
                  });
                }}
                aria-pressed={cropMode}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  cropMode
                    ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-600 text-sky-800 dark:text-sky-300'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Crop className="w-3.5 h-3.5" aria-hidden="true" />
                {cropMode ? 'Exit Crop' : 'ROI Crop'}
              </button>
            </div>
          )}
        </div>

        {evidence ? (
          <>
            <div
              ref={stageRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className={`relative overflow-hidden rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 select-none ${
                cropMode ? 'cursor-crosshair touch-none' : ''
              }`}
            >
              {!imgFailed && evidence.objectUrl ? (
                <img
                  src={evidence.objectUrl}
                  alt={`Evidence item ${evidence.name}`}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  draggable={false}
                  className="w-full aspect-[4/3] object-contain bg-slate-900/5 dark:bg-slate-950 block"
                />
              ) : (
                <div className="w-full aspect-[4/3] flex flex-col items-center justify-center p-4 text-center bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                  <ImageIcon className="w-8 h-8 text-slate-400 mb-2" aria-hidden="true" />
                  <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate max-w-full">
                    {evidence.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Preview blocked by remote host CORS; direct URL pivots remain active.
                  </p>
                </div>
              )}

              {roi && roi.width > 0.02 && roi.height > 0.02 && (
                <div
                  aria-label="Selected region of interest"
                  style={{
                    left: `${roi.x * 100}%`,
                    top: `${roi.y * 100}%`,
                    width: `${roi.width * 100}%`,
                    height: `${roi.height * 100}%`,
                  }}
                  className="absolute border-2 border-sky-500 bg-sky-500/15 pointer-events-none"
                />
              )}

              {/* Decoded QR / Barcode / Microtext Visual Bounding Boxes */}
              {detectedCodeBoxes.map((code) => (
                <div
                  key={code.id}
                  title={`${code.format}: ${code.rawValue}`}
                  style={{
                    left: `${code.box!.x * 100}%`,
                    top: `${code.box!.y * 100}%`,
                    width: `${code.box!.width * 100}%`,
                    height: `${code.box!.height * 100}%`,
                  }}
                  className="absolute border-2 border-emerald-400 bg-emerald-400/15 pointer-events-none rounded-[2px]"
                />
              ))}

              <TacticalScanlineOverlay
                active={isScanlineActive}
                compact
                label={
                  isExtractingOcr
                    ? 'OCR EXTRACTION SWEEP'
                    : isLoading
                      ? 'BINARY INGEST SCAN'
                      : isForensicScanning
                        ? 'FORENSIC ANALYSIS ACTIVE'
                        : 'TACTICAL SCANLINE HUD'
                }
              />
            </div>

            {cropMode && (
              <div className="space-y-2 pt-1">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Drag across a sign, logo, face, or landmark to isolate a crop for Yandex, Google Lens, or PimEyes.
                </p>
                {roi && roi.width > 0.02 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onDownloadCrop}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-sky-700 text-white hover:bg-sky-800 rounded transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      Download Crop
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyCrop}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded transition-colors cursor-pointer"
                    >
                      Copy Crop
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeRoi(null)}
                      aria-label="Clear selected region"
                      className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      Clear
                    </button>
                  </div>
                )}
                {copyFeedback && (
                  <p className="text-xs font-medium text-sky-800 dark:text-sky-400">{copyFeedback}</p>
                )}
              </div>
            )}

            {/* Unboxed Metadata Summary */}
            <div className="space-y-1 pt-1">
              <p
                className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
                title={evidence.name}
              >
                {evidence.name}
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                <span>{evidence.metadata.structure.format}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {evidence.width > 0 ? `${evidence.width} × ${evidence.height}` : 'Remote URL'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {evidence.byteLength > 0
                    ? `${(evidence.byteLength / 1024).toFixed(1)} KB`
                    : 'CORS-only'}
                </span>
              </div>
              <div className="flex items-center gap-x-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums pt-0.5">
                <span>{checkedCount} pivots checked</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    leadCount > 0 ? 'text-emerald-700 dark:text-emerald-400 font-medium' : ''
                  }
                >
                  {leadCount} leads marked
                </span>
                {detectedCodeTotal > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      data-testid="sidebar-detected-codes-count"
                      className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400 font-medium"
                    >
                      <QrCode className="w-3 h-3" aria-hidden="true" />
                      {detectedCodeTotal} code{detectedCodeTotal === 1 ? '' : 's'}
                    </span>
                  </>
                )}
              </div>
            </div>

            {!evidence.corsRestricted && (
              <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={onRunVisionOcr}
                  disabled={isExtractingOcr}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isExtractingOcr ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Extracting Visible Text...
                    </>
                  ) : (
                    <>
                      <ScanText className="w-3.5 h-3.5" aria-hidden="true" />
                      Extract Visible Text (OCR)
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onDownloadScrubbed}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  Download EXIF-Scrubbed Copy
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="aspect-[4/3] rounded-md border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4 text-center">
            <ImageIcon className="w-7 h-7 text-slate-400 mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              No evidence loaded
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Upload one or more files, paste from clipboard (Ctrl+V), enter an image URL, or pick a sample case below.
            </p>
          </div>
        )}
      </div>

      {/* Section 2: Active Batch Queue Switcher */}
      {queue.length > 0 && (
        <div className="p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Batch Queue ({queue.length})
            </h3>
            <button
              type="button"
              onClick={onLoadAllSamples}
              disabled={isLoading}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              <Layers className="w-3 h-3" aria-hidden="true" />
              Load All 3
            </button>
          </div>
          <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
            {queue.map((item) => {
              const isSelected = evidence?.id === item.id;
              return (
                <div
                  key={item.id}
                  className={`flex items-center gap-2 p-1.5 rounded-md border transition-colors ${
                    isSelected
                      ? 'bg-sky-50/80 dark:bg-sky-950/50 border-sky-400 dark:border-sky-600'
                      : 'bg-slate-50/60 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setImgFailed(false);
                      onSelectEvidence(item.id);
                    }}
                    className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="w-8 h-8 rounded overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0">
                      {item.objectUrl ? (
                        <img
                          src={item.objectUrl}
                          alt={item.name}
                          className="w-full h-full object-cover block"
                        />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.name}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {item.metadata.gps ? 'GPS' : 'No GPS'} ·{' '}
                        {item.metadata.dateTimeOriginal?.slice(0, 10) ||
                          item.filenameHeuristic.extractedDate ||
                          'Undated'}
                      </div>
                    </div>
                  </button>
                  {queue.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onRemoveEvidence(item.id)}
                      aria-label={`Remove ${item.name}`}
                      className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Section 3: Evidence Intake (Multi-File Local Upload + URL) */}
      <div className="p-4 space-y-3">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Ingest Evidence (Single or Batch)
        </h3>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={handleDrop}
          className={`rounded-md border border-dashed p-3 text-center transition-colors ${
            isDraggingFile
              ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/50'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-slate-50 dark:hover:bg-slate-900'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleFilePick}
            aria-label="Upload one or more image files for OSINT investigation"
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500 rounded-md transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
            {isLoading ? 'Analyzing photos...' : 'Upload Photo(s) to Queue'}
          </button>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
            Select multiple files, drag &amp; drop, or Ctrl+V
          </p>
        </div>

        <form onSubmit={handleUrlSubmit} className="space-y-1.5" noValidate>
          <label
            htmlFor="remote-image-url-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Investigate by Direct Image URL
          </label>
          <div className="flex gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Link2
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="remote-image-url-input"
                type="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder="https://example.com/photo.jpg"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-sky-600"
              />
            </div>
            <button
              type="submit"
              disabled={isLoading}
              className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-sky-700 hover:bg-slate-800 dark:hover:bg-sky-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Load URL
            </button>
          </div>
          {urlError && (
            <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
              {urlError}
            </p>
          )}
          {errorMsg && (
            <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
              {errorMsg}
            </p>
          )}
        </form>
      </div>

      {/* Section 4: Curated Sample Cases */}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Sample Forensic Cases
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Real binary EXIF</span>
        </div>
        <div className="space-y-1.5">
          {SAMPLE_CASES.map((sample) => {
            const isCurrent = evidence?.name === sample.fileName;
            return (
              <button
                key={sample.id}
                type="button"
                onClick={() => {
                  setImgFailed(false);
                  onLoadSampleCase(sample);
                }}
                className={`w-full text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${
                  isCurrent
                    ? 'bg-sky-50/70 dark:bg-sky-950/50 border-sky-300 dark:border-sky-700 text-slate-900 dark:text-slate-100'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                }`}
              >
                <div className="text-xs font-semibold leading-snug">{sample.title}</div>
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {sample.fileName}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 5: Persistent Analyst Case Notes */}
      <div className="p-4 space-y-2">
        <label
          htmlFor="analyst-case-notes"
          className="block text-xs font-semibold text-slate-900 dark:text-slate-100"
        >
          Analyst Case Notes
        </label>
        <textarea
          id="analyst-case-notes"
          rows={3}
          value={notes}
          onChange={(e) => onChangeNotes(e.target.value)}
          placeholder="Log visual clues, signage translations, verified coordinates, or lead URLs..."
          className="w-full px-2.5 py-2 text-xs text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600 resize-y"
        />
      </div>
    </aside>
  );
}
