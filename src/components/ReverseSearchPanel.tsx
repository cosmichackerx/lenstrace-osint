import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink } from 'lucide-react';
import type {
  EvidenceItem,
  PivotStatus,
  ReverseEngineCategory,
  ReverseSearchOptions,
  RoiRect,
} from '../types/osint';
import { buildReverseSearchMatrix } from '../utils/reverseSearch';

interface ReverseSearchPanelProps {
  evidence: EvidenceItem;
  roi: RoiRect | null;
  remoteUrl: string;
  onApplyRemoteUrl: (url: string) => void;
  options: ReverseSearchOptions;
  onChangeOptions: (next: ReverseSearchOptions) => void;
  pivotStatuses: Record<string, PivotStatus>;
  onCycleStatus: (id: string) => void;
  onDownloadCropOrImage: () => void;
  onCopyImageToClipboard: () => Promise<boolean>;
  onDownloadHtmlLaunchpad: () => void;
}

const CATEGORY_TABS: Array<{ id: 'all' | ReverseEngineCategory; label: string }> = [
  { id: 'all', label: 'All Engines (16)' },
  { id: 'general', label: 'General Visual' },
  { id: 'specialized', label: 'Faces, Art & Reddit' },
  { id: 'meta', label: 'Meta & Hash Intel' },
];

export function ReverseSearchPanel({
  evidence,
  roi,
  remoteUrl,
  onApplyRemoteUrl,
  options,
  onChangeOptions,
  pivotStatuses,
  onCycleStatus,
  onDownloadCropOrImage,
  onCopyImageToClipboard,
  onDownloadHtmlLaunchpad,
}: ReverseSearchPanelProps) {
  const [category, setCategory] = useState<'all' | ReverseEngineCategory>('all');
  const [urlDraft, setUrlDraft] = useState(remoteUrl);
  const [urlValidationError, setUrlValidationError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [clipboardStatus, setClipboardStatus] = useState<string | null>(null);

  useEffect(() => {
    setUrlDraft(remoteUrl);
  }, [remoteUrl, evidence.id]);

  const matrix = useMemo(
    () => buildReverseSearchMatrix(remoteUrl, evidence.hashes.sha256, options),
    [remoteUrl, evidence.hashes.sha256, options],
  );

  const visibleEngines = useMemo(
    () => (category === 'all' ? matrix : matrix.filter((e) => e.category === category)),
    [matrix, category],
  );

  const directCapableCount = matrix.filter((e) => e.directUrl !== null).length;

  const handleApplyUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlDraft.trim();
    if (!trimmed) {
      setUrlValidationError(null);
      onApplyRemoteUrl('');
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setUrlValidationError('URL must start with http:// or https://.');
        return;
      }
      setUrlValidationError(null);
      onApplyRemoteUrl(parsed.toString());
    } catch {
      setUrlValidationError('Enter a valid public image URL (e.g. https://example.com/image.jpg).');
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleCopyAllLinks = async () => {
    const lines = visibleEngines.map(
      (eng) => `${eng.name}: ${eng.directUrl ?? eng.uploadFallbackUrl}`,
    );
    await copyText('all-links', lines.join('\n'));
  };

  const handleCopyImage = async () => {
    const ok = await onCopyImageToClipboard();
    setClipboardStatus(
      ok
        ? 'Image copied — press Ctrl+V inside Google Lens, Bing, or Yandex upload boxes.'
        : 'Clipboard image copy not supported here — use Download Image/Crop instead.',
    );
    setTimeout(() => setClipboardStatus(null), 3200);
  };

  const statusLabel = (s: PivotStatus) =>
    s === 'lead' ? '● Lead Found' : s === 'checked' ? '✓ Checked' : '○ Pending';

  const statusTone = (s: PivotStatus) =>
    s === 'lead'
      ? 'text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40'
      : s === 'checked'
        ? 'text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/40'
        : 'text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800';

  return (
    <div className="space-y-6">
      {/* 1. Direct URL vs Local Upload Fallback Control Surface */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Reverse Image Search Matrix &amp; Fallbacks
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              16 visual search engines with direct URL query parameters, upload-only fallbacks, and per-engine options
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
            {remoteUrl ? (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                ● Direct URL Active ({directCapableCount} auto-linked)
              </span>
            ) : (
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                ▲ Local File Mode ({directCapableCount} hash-linked · upload fallback ready)
              </span>
            )}
          </div>
        </div>

        {/* Public Image URL Binding Form */}
        <form onSubmit={handleApplyUrl} className="space-y-2" noValidate>
          <label
            htmlFor="reverse-public-url"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Public Image URL (unlocks 1-click Direct URL queries across Google Lens, Yandex, Bing, TinEye, Baidu, SauceNAO)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="reverse-public-url"
              type="url"
              value={urlDraft}
              onChange={(e) => {
                setUrlDraft(e.target.value);
                if (urlValidationError) setUrlValidationError(null);
              }}
              placeholder="https://example.com/path/to/photo.jpg"
              className="flex-1 min-w-0 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            />
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              Apply Direct URL
            </button>
            {remoteUrl && (
              <button
                type="button"
                onClick={() => {
                  setUrlDraft('');
                  setUrlValidationError(null);
                  onApplyRemoteUrl('');
                }}
                className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                Clear URL
              </button>
            )}
          </div>
          {urlValidationError && (
            <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
              {urlValidationError}
            </p>
          )}
        </form>

        {/* Local File / ROI Crop Upload Fallback Helper Bar */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600 dark:text-slate-400">
            <strong className="font-semibold text-slate-800 dark:text-slate-200">
              {roi ? 'ROI Crop Active:' : 'Local Upload Fallback:'}
            </strong>{' '}
            {roi
              ? 'Use the cropped landmark/face for higher accuracy on Yandex, PimEyes, and Google Lens.'
              : 'For local or private files, copy or download the image and upload directly into each engine portal.'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!evidence.corsRestricted && (
              <>
                <button
                  type="button"
                  onClick={handleCopyImage}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  {roi ? 'Copy ROI Crop' : 'Copy Image'}
                </button>
                <button
                  type="button"
                  onClick={onDownloadCropOrImage}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  {roi ? 'Download ROI Crop' : 'Download File'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleCopyAllLinks}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap cursor-pointer"
            >
              {copiedId === 'all-links' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  Copied All URLs
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" aria-hidden="true" />
                  Copy All Links
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onDownloadHtmlLaunchpad}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md whitespace-nowrap cursor-pointer"
            >
              HTML Launchpad
            </button>
          </div>
        </div>
        {clipboardStatus && (
          <p className="text-xs font-medium text-sky-800 dark:text-sky-400">{clipboardStatus}</p>
        )}
      </section>

      {/* 2. Per-Engine Parameter Options */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Engine Query Options
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 text-xs">
          <div className="space-y-1">
            <label
              htmlFor="opt-tineye-sort"
              className="block font-medium text-slate-700 dark:text-slate-300"
            >
              TinEye Sort Strategy
            </label>
            <select
              id="opt-tineye-sort"
              value={`${options.tinEyeSort}:${options.tinEyeOrder}`}
              onChange={(e) => {
                const [sort, order] = e.target.value.split(':') as [
                  ReverseSearchOptions['tinEyeSort'],
                  ReverseSearchOptions['tinEyeOrder'],
                ];
                onChangeOptions({ ...options, tinEyeSort: sort, tinEyeOrder: order });
              }}
              className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            >
              <option value="crawl_date:asc">Oldest First (Origin Check)</option>
              <option value="crawl_date:desc">Newest First</option>
              <option value="size:desc">Biggest Resolution</option>
              <option value="changed:desc">Most Changed / Edited</option>
              <option value="score:desc">Best Match</option>
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="opt-yandex-mirror"
              className="block font-medium text-slate-700 dark:text-slate-300"
            >
              Yandex Domain Mirror
            </label>
            <select
              id="opt-yandex-mirror"
              value={options.yandexMirror}
              onChange={(e) =>
                onChangeOptions({
                  ...options,
                  yandexMirror: e.target.value as ReverseSearchOptions['yandexMirror'],
                })
              }
              className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            >
              <option value="yandex.com">yandex.com (International)</option>
              <option value="yandex.ru">yandex.ru (CIS / Cyrillic Fallback)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="opt-google-lang"
              className="block font-medium text-slate-700 dark:text-slate-300"
            >
              Google Lens Language (hl)
            </label>
            <select
              id="opt-google-lang"
              value={options.googleLang}
              onChange={(e) => onChangeOptions({ ...options, googleLang: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            >
              <option value="en">English (en)</option>
              <option value="ur">Urdu (ur)</option>
              <option value="de">German (de)</option>
              <option value="fr">French (fr)</option>
              <option value="es">Spanish (es)</option>
              <option value="ru">Russian (ru)</option>
              <option value="ja">Japanese (ja)</option>
              <option value="zh-TW">Traditional Chinese (zh-TW)</option>
              <option value="ar">Arabic (ar)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="opt-google-region"
              className="block font-medium text-slate-700 dark:text-slate-300"
            >
              Google Region Bias (gl)
            </label>
            <select
              id="opt-google-region"
              value={options.googleRegion}
              onChange={(e) => onChangeOptions({ ...options, googleRegion: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            >
              <option value="us">United States (us)</option>
              <option value="pk">Pakistan (pk)</option>
              <option value="at">Austria (at)</option>
              <option value="de">Germany (de)</option>
              <option value="gb">United Kingdom (gb)</option>
              <option value="tw">Taiwan (tw)</option>
              <option value="jp">Japan (jp)</option>
              <option value="ua">Ukraine (ua)</option>
            </select>
          </div>
        </div>
      </section>

      {/* 3. Engine Matrix */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  category === tab.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Showing {visibleEngines.length} engines
          </span>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {visibleEngines.map((eng) => {
            const statusKey = `rev-${eng.id}`;
            const status = pivotStatuses[statusKey] ?? 'pending';
            const primaryHref = eng.directUrl ?? eng.uploadFallbackUrl;
            const isDirect = Boolean(eng.directUrl);

            return (
              <article
                key={eng.id}
                className="py-4 first:pt-1 last:pb-1 flex flex-col xl:flex-row xl:items-start justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {eng.name}
                    </h3>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span
                      className={`text-xs font-mono ${
                        isDirect
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {isDirect
                        ? '● Direct URL Ready'
                        : eng.supportsDirectUrl
                          ? '▲ Upload Fallback (add public URL for direct query)'
                          : '▲ Upload-Only Portal'}
                    </span>
                    {eng.optionSummary && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {eng.optionSummary}
                        </span>
                      </>
                    )}
                  </div>

                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {eng.strengths}
                  </p>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed space-y-0.5">
                    <div>
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Fallback path:
                      </span>{' '}
                      {eng.fallbackSteps}
                    </div>
                    <div>
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Analyst note:
                      </span>{' '}
                      {eng.queryNotes}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 xl:justify-end">
                  <button
                    type="button"
                    onClick={() => onCycleStatus(statusKey)}
                    aria-label={`Set status for ${eng.name}, currently ${status}`}
                    className={`px-2.5 py-1.5 text-xs font-mono border rounded-md transition-colors whitespace-nowrap cursor-pointer ${statusTone(status)}`}
                  >
                    {statusLabel(status)}
                  </button>

                  <button
                    type="button"
                    onClick={() => copyText(eng.id, primaryHref)}
                    aria-label={`Copy ${eng.name} search URL`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap cursor-pointer"
                  >
                    {copiedId === eng.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                        Copy URL
                      </>
                    )}
                  </button>

                  <a
                    href={primaryHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      isDirect
                        ? 'bg-sky-700 text-white hover:bg-sky-800'
                        : 'bg-slate-900 dark:bg-slate-700 text-white hover:bg-slate-800 dark:hover:bg-slate-600'
                    }`}
                  >
                    {isDirect ? 'Run Direct Query' : 'Open Upload Portal'}
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>

                  {isDirect && eng.uploadFallbackUrl !== primaryHref && (
                    <a
                      href={eng.uploadFallbackUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                    >
                      Upload Fallback
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
