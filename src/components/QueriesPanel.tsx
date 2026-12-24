import { useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, RotateCcw, Search } from 'lucide-react';
import type {
  GeneratedPivotQuery,
  PivotPlatformGroup,
  PivotStatus,
  QueryBuilderParams,
} from '../types/osint';
import { generateAllPivotQueries } from '../utils/queryBuilder';

interface QueriesPanelProps {
  params: QueryBuilderParams;
  onChangeParams: (next: QueryBuilderParams) => void;
  onResetParamsFromMetadata: () => void;
  pivotStatuses: Record<string, PivotStatus>;
  onCycleStatus: (id: string) => void;
}

const GROUP_TABS: Array<{ id: 'all' | PivotPlatformGroup; label: string }> = [
  { id: 'all', label: 'All Queries' },
  { id: 'search', label: 'Search Engines' },
  { id: 'social', label: 'Social Media' },
  { id: 'maps', label: 'Maps & Geo' },
];

export function QueriesPanel({
  params,
  onChangeParams,
  onResetParamsFromMetadata,
  pivotStatuses,
  onCycleStatus,
}: QueriesPanelProps) {
  const [groupFilter, setGroupFilter] = useState<'all' | PivotPlatformGroup>('all');
  const [filterText, setFilterText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const allQueries = useMemo(() => generateAllPivotQueries(params), [params]);

  const visibleQueries = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return allQueries.filter((item) => {
      if (groupFilter !== 'all' && item.group !== groupFilter) return false;
      if (!q) return true;
      return (
        item.platform.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.queryText.toLowerCase().includes(q)
      );
    });
  }, [allQueries, groupFilter, filterText]);

  const updateField = <K extends keyof QueryBuilderParams>(
    field: K,
    value: QueryBuilderParams[K],
  ) => {
    onChangeParams({ ...params, [field]: value });
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleCopyAllQueries = async () => {
    const block = visibleQueries
      .map((item) => `[${item.platform}] ${item.label}\nQuery: ${item.queryText}\nURL: ${item.url}`)
      .join('\n\n');
    await handleCopy('copy-all-queries', block);
  };

  const statusLabel = (s: PivotStatus) =>
    s === 'lead' ? '● Lead Found' : s === 'checked' ? '✓ Checked' : '○ Pending';

  const statusTone = (s: PivotStatus) =>
    s === 'lead'
      ? 'text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40'
      : s === 'checked'
        ? 'text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/40'
        : 'text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800';

  const groupCounts = useMemo(() => {
    const counts = { search: 0, social: 0, maps: 0 };
    allQueries.forEach((q) => {
      counts[q.group]++;
    });
    return counts;
  }, [allQueries]);

  const inputClass =
    'w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600';

  return (
    <div className="space-y-6">
      {/* 1. Investigation Query Variables (Auto-Seeded & Editable) */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Multi-Platform Query &amp; Dork Builder
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Edit OCR signage text, IDs, visual clues, dates, handles, or domains to regenerate live search engine, social media, and map pivots
            </p>
          </div>
          <button
            type="button"
            onClick={onResetParamsFromMetadata}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            Reset from Metadata
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5 text-xs">
          <div className="space-y-1">
            <label htmlFor="q-keywords" className="block font-medium text-slate-700 dark:text-slate-300">
              Visual Clues &amp; Keywords
            </label>
            <input
              id="q-keywords"
              type="text"
              value={params.keywords}
              onChange={(e) => updateField('keywords', e.target.value)}
              placeholder="e.g. Innsbruck HBF clock tower tram"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-exact" className="block font-medium text-slate-700 dark:text-slate-300">
              Exact Quoted Text / Signage / ID
            </label>
            <input
              id="q-exact"
              type="text"
              value={params.exactPhrase}
              onChange={(e) => updateField('exactPhrase', e.target.value)}
              placeholder="e.g. MAERSK HAMBURG or 15101-4223390-3"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-place" className="block font-medium text-slate-700 dark:text-slate-300">
              Place / City / Address
            </label>
            <input
              id="q-place"
              type="text"
              value={params.placeName}
              onChange={(e) => updateField('placeName', e.target.value)}
              placeholder="e.g. Innsbruck, Austria"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-filename" className="block font-medium text-slate-700 dark:text-slate-300">
              Filename / Stem
            </label>
            <input
              id="q-filename"
              type="text"
              value={params.fileName}
              onChange={(e) => updateField('fileName', e.target.value)}
              placeholder="DSC_4821.jpg"
              className={`${inputClass} font-mono`}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-author" className="block font-medium text-slate-700 dark:text-slate-300">
              Author / Credit / Person
            </label>
            <input
              id="q-author"
              type="text"
              value={params.authorOrCredit}
              onChange={(e) => updateField('authorOrCredit', e.target.value)}
              placeholder="Photographer, holder, or agency"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-camera" className="block font-medium text-slate-700 dark:text-slate-300">
              Camera Model / Software
            </label>
            <input
              id="q-camera"
              type="text"
              value={params.cameraOrSoftware}
              onChange={(e) => updateField('cameraOrSoftware', e.target.value)}
              placeholder="NIKON Z 7_2"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-username" className="block font-medium text-slate-700 dark:text-slate-300">
              Social Handle (without @)
            </label>
            <input
              id="q-username"
              type="text"
              value={params.username}
              onChange={(e) => updateField('username', e.target.value)}
              placeholder="username"
              className={`${inputClass} font-mono`}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-hashtag" className="block font-medium text-slate-700 dark:text-slate-300">
              Hashtag (without #)
            </label>
            <input
              id="q-hashtag"
              type="text"
              value={params.hashtag}
              onChange={(e) => updateField('hashtag', e.target.value)}
              placeholder="innsbruck"
              className={`${inputClass} font-mono`}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-domain" className="block font-medium text-slate-700 dark:text-slate-300">
              Target Domain (site:)
            </label>
            <input
              id="q-domain"
              type="text"
              value={params.targetDomain}
              onChange={(e) => updateField('targetDomain', e.target.value)}
              placeholder="e.g. news.example.org"
              className={`${inputClass} font-mono`}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-after" className="block font-medium text-slate-700 dark:text-slate-300">
              Date After (after: / since:)
            </label>
            <input
              id="q-after"
              type="date"
              value={params.dateAfter}
              onChange={(e) => updateField('dateAfter', e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-before" className="block font-medium text-slate-700 dark:text-slate-300">
              Date Before (before: / until:)
            </label>
            <input
              id="q-before"
              type="date"
              value={params.dateBefore}
              onChange={(e) => updateField('dateBefore', e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="q-exclude" className="block font-medium text-slate-700 dark:text-slate-300">
              Excluded Domains (-site:)
            </label>
            <input
              id="q-exclude"
              type="text"
              value={params.excludeDomains}
              onChange={(e) => updateField('excludeDomains', e.target.value)}
              placeholder="shutterstock.com, pinterest.com"
              className={`${inputClass} font-mono`}
            />
          </div>
        </div>
      </section>

      {/* 2. Generated Queries & Platform Fallbacks */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            {GROUP_TABS.map((tab) => {
              const count = tab.id === 'all' ? allQueries.length : groupCounts[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setGroupFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    groupFilter === tab.id
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label} ({count})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                aria-label="Filter generated queries"
                placeholder="Filter platform or query..."
                className="w-full pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
              />
            </div>
            <button
              type="button"
              onClick={handleCopyAllQueries}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap cursor-pointer"
            >
              {copiedId === 'copy-all-queries' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  Copied All
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" aria-hidden="true" />
                  Copy All Queries
                </>
              )}
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {visibleQueries.map((item: GeneratedPivotQuery) => {
            const status = pivotStatuses[item.id] ?? 'pending';
            return (
              <article key={item.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.platform}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                        ·
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">{item.label}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {item.operatorsUsed.join(' / ')}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCycleStatus(item.id)}
                      aria-label={`Set status for ${item.platform} ${item.label}, currently ${status}`}
                      className={`px-2.5 py-1 text-xs font-mono border rounded-md transition-colors whitespace-nowrap cursor-pointer ${statusTone(status)}`}
                    >
                      {statusLabel(status)}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.id, item.queryText)}
                      aria-label={`Copy query for ${item.platform}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      {copiedId === item.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                          Copy Query
                        </>
                      )}
                    </button>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md whitespace-nowrap"
                    >
                      Open
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                    {item.fallbackUrl && (
                      <a
                        href={item.fallbackUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                      >
                        Fallback
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>

                <pre className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap break-all">
                  {item.queryText}
                </pre>

                {item.fallbackNote && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Fallback strategy:
                    </span>{' '}
                    {item.fallbackNote}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
