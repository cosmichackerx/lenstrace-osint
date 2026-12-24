import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckSquare,
  Clock,
  Columns2,
  Download,
  Fingerprint,
  GitCompare,
  Layers,
  MapPin,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  DuplicateMatchKind,
  EvidenceItem,
  ExifDiffStatus,
  MetadataEntry,
  TimelineOverride,
} from '../types/osint';
import {
  buildNormalizedTimeline,
  exportTimelineCsv,
  formatOffsetMinutes,
  TIMEZONE_PRESETS,
} from '../utils/timeline';
import {
  computeBatchCorrelation,
  computeHaversineKm,
} from '../utils/batchCorrelation';
import {
  buildSideBySideExifDiff,
  exportExifDiffCsv,
} from '../utils/batchAnalytics';
import { detectBatchDuplicates } from '../utils/duplicateDetector';
import { extractBatchGeoPoints } from '../utils/batchGeoMap';
import { computeHexHammingDistance } from '../utils/hashing';
import { triggerFileDownload } from '../utils/reportExporter';
import { BatchAnalyticsPanel } from './BatchAnalyticsPanel';
import { BatchDuplicateDetectorPanel } from './BatchDuplicateDetectorPanel';
import { BatchGeoMapPanel } from './BatchGeoMapPanel';

export type BatchSubTab =
  | 'timeline'
  | 'analytics'
  | 'duplicates'
  | 'geomap'
  | 'correlation'
  | 'diff';

interface BatchTimelinePanelProps {
  queue: EvidenceItem[];
  activeEvidenceId: string | null;
  onSelectEvidence: (id: string) => void;
  onRemoveEvidence: (id: string) => void;
  onUploadFiles: (files: File[]) => void;
  onLoadAllSamples: () => void;
  onSynthesizeDuplicateAndCrop: () => void;
  onAddGeotaggedDemoCluster: () => void;
  isLoading: boolean;
  targetOffsetMinutes: number;
  onChangeTargetOffset: (offsetMinutes: number) => void;
  overrides: Record<string, TimelineOverride>;
  onUpdateOverride: (evidenceId: string, next: TimelineOverride | null) => void;
  requestedSubTab?: BatchSubTab | null;
  onConsumeRequestedSubTab?: () => void;
}

type DiffFilterMode = 'all' | ExifDiffStatus;

const OFFSET_OPTIONS = Array.from({ length: 53 }, (_, i) => (i - 24) * 30); // -12:00 to +14:00

export function BatchTimelinePanel({
  queue,
  activeEvidenceId,
  onSelectEvidence,
  onRemoveEvidence,
  onUploadFiles,
  onLoadAllSamples,
  onSynthesizeDuplicateAndCrop,
  onAddGeotaggedDemoCluster,
  isLoading,
  targetOffsetMinutes,
  onChangeTargetOffset,
  overrides,
  onUpdateOverride,
  requestedSubTab,
  onConsumeRequestedSubTab,
}: BatchTimelinePanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [subTab, setSubTab] = useState<BatchSubTab>(requestedSubTab ?? 'timeline');
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [diffFilter, setDiffFilter] = useState<DiffFilterMode>('all');
  const [diffGroup, setDiffGroup] = useState<MetadataEntry['group'] | 'ALL'>('ALL');
  const [diffSearch, setDiffSearch] = useState('');

  useEffect(() => {
    if (requestedSubTab) {
      setSubTab(requestedSubTab);
      onConsumeRequestedSubTab?.();
    }
  }, [requestedSubTab, onConsumeRequestedSubTab]);

  // Keep selectedCompareIds synced cleanly with the queue (auto-select first 2-4 items when available)
  useEffect(() => {
    setSelectedCompareIds((prev) => {
      const validIds = new Set(queue.map((q) => q.id));
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length >= 2) return kept;
      if (queue.length >= 2) return queue.slice(0, Math.min(4, queue.length)).map((q) => q.id);
      return queue.map((q) => q.id);
    });
  }, [queue]);

  const timelineEvents = useMemo(
    () => buildNormalizedTimeline(queue, targetOffsetMinutes, overrides),
    [queue, targetOffsetMinutes, overrides],
  );

  const datedEvents = useMemo(
    () => timelineEvents.filter((e) => e.normalizedUtcMs !== null),
    [timelineEvents],
  );

  const correlation = useMemo(() => computeBatchCorrelation(queue), [queue]);
  const duplicateSummary = useMemo(() => detectBatchDuplicates(queue), [queue]);
  const geoPoints = useMemo(() => extractBatchGeoPoints(queue, true), [queue]);

  const duplicateFlagByItemId = useMemo(() => {
    const map = new Map<string, DuplicateMatchKind>();
    const rank: Record<DuplicateMatchKind, number> = {
      'exact-crypto': 0,
      'near-duplicate': 1,
      'cropped-match': 2,
      'mirrored-match': 3,
    };
    for (const pair of duplicateSummary.pairs) {
      for (const id of [pair.evidenceAId, pair.evidenceBId]) {
        const existing = map.get(id);
        if (!existing || rank[pair.kind] < rank[existing]) {
          map.set(id, pair.kind);
        }
      }
    }
    return map;
  }, [duplicateSummary.pairs]);

  const targetPresetLabel = useMemo(() => {
    const preset = TIMEZONE_PRESETS.find((p) => p.offsetMinutes === targetOffsetMinutes);
    return preset ? preset.label : `UTC${formatOffsetMinutes(targetOffsetMinutes)}`;
  }, [targetOffsetMinutes]);

  const selectedCompareItems = useMemo(() => {
    const idSet = new Set(selectedCompareIds);
    const matched = queue.filter((q) => idSet.has(q.id));
    if (matched.length >= 2) return matched;
    return queue.slice(0, Math.min(2, queue.length));
  }, [queue, selectedCompareIds]);

  const exifDiff = useMemo(
    () => buildSideBySideExifDiff(selectedCompareItems),
    [selectedCompareItems],
  );

  const filteredDiffRows = useMemo(() => {
    const q = diffSearch.trim().toLowerCase();
    return exifDiff.rows.filter((row) => {
      if (diffFilter !== 'all' && row.status !== diffFilter) return false;
      if (diffGroup !== 'ALL' && row.group !== diffGroup) return false;
      if (q) {
        const hay = `${row.group} ${row.tag} ${row.values.filter(Boolean).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [exifDiff.rows, diffFilter, diffGroup, diffSearch]);

  const toggleCompareSelection = (id: string) => {
    setSelectedCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleMultiFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) onUploadFiles(files);
    e.target.value = '';
  };

  const handleExportCsv = () => {
    const csv = exportTimelineCsv(timelineEvents, targetPresetLabel);
    triggerFileDownload(
      csv,
      `lenstrace_timeline_${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8',
    );
  };

  const handleExportDiffCsv = () => {
    const csv = exportExifDiffCsv(exifDiff);
    triggerFileDownload(
      csv,
      `lenstrace_exif_diff_${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8',
    );
  };

  const openPairInDiff = (aId: string, bId: string) => {
    setSelectedCompareIds([aId, bId]);
    setSubTab('diff');
  };

  // Compute SVG timeline axis coordinates
  const axisMetrics = useMemo(() => {
    if (datedEvents.length === 0) return null;
    const minMs = datedEvents[0].normalizedUtcMs!;
    const maxMs = datedEvents[datedEvents.length - 1].normalizedUtcMs!;
    const span = Math.max(maxMs - minMs, 1);
    const padX = 68;
    const usableW = 760 - padX * 2;
    const points = datedEvents.map((ev, idx) => {
      const ratio =
        datedEvents.length === 1
          ? 0.5
          : (ev.normalizedUtcMs! - minMs) / span;
      return {
        ev,
        idx,
        x: padX + ratio * usableW,
      };
    });
    return { minMs, maxMs, points };
  }, [datedEvents]);

  return (
    <div className="space-y-6">
      {/* 1. Batch Investigation Queue Ribbon */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Batch Investigation Queue &amp; Chronological Timeline
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Ingest multiple photos simultaneously to normalize EXIF timezones, detect clock drift, correlate shared cameras or OCR text, and diff metadata side by side
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleMultiFilePick}
              aria-label="Upload multiple photos into batch queue"
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Add Batch Photos
            </button>
            <button
              type="button"
              onClick={onLoadAllSamples}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              Load All 3 Samples
            </button>
          </div>
        </div>

        {/* Unboxed Batch Summary Metrics */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
          <span>
            <strong className="text-slate-900 dark:text-slate-100">{correlation.totalItems}</strong> queued
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-slate-900 dark:text-slate-100">{correlation.exifPresentCount}</strong> with EXIF
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-slate-900 dark:text-slate-100">{correlation.gpsPresentCount}</strong> with GPS
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-slate-900 dark:text-slate-100">{correlation.ocrExtractedCount}</strong> with OCR text
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-sky-700 dark:text-sky-400">{geoPoints.length}</strong> mapped GPS
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong
              className={
                duplicateSummary.pairs.length > 0
                  ? 'text-rose-700 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }
            >
              {duplicateSummary.pairs.length}
            </strong>{' '}
            duplicate/crop flags
          </span>
        </div>

        {/* Horizontal Queue Strip with Multi-Select for EXIF Diff */}
        <div
          data-testid="batch-queue-grid"
          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3"
        >
          {queue.map((item, idx) => {
            const isSelected = item.id === activeEvidenceId;
            const isCheckedForDiff = selectedCompareIds.includes(item.id);
            return (
              <div
                key={item.id}
                className={`flex items-center gap-2.5 p-2.5 rounded-md border transition-colors ${
                  isSelected
                    ? 'border-sky-600 bg-sky-50/60 dark:bg-sky-950/40 dark:border-sky-500'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleCompareSelection(item.id)}
                  aria-label={`${isCheckedForDiff ? 'Deselect' : 'Select'} ${item.name} for side-by-side EXIF diff`}
                  aria-pressed={isCheckedForDiff}
                  className="p-1 text-slate-500 hover:text-sky-700 dark:text-slate-400 dark:hover:text-sky-400 cursor-pointer shrink-0"
                  title="Select for side-by-side EXIF diff comparison"
                >
                  {isCheckedForDiff ? (
                    <CheckSquare className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                  ) : (
                    <Square className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onSelectEvidence(item.id)}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                >
                  <div className="w-12 h-12 rounded overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0 border border-slate-200 dark:border-slate-700">
                    {item.objectUrl ? (
                      <img
                        src={item.objectUrl}
                        alt={item.name}
                        className="w-full h-full object-cover block"
                      />
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono text-slate-400">
                        #{idx + 1}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.name}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {item.metadata.dateTimeOriginal ||
                        item.filenameHeuristic.extractedDate ||
                        'Undated'}
                      {item.metadata.offsetTimeOriginal
                        ? ` (${item.metadata.offsetTimeOriginal})`
                        : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.metadata.cameraModel || item.filenameHeuristic.likelyOrigin}
                      {item.ocr?.entities.length
                        ? ` · ${item.ocr.entities.length} OCR leads`
                        : ''}
                      {(() => {
                        const flag = duplicateFlagByItemId.get(item.id);
                        if (!flag) return null;
                        const label =
                          flag === 'exact-crypto'
                            ? 'Exact Dup'
                            : flag === 'near-duplicate'
                              ? 'Near Dup'
                              : flag === 'cropped-match'
                                ? 'Cropped'
                                : 'Mirrored';
                        return (
                          <span
                            className={`ml-1.5 font-mono font-semibold ${
                              flag === 'exact-crypto'
                                ? 'text-rose-700 dark:text-rose-400'
                                : flag === 'cropped-match'
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            · {label}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </button>

                {queue.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemoveEvidence(item.id)}
                    aria-label={`Remove ${item.name} from queue`}
                    className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Sub-Tab Switcher */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setSubTab('timeline')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'timeline'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              Timeline &amp; TZ Normalizer
            </button>
            <button
              type="button"
              onClick={() => setSubTab('analytics')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'analytics'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
              EXIF Histograms
            </button>
            <button
              type="button"
              onClick={() => setSubTab('duplicates')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'duplicates'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Fingerprint className="w-3.5 h-3.5" aria-hidden="true" />
              Duplicate Detector ({duplicateSummary.pairs.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('geomap')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'geomap'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              GPS Heatmap ({geoPoints.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('diff')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'diff'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
              Side-by-Side EXIF Diff ({selectedCompareItems.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('correlation')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'correlation'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" aria-hidden="true" />
              Correlation ({correlation.clusters.length + correlation.links.length})
            </button>
          </div>

          {subTab === 'timeline' && (
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="target-tz-select"
                className="text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap"
              >
                Normalize to:
              </label>
              <select
                id="target-tz-select"
                value={targetOffsetMinutes}
                onChange={(e) => onChangeTargetOffset(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-600"
              >
                {TIMEZONE_PRESETS.map((tz) => (
                  <option key={tz.id} value={tz.offsetMinutes}>
                    {tz.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export CSV
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 2A. INTERACTIVE TIMELINE & TIME-ZONE NORMALIZER */}
      {subTab === 'timeline' && (
        <div className="space-y-6">
          {/* Chronological Axis Plotter */}
          <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Chronological Capture Axis ({targetPresetLabel})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  All timestamps aligned to true UTC then projected into {targetPresetLabel}. Click any node to inspect that photo.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {datedEvents.length} dated · {timelineEvents.length - datedEvents.length} undated
              </span>
            </div>

            {axisMetrics ? (
              <div className="overflow-x-auto">
                <svg
                  data-testid="timeline-axis-svg"
                  viewBox="0 0 760 154"
                  className="w-full min-w-[600px] h-40 block"
                  role="img"
                  aria-label="Interactive chronological EXIF timeline across queued photos"
                >
                  {/* Main horizontal axis */}
                  <line
                    x1="48"
                    y1="78"
                    x2="712"
                    y2="78"
                    className="stroke-slate-300 dark:stroke-slate-700"
                    strokeWidth="2"
                  />

                  {/* Connecting duration/distance spans between consecutive events */}
                  {axisMetrics.points.slice(1).map((pt, i) => {
                    const prev = axisMetrics.points[i];
                    const midX = (prev.x + pt.x) / 2;
                    const suspiciousSpeed =
                      pt.ev.impliedSpeedKmh !== null && pt.ev.impliedSpeedKmh > 900;
                    return (
                      <g key={`span-${pt.ev.evidenceId}`}>
                        <line
                          x1={prev.x}
                          y1="78"
                          x2={pt.x}
                          y2="78"
                          className={
                            suspiciousSpeed
                              ? 'stroke-amber-500'
                              : 'stroke-sky-600 dark:stroke-sky-400'
                          }
                          strokeWidth="3"
                        />
                        {pt.ev.deltaFromPrevLabel && Math.abs(pt.x - prev.x) > 58 && (
                          <text
                            x={midX}
                            y="66"
                            textAnchor="middle"
                            className={`text-[10px] font-mono ${
                              suspiciousSpeed
                                ? 'fill-amber-700 dark:fill-amber-400 font-semibold'
                                : 'fill-slate-500 dark:fill-slate-400'
                            }`}
                          >
                            +{pt.ev.deltaFromPrevLabel}
                            {pt.ev.distanceFromPrevKm !== null
                              ? ` · ${pt.ev.distanceFromPrevKm} km`
                              : ''}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Event nodes */}
                  {axisMetrics.points.map(({ ev, idx, x }) => {
                    const isActive = ev.evidenceId === activeEvidenceId;
                    const staggerY = idx % 2 === 0 ? 34 : 124;
                    const stemY2 = idx % 2 === 0 ? 48 : 108;
                    const shortName =
                      ev.fileName.length > 22
                        ? `${ev.fileName.slice(0, 19)}...`
                        : ev.fileName;
                    return (
                      <g
                        key={ev.evidenceId}
                        onClick={() => onSelectEvidence(ev.evidenceId)}
                        className="cursor-pointer"
                      >
                        <line
                          x1={x}
                          y1="78"
                          x2={x}
                          y2={stemY2}
                          className="stroke-slate-300 dark:stroke-slate-600"
                          strokeDasharray="2 2"
                        />
                        <circle
                          cx={x}
                          cy="78"
                          r={isActive ? 9 : 7}
                          className={
                            isActive
                              ? 'fill-sky-600 stroke-sky-200 dark:stroke-sky-900'
                              : 'fill-white dark:fill-slate-900 stroke-sky-700 dark:stroke-sky-400'
                          }
                          strokeWidth="2.5"
                        />
                        <text
                          x={x}
                          y="81.5"
                          textAnchor="middle"
                          className={`text-[9px] font-mono font-bold pointer-events-none ${
                            isActive
                              ? 'fill-white'
                              : 'fill-sky-800 dark:fill-sky-300'
                          }`}
                        >
                          {idx + 1}
                        </text>
                        <text
                          x={x}
                          y={staggerY}
                          textAnchor="middle"
                          className="text-[10.5px] font-semibold fill-slate-900 dark:fill-slate-100"
                        >
                          {shortName}
                        </text>
                        <text
                          x={x}
                          y={staggerY + 13}
                          textAnchor="middle"
                          className="text-[9.5px] font-mono fill-slate-500 dark:fill-slate-400"
                        >
                          {ev.targetZoneLabel.slice(0, 16)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No embedded EXIF or filename dates found yet. Enter a manual timestamp below or load all 3 sample cases to populate the chronological timeline.
              </p>
            )}
          </section>

          {/* 24-Hour Time-Zone Shift Swimlane Chart */}
          {datedEvents.length > 0 && (
            <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    24-Hour Time-Zone Shift Normalizer (Raw Camera Clock vs Target Zone)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Hollow amber ring = raw camera wall-clock hour · Solid blue circle = normalized hour in {targetPresetLabel}
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  00:00 — 24:00 local solar day
                </span>
              </div>

              <div className="overflow-x-auto">
                <svg
                  data-testid="timezone-swimlane-svg"
                  viewBox={`0 0 760 ${44 + datedEvents.length * 38}`}
                  className="w-full min-w-[600px] block"
                  role="img"
                  aria-label="24-hour raw camera clock versus normalized target timezone chart"
                >
                  {/* Night shading 00-06 and 20-24 */}
                  <rect
                    x="170"
                    y="24"
                    width={(6 / 24) * 560}
                    height={datedEvents.length * 38}
                    className="fill-slate-100/80 dark:fill-slate-800/40"
                  />
                  <rect
                    x={170 + (20 / 24) * 560}
                    y="24"
                    width={(4 / 24) * 560}
                    height={datedEvents.length * 38}
                    className="fill-slate-100/80 dark:fill-slate-800/40"
                  />

                  {/* Hour grid lines every 3 hours */}
                  {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((hr) => {
                    const gx = 170 + (hr / 24) * 560;
                    return (
                      <g key={hr}>
                        <line
                          x1={gx}
                          y1="24"
                          x2={gx}
                          y2={24 + datedEvents.length * 38}
                          className="stroke-slate-200 dark:stroke-slate-800"
                          strokeDasharray={hr === 12 ? '' : '2 2'}
                        />
                        <text
                          x={gx}
                          y="16"
                          textAnchor="middle"
                          className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
                        >
                          {String(hr).padStart(2, '0')}:00
                        </text>
                      </g>
                    );
                  })}

                  {/* Swimlane rows */}
                  {datedEvents.map((ev, idx) => {
                    const y = 43 + idx * 38;
                    const rawX = 170 + ((ev.rawHourFloat ?? 0) / 24) * 560;
                    const targetX = 170 + ((ev.targetHourFloat ?? 0) / 24) * 560;
                    const shortLabel =
                      ev.fileName.length > 20
                        ? `${ev.fileName.slice(0, 17)}...`
                        : ev.fileName;
                    return (
                      <g
                        key={`lane-${ev.evidenceId}`}
                        onClick={() => onSelectEvidence(ev.evidenceId)}
                        className="cursor-pointer"
                      >
                        <line
                          x1="170"
                          y1={y + 19}
                          x2="730"
                          y2={y + 19}
                          className="stroke-slate-100 dark:stroke-slate-800/70"
                        />
                        <text
                          x="8"
                          y={y + 3}
                          className={`text-[11px] font-mono ${
                            ev.evidenceId === activeEvidenceId
                              ? 'fill-sky-700 dark:fill-sky-400 font-semibold'
                              : 'fill-slate-700 dark:fill-slate-300'
                          }`}
                        >
                          #{idx + 1} {shortLabel}
                        </text>

                        {/* Shift connector */}
                        <line
                          x1={rawX}
                          y1={y}
                          x2={targetX}
                          y2={y}
                          className="stroke-sky-500/70"
                          strokeWidth="2"
                          strokeDasharray="3 2"
                        />
                        {/* Raw camera clock marker */}
                        <circle
                          cx={rawX}
                          cy={y}
                          r="5"
                          className="fill-white dark:fill-slate-900 stroke-amber-600"
                          strokeWidth="2"
                        />
                        {/* Target normalized marker */}
                        <circle
                          cx={targetX}
                          cy={y}
                          r="5.5"
                          className="fill-sky-600 dark:fill-sky-400"
                        />
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>
          )}

          {/* Per-Photo Timezone & Clock-Skew Normalizer Table */}
          <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Per-Photo Time-Zone &amp; Clock-Skew Controls
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Override missing offsets, correct camera clock drift, or assign dates to EXIF-stripped photos
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-medium">Photo &amp; Source</th>
                    <th className="py-2 pr-3 font-medium">Raw / Manual Time</th>
                    <th className="py-2 pr-3 font-medium">Source Offset</th>
                    <th className="py-2 pr-3 font-medium">Skew (min)</th>
                    <th className="py-2 pr-3 font-medium">Normalized Target Time</th>
                    <th className="py-2 text-right font-medium">Delta / Speed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {timelineEvents.map((ev) => {
                    const ov = overrides[ev.evidenceId] ?? {};
                    const hasOverride = Boolean(
                      ov.assumedOffsetMinutes !== undefined ||
                        (ov.clockSkewMinutes !== undefined && ov.clockSkewMinutes !== 0) ||
                        ov.manualIsoTimestamp,
                    );
                    const fastTravel =
                      ev.impliedSpeedKmh !== null && ev.impliedSpeedKmh > 900;
                    return (
                      <tr
                        key={ev.evidenceId}
                        className={
                          ev.evidenceId === activeEvidenceId
                            ? 'bg-sky-50/40 dark:bg-sky-950/30'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                        }
                      >
                        <td className="py-3 pr-3 align-top">
                          <button
                            type="button"
                            onClick={() => onSelectEvidence(ev.evidenceId)}
                            className="font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-700 dark:hover:text-sky-400 text-left cursor-pointer"
                          >
                            {ev.fileName}
                          </button>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            {ev.timestampSource} · {ev.offsetConfidence}
                          </div>
                        </td>

                        <td className="py-3 pr-3 align-top">
                          <input
                            type="text"
                            aria-label={`Manual timestamp for ${ev.fileName}`}
                            value={ov.manualIsoTimestamp ?? ''}
                            onChange={(e) =>
                              onUpdateOverride(ev.evidenceId, {
                                ...ov,
                                manualIsoTimestamp: e.target.value,
                              })
                            }
                            placeholder={ev.rawTimestamp}
                            className="w-40 px-2 py-1 font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-600"
                          />
                        </td>

                        <td className="py-3 pr-3 align-top">
                          <select
                            aria-label={`Source UTC offset for ${ev.fileName}`}
                            value={ev.sourceOffsetMinutes}
                            onChange={(e) =>
                              onUpdateOverride(ev.evidenceId, {
                                ...ov,
                                assumedOffsetMinutes: Number(e.target.value),
                              })
                            }
                            className="px-2 py-1 font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                          >
                            {OFFSET_OPTIONS.map((mins) => (
                              <option key={mins} value={mins}>
                                UTC{formatOffsetMinutes(mins)}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="py-3 pr-3 align-top">
                          <input
                            type="number"
                            aria-label={`Clock skew in minutes for ${ev.fileName}`}
                            value={ov.clockSkewMinutes ?? 0}
                            onChange={(e) =>
                              onUpdateOverride(ev.evidenceId, {
                                ...ov,
                                clockSkewMinutes: Number(e.target.value) || 0,
                              })
                            }
                            className="w-20 px-2 py-1 font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </td>

                        <td className="py-3 pr-3 align-top font-mono tabular-nums">
                          <div className="text-slate-900 dark:text-slate-100 font-medium">
                            {ev.targetZoneLabel}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {ev.normalizedUtcLabel}
                          </div>
                        </td>

                        <td className="py-3 text-right align-top font-mono tabular-nums">
                          <div>{ev.deltaFromPrevLabel ? `+${ev.deltaFromPrevLabel}` : 'Origin'}</div>
                          {ev.distanceFromPrevKm !== null && (
                            <div
                              className={`text-[11px] inline-flex items-center gap-1 ${
                                fastTravel
                                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {fastTravel && <AlertTriangle className="w-3 h-3" aria-hidden="true" />}
                              {ev.distanceFromPrevKm} km
                              {ev.impliedSpeedKmh !== null ? ` (${ev.impliedSpeedKmh} km/h)` : ''}
                            </div>
                          )}
                          {hasOverride && (
                            <button
                              type="button"
                              onClick={() => onUpdateOverride(ev.evidenceId, null)}
                              className="mt-1 inline-flex items-center gap-1 text-[11px] text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              Reset
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* 2B. RECHARTS EXIF CREATION-TIME & CAMERA SETTINGS HISTOGRAMS */}
      {subTab === 'analytics' && (
        <BatchAnalyticsPanel
          queue={queue}
          onLoadAllSamples={onLoadAllSamples}
          isLoading={isLoading}
        />
      )}

      {/* 2B2. CRYPTOGRAPHIC & PERCEPTUAL DUPLICATE / CROP DETECTOR */}
      {subTab === 'duplicates' && (
        <BatchDuplicateDetectorPanel
          queue={queue}
          activeEvidenceId={activeEvidenceId}
          isLoading={isLoading}
          onSelectEvidence={onSelectEvidence}
          onRemoveEvidence={onRemoveEvidence}
          onComparePairInDiff={openPairInDiff}
          onSynthesizeDuplicateAndCrop={onSynthesizeDuplicateAndCrop}
          onLoadAllSamples={onLoadAllSamples}
        />
      )}

      {/* 2B3. LEAFLET BATCH GPS CLUSTERED HEATMAP */}
      {subTab === 'geomap' && (
        <BatchGeoMapPanel
          queue={queue}
          activeEvidenceId={activeEvidenceId}
          isLoading={isLoading}
          onSelectEvidence={onSelectEvidence}
          onAddGeotaggedDemoCluster={onAddGeotaggedDemoCluster}
        />
      )}

      {/* 2C. UNIFIED METADATA CORRELATION */}
      {subTab === 'correlation' && (
        <div className="space-y-6">
          <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-baseline justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Shared Metadata Clusters (Camera, Software, Author, Timezone)
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {correlation.clusters.length} clusters
              </span>
            </div>

            {correlation.clusters.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {queue.length < 2
                  ? 'Add at least 2 photos (or click "Load All 3 Samples") to uncover shared device, software, author, and timezone clusters.'
                  : 'No identical camera models, editors, or timezone offsets are shared across the current batch.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {correlation.clusters.map((cluster) => (
                  <div
                    key={cluster.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <div className="text-[11px] font-mono text-sky-700 dark:text-sky-400 uppercase tracking-wide">
                        {cluster.dimension}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {cluster.label}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {cluster.evidenceIds.map((id) => {
                        const ev = queue.find((q) => q.id === id);
                        if (!ev) return null;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => onSelectEvidence(id)}
                            className="px-2.5 py-1 text-xs font-mono text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded cursor-pointer"
                          >
                            {ev.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-baseline justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pairwise Forensic Links (Duplicates, Perceptual dHash, GPS Proximity, Shared Text)
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {correlation.links.length} links
              </span>
            </div>

            {correlation.links.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No pairwise hash, GPS, or text overlaps found yet. Run OCR on queued photos or upload multiple photos from the same case to reveal cross-links.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {correlation.links.map((link) => (
                  <div
                    key={link.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span
                          className={`font-mono font-semibold ${
                            link.severity === 'high'
                              ? 'text-rose-700 dark:text-rose-400'
                              : link.severity === 'medium'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-sky-700 dark:text-sky-400'
                          }`}
                        >
                          {link.severity === 'high'
                            ? '▲ Strong Link'
                            : link.severity === 'medium'
                              ? '◆ Moderate Link'
                              : '● Spatial / Context Link'}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {link.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {link.detail}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openPairInDiff(link.evidenceAId, link.evidenceBId)}
                      className="px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Compare Side-by-Side
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 2D. MULTI-PHOTO SIDE-BY-SIDE EXIF METADATA DIFF COMPARISON */}
      {subTab === 'diff' && (
        <section
          data-testid="exif-diff-panel"
          className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5"
        >
          {queue.length < 2 ? (
            <div className="py-8 text-center space-y-2.5">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Select or upload at least 2 forensic photos to compare EXIF metadata tables side by side
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Use the checkboxes in the batch queue above to pick 2 to 4+ photos for row-by-row tag diffing.
              </p>
              <button
                type="button"
                onClick={onLoadAllSamples}
                className="px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md cursor-pointer"
              >
                Load All 3 Sample Cases
              </button>
            </div>
          ) : (
            <>
              {/* Header + Quick Select All / Export CSV */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Side-by-Side EXIF / XMP / IPTC Metadata Diff ({selectedCompareItems.length} Selected)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Toggle checkboxes on any queued photo above to add or remove columns. Highlights matching, differing, and stripped tags across images.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedCompareIds(queue.map((q) => q.id))}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Select All ({queue.length})
                  </button>
                  <button
                    type="button"
                    onClick={handleExportDiffCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Export Diff CSV
                  </button>
                </div>
              </div>

              {/* Selected Photo Visual Preview Strip */}
              <div
                className={`grid gap-3 ${
                  selectedCompareItems.length === 2
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'
                }`}
              >
                {selectedCompareItems.map((ev, idx) => (
                  <div
                    key={ev.id}
                    className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectEvidence(ev.id)}
                        className="text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-700 dark:hover:text-sky-400 truncate text-left cursor-pointer"
                      >
                        #{idx + 1} · {ev.name}
                      </button>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                        {ev.metadata.entries.length} tags
                      </span>
                    </div>
                    <div className="aspect-[16/9] rounded overflow-hidden bg-slate-200 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      {ev.objectUrl && (
                        <img
                          src={ev.objectUrl}
                          alt={ev.name}
                          className="w-full h-full object-contain block"
                        />
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-2">
                      <span>{ev.width}×{ev.height}</span>
                      <span>·</span>
                      <span>{ev.metadata.cameraModel || ev.filenameHeuristic.likelyOrigin}</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Pairwise Distance Summary when comparing 2 photos */}
              {selectedCompareItems.length === 2 && (() => {
                const [a, b] = selectedCompareItems;
                const dDist =
                  a.hashes.dHash && b.hashes.dHash
                    ? computeHexHammingDistance(a.hashes.dHash, b.hashes.dHash)
                    : null;
                const geoDist =
                  a.metadata.gps && b.metadata.gps
                    ? computeHaversineKm(
                        a.metadata.gps.latitude,
                        a.metadata.gps.longitude,
                        b.metadata.gps.latitude,
                        b.metadata.gps.longitude,
                      )
                    : null;
                return (
                  <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono text-slate-600 dark:text-slate-300">
                    <span>
                      SHA-256:{' '}
                      <strong className={a.hashes.sha256 === b.hashes.sha256 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                        {a.hashes.sha256 === b.hashes.sha256 ? 'Exact Match' : 'Different Files'}
                      </strong>
                    </span>
                    {dDist !== null && (
                      <span>
                        dHash Hamming:{' '}
                        <strong className="text-sky-700 dark:text-sky-400">{dDist}/64 bits</strong>
                      </span>
                    )}
                    {geoDist !== null && (
                      <span>
                        GPS Distance:{' '}
                        <strong className="text-emerald-700 dark:text-emerald-400">
                          {geoDist.toFixed(2)} km
                        </strong>
                      </span>
                    )}
                  </div>
                );
              })()}

              {/* Diff Status & Group Filter Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {(
                    [
                      { id: 'all', label: `All Tags (${exifDiff.summary.totalTags})` },
                      { id: 'different', label: `Differs (${exifDiff.summary.differentCount})` },
                      { id: 'partial', label: `Partial / Stripped (${exifDiff.summary.partialCount})` },
                      { id: 'identical', label: `Identical (${exifDiff.summary.identicalCount})` },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDiffFilter(opt.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        diffFilter === opt.id
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter diff by metadata group"
                    value={diffGroup}
                    onChange={(e) => setDiffGroup(e.target.value as MetadataEntry['group'] | 'ALL')}
                    className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    <option value="ALL">All Groups</option>
                    {exifDiff.groups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                  <div className="relative">
                    <Search
                      className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={diffSearch}
                      onChange={(e) => setDiffSearch(e.target.value)}
                      placeholder="Filter tags or values..."
                      aria-label="Search EXIF diff tags or values"
                      className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-600 w-44"
                    />
                  </div>
                </div>
              </div>

              {/* Full Side-by-Side EXIF Metadata Diff Table */}
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-3 font-medium w-40">Group &amp; Tag</th>
                      <th className="py-2.5 px-3 font-medium w-20">Diff</th>
                      {selectedCompareItems.map((ev, i) => (
                        <th key={ev.id} className="py-2.5 px-3 font-medium min-w-[150px] max-w-[240px]">
                          <span className="font-mono text-slate-400 mr-1">#{i + 1}</span>
                          <span className="text-slate-900 dark:text-slate-100 break-all">{ev.name}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredDiffRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={2 + selectedCompareItems.length}
                          className="py-8 text-center text-slate-500 dark:text-slate-400"
                        >
                          No metadata tags match the active diff filter.
                        </td>
                      </tr>
                    ) : (
                      filteredDiffRows.map((row) => {
                        const rowBg =
                          row.status === 'different'
                            ? 'bg-amber-50/40 dark:bg-amber-950/20'
                            : row.status === 'partial'
                              ? 'bg-rose-50/30 dark:bg-rose-950/15'
                              : '';
                        return (
                          <tr key={row.id} className={rowBg}>
                            <td className="py-2.5 px-3 align-top">
                              <div className="text-[10px] font-mono uppercase tracking-wide text-slate-400">
                                {row.group}
                              </div>
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {row.tag}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 align-top whitespace-nowrap">
                              <span
                                className={`text-[11px] font-mono font-semibold ${
                                  row.status === 'identical'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : row.status === 'different'
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-rose-700 dark:text-rose-400'
                                }`}
                              >
                                {row.status === 'identical'
                                  ? '= Match'
                                  : row.status === 'different'
                                    ? '≠ Differs'
                                    : '○ Partial'}
                              </span>
                            </td>
                            {row.values.map((val, colIdx) => (
                              <td
                                key={`${row.id}-${colIdx}`}
                                className={`py-2.5 px-3 align-top font-mono text-[11px] max-w-[240px] break-all ${
                                  val === null
                                    ? 'text-slate-400 dark:text-slate-600 italic'
                                    : 'text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {val ?? '— stripped / absent'}
                              </td>
                            ))}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
