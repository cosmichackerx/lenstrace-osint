import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  SearchCode,
  Share2,
  UserCheck,
} from 'lucide-react';
import type { EvidenceItem } from '../types/osint';
import {
  buildArchiveSnapshotLinks,
  buildFirstSeenTimelineTemplate,
  evaluateFirstSeenContradiction,
  extractDiscoverableUrls,
  generateAutoDorksFromEvidence,
  type DorkModifiers,
  type FirstSeenEngineRow,
} from '../utils/dorkArchive';
import {
  buildSocialReversePlatforms,
  extractPossibleSourceAccounts,
} from '../utils/socialGraph';
import { RadarSweepBadge, WorkspaceHeaderRadarBar } from './RadarSweepBadge';

interface DorkArchiveHubPanelProps {
  evidence: EvidenceItem | null;
  queue: EvidenceItem[];
  initialKeyword?: string;
  isTelemetryActive?: boolean;
}

export function DorkArchiveHubPanel({
  evidence,
  queue,
  initialKeyword = '',
  isTelemetryActive = false,
}: DorkArchiveHubPanelProps) {
  const [customKeyword, setCustomKeyword] = useState(initialKeyword);
  const [modifiers, setModifiers] = useState<DorkModifiers>({
    siteFilter: '',
    fileType: '',
    intitle: '',
    excludeTerms: '',
  });
  const [manualArchiveUrl, setManualArchiveUrl] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [checkedPlatforms, setCheckedPlatforms] = useState<Record<string, boolean>>({});
  const [firstSeenRows, setFirstSeenRows] = useState<FirstSeenEngineRow[]>(() =>
    evidence ? buildFirstSeenTimelineTemplate(evidence) : [],
  );

  useEffect(() => {
    if (initialKeyword) setCustomKeyword(initialKeyword);
  }, [initialKeyword]);

  useEffect(() => {
    if (!evidence) {
      setFirstSeenRows([]);
      return;
    }
    setFirstSeenRows(buildFirstSeenTimelineTemplate(evidence));
  }, [evidence?.id]);

  const dorks = useMemo(() => {
    if (!evidence) return [];
    return generateAutoDorksFromEvidence(evidence, modifiers, customKeyword);
  }, [evidence, modifiers, customKeyword]);

  const discoveredUrls = useMemo(() => {
    if (!evidence) return [];
    return extractDiscoverableUrls(evidence, queue);
  }, [evidence, queue]);

  const socialPlatforms = useMemo(() => {
    if (!evidence) return [];
    return buildSocialReversePlatforms(evidence, customKeyword);
  }, [evidence, customKeyword]);

  const possibleAccounts = useMemo(() => {
    if (!evidence) return [];
    return extractPossibleSourceAccounts(evidence, queue);
  }, [evidence, queue]);

  const manualArchiveEntry = useMemo(
    () =>
      manualArchiveUrl.trim()
        ? buildArchiveSnapshotLinks(manualArchiveUrl, 'Manual Analyst URL')
        : null,
    [manualArchiveUrl],
  );

  const firstSeenEval = useMemo(
    () =>
      evaluateFirstSeenContradiction(
        evidence?.metadata.dateTimeOriginal,
        firstSeenRows,
      ),
    [evidence?.metadata.dateTimeOriginal, firstSeenRows],
  );

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Clipboard ignored
    }
  };

  const updateRowDate = (rowId: string, dateVal: string) => {
    setFirstSeenRows((prev) =>
      prev.map((r) => (r.id === rowId ? { ...r, observedDate: dateVal } : r)),
    );
  };

  if (!evidence) {
    return (
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-sm text-slate-600 dark:text-slate-400">
        Load an evidence image to unlock Auto-Generated Google Dorks, Wayback Archive pivots, and First-Seen Timeline checks.
      </section>
    );
  }

  return (
    <div data-testid="dork-archive-hub-panel" className="space-y-6">
      {/* Header */}
      <section className="surface-card relative overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <WorkspaceHeaderRadarBar active={isTelemetryActive} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <RadarSweepBadge
              size="md"
              active={isTelemetryActive}
              label="Dork and Archive Hub active radar"
            />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Social Graph, First-Seen &amp; Dork Archive Hub
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Multi-platform social reverse search (X, Reddit, Telegram, VK, Instagram, Facebook, TikTok, 4chan, Discord), original poster attribution, Google Dorks, Wayback/Archive.today pivots, and First-Seen backdating checks.
              </p>
            </div>
          </div>
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            {socialPlatforms.length} platforms · {possibleAccounts.length} source leads · {dorks.length} dorks
          </div>
        </div>

        {/* Live Operator Modifiers Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <label htmlFor="dork-custom-kw" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Exact Phrase / Lead
            </label>
            <input
              id="dork-custom-kw"
              data-testid="dork-custom-keyword-input"
              type="text"
              value={customKeyword}
              onChange={(e) => setCustomKeyword(e.target.value)}
              placeholder='e.g. INNSBRUCK HBF'
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="dork-site" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              site: Domain Filter
            </label>
            <input
              id="dork-site"
              type="text"
              value={modifiers.siteFilter}
              onChange={(e) => setModifiers((m) => ({ ...m, siteFilter: e.target.value }))}
              placeholder="e.g. orf.at, gov.uk"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="dork-filetype" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              filetype: Operator
            </label>
            <input
              id="dork-filetype"
              type="text"
              value={modifiers.fileType}
              onChange={(e) => setModifiers((m) => ({ ...m, fileType: e.target.value }))}
              placeholder="pdf, xlsx, kml"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="dork-intitle" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              intitle: Filter
            </label>
            <input
              id="dork-intitle"
              type="text"
              value={modifiers.intitle}
              onChange={(e) => setModifiers((m) => ({ ...m, intitle: e.target.value }))}
              placeholder="press, archive"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="dork-exclude" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              -exclude Terms
            </label>
            <input
              id="dork-exclude"
              type="text"
              value={modifiers.excludeTerms}
              onChange={(e) => setModifiers((m) => ({ ...m, excludeTerms: e.target.value }))}
              placeholder="pinterest stock"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </section>

      {/* Multi-Platform Social Reverse Search + Possible Source Accounts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section
          data-testid="social-reverse-grid"
          className="xl:col-span-8 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Share2 className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              Multi-Platform Social Reverse &amp; Repost Hunt ({socialPlatforms.length})
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {Object.values(checkedPlatforms).filter(Boolean).length} / {socialPlatforms.length} checked
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {socialPlatforms.map((sp) => {
              const isChecked = Boolean(checkedPlatforms[sp.id]);
              return (
                <div
                  key={sp.id}
                  data-testid={`social-platform-${sp.id}`}
                  className={`p-3 rounded-md border transition-colors flex flex-col justify-between gap-2 ${
                    isChecked
                      ? 'bg-emerald-50/50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                      : 'bg-slate-50/70 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-mono uppercase tracking-wide text-sky-700 dark:text-sky-400">
                        {sp.category}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCheckedPlatforms((prev) => ({ ...prev, [sp.id]: !prev[sp.id] }))
                        }
                        aria-label={`Mark ${sp.platform} as checked`}
                        className={`px-1.5 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                          isChecked
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                        }`}
                      >
                        {isChecked ? 'Checked' : 'Mark'}
                      </button>
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {sp.platform}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      {sp.role}
                    </p>
                  </div>
                  <a
                    href={sp.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() =>
                      setCheckedPlatforms((prev) => ({ ...prev, [sp.id]: true }))
                    }
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-sky-700 hover:bg-sky-800 rounded transition-colors"
                  >
                    Search {sp.platform.split(' ')[0]}
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </a>
                </div>
              );
            })}
          </div>
        </section>

        {/* Possible Source Accounts / Original Poster Leads */}
        <section
          data-testid="possible-source-accounts"
          className="xl:col-span-4 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3"
        >
          <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              Possible Source Accounts ({possibleAccounts.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Original poster, photographer, agency, and domain leads harvested from EXIF, OCR @handles, and filenames.
            </p>
          </div>

          {possibleAccounts.length > 0 ? (
            <div className="space-y-2">
              {possibleAccounts.map((acc) => (
                <div
                  key={acc.id}
                  className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 break-words min-w-0">
                      {acc.handleOrName}
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 shrink-0">
                      {acc.signalType}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 truncate">{acc.sourceEvidence}</span>
                    <a
                      href={acc.verificationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400 hover:underline shrink-0"
                    >
                      Verify
                      <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No EXIF artist, copyright, or @handle signals present in this file. Run OCR or check reverse search engines above to surface the earliest uploader.
            </p>
          )}
        </section>
      </div>

      {/* Auto-Generated Google Dorks Grid */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <SearchCode className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
            Auto-Generated OSINT Dorks ({dorks.length})
          </h2>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Live-synced with {evidence.name}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {dorks.map((dork) => (
            <div
              key={dork.id}
              data-testid="generated-dork-card"
              className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wide text-sky-700 dark:text-sky-400">
                    {dork.category}
                  </span>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {dork.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(dork.id, dork.query)}
                  aria-label={`Copy dork query ${dork.title}`}
                  className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  {copiedId === dork.id ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>

              <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 break-all">
                {dork.query}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <a
                  href={dork.googleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-sky-700 hover:bg-sky-800 rounded"
                >
                  Google
                  <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                </a>
                <a
                  href={dork.bingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-400 rounded"
                >
                  Bing
                  <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                </a>
                <a
                  href={dork.duckDuckGoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-400 rounded"
                >
                  DuckDuckGo
                  <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                </a>
                <a
                  href={dork.yandexUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-400 rounded"
                >
                  Yandex
                  <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Wayback Machine & Archive.today Snapshot Hub + First-Seen Timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-6 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Archive className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              Wayback Machine &amp; Archive.today Snapshot Pivots
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Inspect historical web captures of discovered image URLs, QR links, or any suspect domain.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="manual-archive-url" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Archive Lookup URL or Domain
            </label>
            <input
              id="manual-archive-url"
              type="text"
              value={manualArchiveUrl}
              onChange={(e) => setManualArchiveUrl(e.target.value)}
              placeholder="https://example.org/article-or-photo"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="space-y-2.5">
            {[...(manualArchiveEntry ? [manualArchiveEntry] : []), ...discoveredUrls].map((entry) => (
              <div
                key={`${entry.source}-${entry.url}`}
                className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {entry.domain}
                  </span>
                  <span className="font-mono text-slate-500 shrink-0">{entry.source}</span>
                </div>
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 break-all">
                  {entry.url}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <a
                    href={entry.waybackCalendarUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded"
                  >
                    Wayback Calendar
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </a>
                  <a
                    href={entry.archiveTodayUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded"
                  >
                    Archive.today
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </a>
                  <a
                    href={entry.ghostArchiveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded"
                  >
                    Ghostarchive
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </a>
                  <a
                    href={entry.urlScanUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded"
                  >
                    URLScan.io
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            ))}
            {discoveredUrls.length === 0 && !manualArchiveEntry && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No URLs extracted from this local file yet. Enter any source URL or domain above to pivot into Wayback Machine &amp; Archive.today.
              </p>
            )}
          </div>
        </section>

        {/* First-Seen Reverse-Image Timeline Tracker */}
        <section className="xl:col-span-6 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              First-Seen Timeline &amp; Backdating Detector
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Log the earliest appearance date returned by each reverse-search engine to detect recycled or spoofed-timestamp imagery.
            </p>
          </div>

          <div
            data-testid="first-seen-verdict-banner"
            className={`p-3 rounded-md border text-xs flex items-start gap-2 ${
              firstSeenEval.status === 'predates-exif-anomaly'
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                : firstSeenEval.status === 'consistent'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {firstSeenEval.status === 'predates-exif-anomaly' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            ) : firstSeenEval.status === 'consistent' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <Clock className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" aria-hidden="true" />
            )}
            <span>{firstSeenEval.summary}</span>
          </div>

          <div className="space-y-2.5">
            {firstSeenRows.map((row) => (
              <div
                key={row.id}
                className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {row.engine}
                    </span>
                    <a
                      href={row.lookupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline"
                    >
                      Open
                      <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                    </a>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{row.role}</p>
                </div>
                <div className="shrink-0">
                  <input
                    type="date"
                    aria-label={`Earliest observed date for ${row.engine}`}
                    data-testid={`first-seen-date-${row.id}`}
                    value={row.observedDate}
                    onChange={(e) => updateRowDate(row.id, e.target.value)}
                    className="px-2 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
