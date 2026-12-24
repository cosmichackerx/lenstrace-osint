import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Columns2,
  Copy,
  Crop,
  Download,
  FlipHorizontal2,
  Fingerprint,
  ScanSearch,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  DuplicateDetectionConfig,
  DuplicateMatchKind,
  EvidenceItem,
} from '../types/osint';
import {
  DEFAULT_DUPLICATE_CONFIG,
  detectBatchDuplicates,
  exportDuplicateReportCsv,
} from '../utils/duplicateDetector';
import { triggerFileDownload } from '../utils/reportExporter';

interface BatchDuplicateDetectorPanelProps {
  queue: EvidenceItem[];
  activeEvidenceId: string | null;
  isLoading: boolean;
  onSelectEvidence: (id: string) => void;
  onRemoveEvidence: (id: string) => void;
  onComparePairInDiff: (aId: string, bId: string) => void;
  onSynthesizeDuplicateAndCrop: () => void;
  onLoadAllSamples: () => void;
}

type KindFilter = 'all' | DuplicateMatchKind;

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getKindMeta(kind: DuplicateMatchKind): {
  label: string;
  textClass: string;
  symbol: string;
} {
  switch (kind) {
    case 'exact-crypto':
      return {
        label: 'Exact Cryptographic Duplicate',
        textClass: 'text-rose-700 dark:text-rose-400',
        symbol: '▲',
      };
    case 'near-duplicate':
      return {
        label: 'Perceptual Near-Duplicate',
        textClass: 'text-amber-700 dark:text-amber-400',
        symbol: '◆',
      };
    case 'cropped-match':
      return {
        label: 'Cropped Derivative',
        textClass: 'text-sky-700 dark:text-sky-400',
        symbol: '▣',
      };
    case 'mirrored-match':
      return {
        label: 'Mirrored / Flipped Match',
        textClass: 'text-violet-700 dark:text-violet-400',
        symbol: '⇄',
      };
  }
}

export function BatchDuplicateDetectorPanel({
  queue,
  activeEvidenceId,
  isLoading,
  onSelectEvidence,
  onRemoveEvidence,
  onComparePairInDiff,
  onSynthesizeDuplicateAndCrop,
  onLoadAllSamples,
}: BatchDuplicateDetectorPanelProps) {
  const [config, setConfig] = useState<DuplicateDetectionConfig>(DEFAULT_DUPLICATE_CONFIG);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');

  const report = useMemo(
    () => detectBatchDuplicates(queue, config),
    [queue, config],
  );

  const itemById = useMemo(
    () => new Map(queue.map((item) => [item.id, item])),
    [queue],
  );

  const filteredPairs = useMemo(() => {
    if (kindFilter === 'all') return report.pairs;
    return report.pairs.filter((p) => p.kind === kindFilter);
  }, [report.pairs, kindFilter]);

  // Identify exact cryptographic duplicate IDs that are safe to prune (keeping each cluster's primary original)
  const removableExactDuplicateIds = useMemo(() => {
    const toRemove = new Set<string>();
    for (const pair of report.pairs) {
      if (pair.kind !== 'exact-crypto') continue;
      const keepId = pair.likelyParentId ?? pair.evidenceAId;
      const dropId = pair.evidenceAId === keepId ? pair.evidenceBId : pair.evidenceAId;
      toRemove.add(dropId);
    }
    return Array.from(toRemove);
  }, [report.pairs]);

  const handleRemoveExactCopies = () => {
    for (const id of removableExactDuplicateIds) {
      onRemoveEvidence(id);
    }
  };

  const handleExportCsv = () => {
    const csv = exportDuplicateReportCsv(report);
    triggerFileDownload(
      csv,
      `lenstrace_duplicate_audit_${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8',
    );
  };

  return (
    <div data-testid="duplicate-detector-panel" className="space-y-6">
      {/* 1. Header, Controls & Summary */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Cryptographic &amp; Perceptual Duplicate Detector
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Scans every photo in the batch queue across SHA-256/SHA-1/MD5 digests, full-frame aHash/dHash, 12-region sub-crop dHash grids, horizontal flips, and embedded EXIF thumbnails.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSynthesizeDuplicateAndCrop}
              disabled={isLoading || queue.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              title="Creates a byte-identical copy and a 65% cropped re-encoded derivative of the active image and adds both to the batch queue"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Add Test Copy &amp; Crop
            </button>
            {removableExactDuplicateIds.length > 0 && (
              <button
                type="button"
                onClick={handleRemoveExactCopies}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Remove Exact Copies ({removableExactDuplicateIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={report.pairs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export Audit CSV
            </button>
          </div>
        </div>

        {/* Unboxed Summary Strip */}
        <div
          data-testid="duplicate-summary-strip"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums"
        >
          <span>
            <strong className="text-slate-900 dark:text-slate-100">{report.totalScanned}</strong> scanned
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-rose-700 dark:text-rose-400">{report.counts.exactCrypto}</strong> exact crypto
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-amber-700 dark:text-amber-400">{report.counts.nearDuplicate}</strong> near-duplicates
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-sky-700 dark:text-sky-400">{report.counts.cropped}</strong> cropped derivatives
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-violet-700 dark:text-violet-400">{report.counts.mirrored}</strong> mirrored
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-slate-900 dark:text-slate-100">{report.clusters.length}</strong>{' '}
            {report.clusters.length === 1 ? 'group' : 'groups'}
          </span>
        </div>

        {/* Sensitivity Sliders & Toggles */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="dup-perceptual-slider"
                className="font-medium text-slate-700 dark:text-slate-300"
              >
                Full-Frame dHash Max
              </label>
              <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                ≤ {config.perceptualMaxDistance}/64 bits
              </span>
            </div>
            <input
              id="dup-perceptual-slider"
              type="range"
              min={4}
              max={18}
              step={1}
              value={config.perceptualMaxDistance}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  perceptualMaxDistance: Number(e.target.value),
                }))
              }
              className="w-full accent-sky-700 cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="dup-crop-slider"
                className="font-medium text-slate-700 dark:text-slate-300"
              >
                Sub-Crop dHash Max
              </label>
              <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                ≤ {config.cropMaxDistance}/64 bits
              </span>
            </div>
            <input
              id="dup-crop-slider"
              type="range"
              min={4}
              max={14}
              step={1}
              value={config.cropMaxDistance}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  cropMaxDistance: Number(e.target.value),
                }))
              }
              className="w-full accent-sky-700 cursor-pointer"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer self-center">
            <input
              type="checkbox"
              checked={config.includeMirrored}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, includeMirrored: e.target.checked }))
              }
              className="rounded border-slate-300 dark:border-slate-700 text-sky-700 focus:ring-sky-600"
            />
            <span>Detect mirrored / flipped copies</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer self-center">
            <input
              type="checkbox"
              checked={config.includeThumbnailCrossCheck}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  includeThumbnailCrossCheck: e.target.checked,
                }))
              }
              className="rounded border-slate-300 dark:border-slate-700 text-sky-700 focus:ring-sky-600"
            />
            <span>Cross-check EXIF thumbnails</span>
          </label>
        </div>

        {/* Segmented Match Filter */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: `All (${report.pairs.length})` },
              { id: 'exact-crypto', label: `Exact Crypto (${report.counts.exactCrypto})` },
              { id: 'near-duplicate', label: `Near-Duplicate (${report.counts.nearDuplicate})` },
              { id: 'cropped-match', label: `Cropped (${report.counts.cropped})` },
              { id: 'mirrored-match', label: `Mirrored (${report.counts.mirrored})` },
            ] as Array<{ id: KindFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setKindFilter(tab.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                kindFilter === tab.id
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* 2. Empty / Clean States */}
      {queue.length < 2 ? (
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-8 text-center space-y-3">
          <ScanSearch className="w-7 h-7 mx-auto text-slate-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            At Least 2 Photos Needed to Run Duplicate Detection
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            Upload multiple images into the batch queue, load all 3 sample cases, or synthesize an exact copy &amp; cropped derivative from the active image to test SHA-256 and perceptual sub-crop matching.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {queue.length === 1 && (
              <button
                type="button"
                onClick={onSynthesizeDuplicateAndCrop}
                disabled={isLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Add Test Copy &amp; Crop
              </button>
            )}
            <button
              type="button"
              onClick={onLoadAllSamples}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md cursor-pointer"
            >
              Load All 3 Samples
            </button>
          </div>
        </section>
      ) : report.pairs.length === 0 ? (
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-8 text-center space-y-2.5">
          <CheckCircle2 className="w-7 h-7 mx-auto text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No Duplicates or Cropped Derivatives Flagged Across {queue.length} Photos
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
            All queued images have unique SHA-256/MD5 digests and distinct full-frame and sub-region perceptual hashes under the current thresholds. Upload re-compressed/cropped copies or click <strong>Add Test Copy &amp; Crop</strong> above to see exact and cropped flagging in action.
          </p>
        </section>
      ) : (
        <>
          {/* 3. Connected Duplicate Cluster Groups */}
          {report.clusters.length > 0 && (
            <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex items-baseline justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Duplicate &amp; Derivative Groups
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Linked photos grouped by cryptographic or perceptual overlap, ranking the highest-fidelity file as the primary original candidate.
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {report.flaggedPhotoIds.length} of {report.totalScanned} flagged
                </span>
              </div>

              <div className="space-y-4">
                {report.clusters.map((cluster, idx) => (
                  <div
                    key={cluster.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-md p-3.5 space-y-3 bg-slate-50/50 dark:bg-slate-950/50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Group {idx + 1} · {cluster.memberIds.length} linked images
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {cluster.exactCount > 0 ? `${cluster.exactCount} exact` : ''}
                        {cluster.exactCount > 0 && (cluster.perceptualCount > 0 || cluster.croppedCount > 0) ? ' · ' : ''}
                        {cluster.perceptualCount > 0 ? `${cluster.perceptualCount} near-dup` : ''}
                        {cluster.perceptualCount > 0 && cluster.croppedCount > 0 ? ' · ' : ''}
                        {cluster.croppedCount > 0 ? `${cluster.croppedCount} cropped` : ''}
                        {cluster.mirroredCount > 0 ? ` · ${cluster.mirroredCount} mirrored` : ''}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {cluster.memberIds.map((memberId) => {
                        const ev = itemById.get(memberId);
                        if (!ev) return null;
                        const isPrimary = memberId === cluster.primaryId;
                        const isActive = memberId === activeEvidenceId;
                        return (
                          <div
                            key={memberId}
                            className={`flex items-center gap-2.5 p-2 rounded border ${
                              isActive
                                ? 'border-sky-600 bg-sky-50/50 dark:bg-sky-950/40 dark:border-sky-500'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                            }`}
                          >
                            <div className="w-11 h-11 rounded overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0 border border-slate-200 dark:border-slate-700">
                              {ev.objectUrl && (
                                <img
                                  src={ev.objectUrl}
                                  alt={ev.name}
                                  className="w-full h-full object-cover block"
                                />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onSelectEvidence(ev.id)}
                                  className="text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-700 dark:hover:text-sky-400 truncate text-left cursor-pointer"
                                >
                                  {ev.name}
                                </button>
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                                {ev.width}×{ev.height} · {formatBytes(ev.byteLength)}
                              </div>
                              <div className="text-[11px] font-mono mt-0.5">
                                {isPrimary ? (
                                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                    Original Candidate
                                  </span>
                                ) : (
                                  <span className="text-amber-700 dark:text-amber-400">
                                    Derivative / Copy
                                  </span>
                                )}
                                {ev.metadata.structure.hasExif ? (
                                  <span className="text-slate-400"> · EXIF</span>
                                ) : (
                                  <span className="text-slate-400"> · No EXIF</span>
                                )}
                              </div>
                            </div>
                            {!isPrimary && queue.length > 1 && (
                              <button
                                type="button"
                                onClick={() => onRemoveEvidence(ev.id)}
                                aria-label={`Remove duplicate ${ev.name} from queue`}
                                title="Remove duplicate from queue"
                                className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 4. Pairwise Forensic Findings */}
          <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-baseline justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pairwise Hash Verification Findings
              </h3>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                Showing {filteredPairs.length} of {report.pairs.length} pairs
              </span>
            </div>

            {filteredPairs.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No matches in this filter category. Switch to <strong>All</strong> above to inspect every detected match.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredPairs.map((pair) => {
                  const evA = itemById.get(pair.evidenceAId);
                  const evB = itemById.get(pair.evidenceBId);
                  const meta = getKindMeta(pair.kind);

                  return (
                    <div
                      key={pair.id}
                      data-testid="duplicate-pair-row"
                      className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        {/* Side-by-side miniature pair preview */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          {[evA, evB].map((ev, i) => (
                            <button
                              key={ev?.id ?? i}
                              type="button"
                              onClick={() => ev && onSelectEvidence(ev.id)}
                              title={ev?.name}
                              className="w-14 h-14 rounded overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer shrink-0"
                            >
                              {ev?.objectUrl ? (
                                <img
                                  src={ev.objectUrl}
                                  alt={ev.name}
                                  className="w-full h-full object-cover block"
                                />
                              ) : null}
                            </button>
                          ))}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs font-mono">
                            <span className={`font-semibold ${meta.textClass}`}>
                              {meta.symbol} {meta.label}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                              {pair.similarityPct}% match
                            </span>
                            {pair.hammingDistance !== null && (
                              <>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                  ·
                                </span>
                                <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                                  Hamming {pair.hammingDistance}/64
                                </span>
                              </>
                            )}
                            {pair.matchedCryptographicAlgorithm && (
                              <>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
                                  <Fingerprint className="w-3 h-3" aria-hidden="true" />
                                  {pair.matchedCryptographicAlgorithm}
                                </span>
                              </>
                            )}
                            {pair.kind === 'cropped-match' && (
                              <>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400">
                                  <Crop className="w-3 h-3" aria-hidden="true" />
                                  {pair.matchedRegionLabel}
                                </span>
                              </>
                            )}
                            {pair.kind === 'mirrored-match' && (
                              <>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-400">
                                  <FlipHorizontal2 className="w-3 h-3" aria-hidden="true" />
                                  Horizontal Flip
                                </span>
                              </>
                            )}
                          </div>

                          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {pair.summary}
                          </h4>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {pair.detail}
                          </p>

                          {evA && evB && (
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              <span className="inline-flex items-center gap-1">
                                <Copy className="w-3 h-3" aria-hidden="true" />
                                A: {evA.name} (dHash {evA.hashes.dHash ?? 'n/a'})
                              </span>
                              <span>
                                B: {evB.name} (dHash {evB.hashes.dHash ?? 'n/a'})
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onComparePairInDiff(pair.evidenceAId, pair.evidenceBId)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Compare Side-by-Side
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
