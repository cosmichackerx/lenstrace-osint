import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Camera, Clock, Layers } from 'lucide-react';
import type { AnalyticsHistogramBin, EvidenceItem } from '../types/osint';
import { computeBatchExifAnalytics } from '../utils/batchAnalytics';

interface BatchAnalyticsPanelProps {
  queue: EvidenceItem[];
  onLoadAllSamples: () => void;
  isLoading: boolean;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: AnalyticsHistogramBin }>;
  unitLabel?: string;
}

function HistogramTooltip({ active, payload, unitLabel = 'photo' }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0 || !payload[0].payload) return null;
  const bin = payload[0].payload;
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-md px-3 py-2 text-xs max-w-[240px]">
      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
        {bin.label}
      </div>
      <div className="text-sky-700 dark:text-sky-400 font-mono mt-0.5">
        {bin.count} {bin.count === 1 ? unitLabel : `${unitLabel}s`}
      </div>
      {bin.files.length > 0 && (
        <ul className="mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
          {bin.files.slice(0, 5).map((f, i) => (
            <li key={`${f}-${i}`} className="truncate">
              • {f}
            </li>
          ))}
          {bin.files.length > 5 && (
            <li className="text-slate-400">+{bin.files.length - 5} more</li>
          )}
        </ul>
      )}
    </div>
  );
}

export function BatchAnalyticsPanel({
  queue,
  onLoadAllSamples,
  isLoading,
}: BatchAnalyticsPanelProps) {
  const [timeMode, setTimeMode] = useState<'hour' | 'date'>('hour');
  const [fourthChartMode, setFourthChartMode] = useState<'shutter' | 'camera'>('shutter');

  const analytics = useMemo(() => computeBatchExifAnalytics(queue), [queue]);

  const timeData = timeMode === 'hour' ? analytics.creationHours : analytics.creationDates;
  const fourthData =
    fourthChartMode === 'shutter' ? analytics.shutterDistribution : analytics.cameraModels;

  return (
    <div className="space-y-5" data-testid="recharts-analytics-panel">
      {/* KPI Summary Bar */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              Batch EXIF Creation-Time &amp; Camera Settings Histograms
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Interactive Recharts frequency distributions across all {analytics.summary.totalPhotos}{' '}
              {analytics.summary.totalPhotos === 1 ? 'photo' : 'photos'} in the active queue. Hover any bar to inspect matching files.
            </p>
          </div>
          {queue.length < 3 && (
            <button
              type="button"
              disabled={isLoading}
              onClick={onLoadAllSamples}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              Load All 3 Samples for Multi-Photo Charts
            </button>
          )}
        </div>

        {/* Unboxed numeric summary strip */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
          <span>
            Dated EXIF:{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {analytics.summary.datedCount}/{analytics.summary.totalPhotos}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Avg ISO:{' '}
            <strong className="text-sky-700 dark:text-sky-400">
              {analytics.summary.avgIso !== null ? `ISO ${analytics.summary.avgIso}` : 'n/a'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Median Focal:{' '}
            <strong className="text-emerald-700 dark:text-emerald-400">
              {analytics.summary.medianFocalMm !== null
                ? `${analytics.summary.medianFocalMm} mm`
                : 'n/a'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Exposure Tags:{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {analytics.summary.shutterCount}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Unique Cameras:{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {analytics.summary.uniqueCameras}
            </strong>
          </span>
        </div>
      </section>

      {/* Primary Chart: EXIF Creation Times Histogram */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              EXIF Creation Time Distribution
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {timeMode === 'hour'
                ? 'Capture frequency across the 24-hour clock (raw EXIF DateTimeOriginal hour) to spot burst windows or circadian activity patterns.'
                : 'Capture count grouped by calendar date (EXIF DateTimeOriginal or filename timestamp).'}
            </p>
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setTimeMode('hour')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                timeMode === 'hour'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Hour of Day (00–23)
            </button>
            <button
              type="button"
              onClick={() => setTimeMode('date')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                timeMode === 'date'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              By Capture Date
            </button>
          </div>
        </div>

        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={timeData} margin={{ top: 8, right: 12, left: -16, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={{ stroke: '#cbd5e1', strokeOpacity: 0.4 }}
                tickLine={false}
                interval={timeMode === 'hour' ? 1 : 0}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<HistogramTooltip />} cursor={{ fill: 'rgba(14, 165, 233, 0.08)' }} />
              <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={38}>
                {timeData.map((entry, idx) => (
                  <Cell
                    key={`time-${idx}`}
                    fill={
                      entry.label === 'Undated'
                        ? '#94a3b8'
                        : entry.count > 0
                          ? '#0284c7'
                          : '#cbd5e1'
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Camera Settings Histograms 2x2 Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* 1. ISO Sensitivity Histogram */}
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              ISO Sensitivity Histogram
            </h3>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {analytics.summary.isoCount} tagged
            </span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.isoDistribution}
                margin={{ top: 8, right: 8, left: -18, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={{ stroke: '#cbd5e1', strokeOpacity: 0.4 }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<HistogramTooltip />} cursor={{ fill: 'rgba(14, 165, 233, 0.08)' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={36}>
                  {analytics.isoDistribution.map((entry, idx) => (
                    <Cell
                      key={`iso-${idx}`}
                      fill={entry.label === 'No ISO' ? '#94a3b8' : '#0ea5e9'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 2. Focal Length Histogram */}
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
              Focal Length Distribution (mm)
            </h3>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {analytics.summary.focalCount} tagged
            </span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.focalLengthDistribution}
                margin={{ top: 8, right: 8, left: -18, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={{ stroke: '#cbd5e1', strokeOpacity: 0.4 }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<HistogramTooltip />} cursor={{ fill: 'rgba(16, 185, 129, 0.08)' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={36}>
                  {analytics.focalLengthDistribution.map((entry, idx) => (
                    <Cell
                      key={`focal-${idx}`}
                      fill={entry.label === 'No Lens' ? '#94a3b8' : '#059669'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 3. Aperture (f-stop) Histogram */}
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
              Aperture (f-stop) Histogram
            </h3>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {analytics.summary.apertureCount} tagged
            </span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.apertureDistribution}
                margin={{ top: 8, right: 8, left: -18, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={{ stroke: '#cbd5e1', strokeOpacity: 0.4 }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<HistogramTooltip />} cursor={{ fill: 'rgba(217, 119, 6, 0.08)' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={36}>
                  {analytics.apertureDistribution.map((entry, idx) => (
                    <Cell
                      key={`ap-${idx}`}
                      fill={entry.label === 'No f-stop' ? '#94a3b8' : '#d97706'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* 4. Shutter Speed / Camera Make-Model Histogram */}
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
              {fourthChartMode === 'shutter'
                ? 'Shutter Speed Distribution'
                : 'Camera Make & Model Breakdown'}
            </h3>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded">
              <button
                type="button"
                onClick={() => setFourthChartMode('shutter')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                  fourthChartMode === 'shutter'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Shutter
              </button>
              <button
                type="button"
                onClick={() => setFourthChartMode('camera')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                  fourthChartMode === 'camera'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Cameras
              </button>
            </div>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={fourthData}
                margin={{ top: 8, right: 8, left: -18, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={{ stroke: '#cbd5e1', strokeOpacity: 0.4 }}
                  tickLine={false}
                  tickFormatter={(v: string) => (v.length > 16 ? `${v.slice(0, 14)}…` : v)}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<HistogramTooltip />} cursor={{ fill: 'rgba(99, 102, 241, 0.08)' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={36}>
                  {fourthData.map((entry, idx) => (
                    <Cell
                      key={`fourth-${idx}`}
                      fill={
                        entry.label === 'No Shutter' || entry.label === 'Stripped / Unknown'
                          ? '#94a3b8'
                          : '#4f46e5'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
    </div>
  );
}
