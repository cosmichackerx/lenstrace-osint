import { useMemo, useState } from 'react';
import { Binary, Check, Copy, Download, Maximize2, Search } from 'lucide-react';
import type {
  CodeScanResult,
  EvidenceItem,
  ExtractedOsintEntity,
  MetadataEntry,
  OcrExtractionResult,
  SpecializedOcrResult,
} from '../types/osint';
import { computeHexHammingDistance } from '../utils/hashing';
import { buildRawExifMetadataCsv, triggerFileDownload } from '../utils/reportExporter';
import { CodeMicrotextScanner } from './CodeMicrotextScanner';
import { EmbeddedThumbnailPanel } from './EmbeddedThumbnailPanel';
import { HexDumpViewer } from './HexDumpViewer';
import { HexInspectorModal } from './HexInspectorModal';
import { SpecializedOcrScanner } from './SpecializedOcrScanner';
import { TextOcrPanel } from './TextOcrPanel';

interface MetadataPanelProps {
  evidence: EvidenceItem;
  isExtractingOcr: boolean;
  ocrError: string | null;
  onRunVisionOcr: () => void;
  onUpdateOcr: (result: OcrExtractionResult) => void;
  onUpdateSpecializedOcr: (result: SpecializedOcrResult) => void;
  onUpdateCodeScan?: (result: CodeScanResult) => void;
  onCodeScanningChange?: (scanning: boolean) => void;
  onApplyCodeToQuery?: (value: string) => void;
  onApplyAllOcrToQueries: (ocr: OcrExtractionResult, jumpToQueries: boolean) => void;
  onApplyEntityToQueries: (entity: ExtractedOsintEntity) => void;
  onApplySpecializedLeadToQueries: (text: string, target: 'search' | 'maps' | 'social') => void;
  onJumpToMaps: () => void;
  onJumpToForensics: () => void;
}

type RawSubView = 'table' | 'xmp' | 'strings' | 'hex';

export function MetadataPanel({
  evidence,
  isExtractingOcr,
  ocrError,
  onRunVisionOcr,
  onUpdateOcr,
  onUpdateSpecializedOcr,
  onUpdateCodeScan,
  onCodeScanningChange,
  onApplyCodeToQuery,
  onApplyAllOcrToQueries,
  onApplyEntityToQueries,
  onApplySpecializedLeadToQueries,
  onJumpToMaps,
  onJumpToForensics,
}: MetadataPanelProps) {
  const [groupFilter, setGroupFilter] = useState<string>('All');
  const [searchTerm, setSearchTerm] = useState('');
  const [rawView, setRawView] = useState<RawSubView>('table');
  const [hexJumpRequest, setHexJumpRequest] = useState<{ offset: number; seq: number } | null>(null);
  const [isHexModalOpen, setIsHexModalOpen] = useState(false);
  const [hexModalOffset, setHexModalOffset] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [csvExportedMode, setCsvExportedMode] = useState<'raw' | 'filtered' | null>(null);
  const [compareHash, setCompareHash] = useState('');

  const handleOpenHexModal = (offset?: number | null) => {
    setHexModalOffset(typeof offset === 'number' ? offset : null);
    setIsHexModalOpen(true);
  };

  const handleInspectOffsetInHex = (offset: number) => {
    setRawView('hex');
    setHexJumpRequest({ offset, seq: Date.now() });
    setHexModalOffset(offset);
    setIsHexModalOpen(true);
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Fallback ignored gracefully
    }
  };

  const groups = useMemo(() => {
    const present = new Set<string>(['All']);
    evidence.metadata.entries.forEach((e) => present.add(e.group));
    return Array.from(present);
  }, [evidence.metadata.entries]);

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return evidence.metadata.entries.filter((entry: MetadataEntry) => {
      if (groupFilter !== 'All' && entry.group !== groupFilter) return false;
      if (!q) return true;
      return (
        entry.tag.toLowerCase().includes(q) ||
        entry.value.toLowerCase().includes(q) ||
        entry.group.toLowerCase().includes(q) ||
        (entry.osintRelevance?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [evidence.metadata.entries, groupFilter, searchTerm]);

  const isMetadataFiltered =
    groupFilter !== 'All' || searchTerm.trim().length > 0;

  const handleExportExifCsv = (mode: 'raw' | 'filtered' = 'raw') => {
    const entriesToExport =
      mode === 'filtered' ? filteredEntries : evidence.metadata.entries;
    if (entriesToExport.length === 0) return;
    const { csv, fileName } = buildRawExifMetadataCsv(evidence, {
      entries: entriesToExport,
      suffix: mode,
    });
    triggerFileDownload(csv, fileName, 'text/csv;charset=utf-8');
    setCsvExportedMode(mode);
    setTimeout(() => {
      setCsvExportedMode((prev) => (prev === mode ? null : prev));
    }, 1800);
  };

  const hammingResult = useMemo(() => {
    const clean = compareHash.trim();
    if (!clean || !evidence.hashes.dHash) return null;
    if (clean.length !== 16)
      return { valid: false, message: 'Enter a 16-character hex dHash or aHash.' };
    const dDist = computeHexHammingDistance(evidence.hashes.dHash, clean);
    const aDist = evidence.hashes.aHash
      ? computeHexHammingDistance(evidence.hashes.aHash, clean)
      : -1;
    if (dDist < 0) return { valid: false, message: 'Invalid hexadecimal characters.' };
    const best = aDist >= 0 ? Math.min(dDist, aDist) : dDist;
    const verdict =
      best <= 5
        ? 'Very likely identical or lightly re-encoded image'
        : best <= 12
          ? 'Possible cropped, resized, or color-graded variant'
          : 'Visually distinct image';
    return { valid: true, dDist, aDist, verdict };
  }, [compareHash, evidence.hashes.aHash, evidence.hashes.dHash]);

  const hashRows = [
    {
      key: 'sha256',
      label: 'SHA-256',
      value: evidence.hashes.sha256,
      note: 'Primary cryptographic file fingerprint (VirusTotal / threat intel)',
    },
    {
      key: 'sha1',
      label: 'SHA-1',
      value: evidence.hashes.sha1,
      note: 'Legacy archive & forensics checksum',
    },
    {
      key: 'md5',
      label: 'MD5',
      value: evidence.hashes.md5,
      note: 'Indexed by older OSINT & breach datasets',
    },
    ...(evidence.hashes.aHash
      ? [
          {
            key: 'aHash',
            label: 'Perceptual aHash (64-bit)',
            value: evidence.hashes.aHash,
            note: 'Resilient to resizing & JPEG recompression',
          },
        ]
      : []),
    ...(evidence.hashes.dHash
      ? [
          {
            key: 'dHash',
            label: 'Perceptual dHash (64-bit)',
            value: evidence.hashes.dHash,
            note: 'Gradient hash resilient to brightness & contrast shifts',
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      {/* 0a. Automatic QR Code, Barcode & Hidden Microtext Decoder */}
      {onUpdateCodeScan && (
        <CodeMicrotextScanner
          evidence={evidence}
          onUpdateCodeScan={onUpdateCodeScan}
          onScanningStateChange={onCodeScanningChange}
          onApplyCodeToQuery={onApplyCodeToQuery}
        />
      )}

      {/* 0b. Dedicated License Plate, Storefront, Billboard & Corporate Logo OCR Scanner */}
      <SpecializedOcrScanner
        evidence={evidence}
        onUpdateSpecializedOcr={onUpdateSpecializedOcr}
        onApplyLeadToQueries={onApplySpecializedLeadToQueries}
      />

      {/* 0c. Visible Text OCR & Entity OSINT Pivot Engine (always prominent for stripped-EXIF images) */}
      <TextOcrPanel
        evidence={evidence}
        isExtracting={isExtractingOcr}
        ocrError={ocrError}
        onRunVisionOcr={onRunVisionOcr}
        onUpdateOcr={onUpdateOcr}
        onApplyAllToQueries={onApplyAllOcrToQueries}
        onApplyEntityToQueries={onApplyEntityToQueries}
      />

      {/* 1. Forensic Findings Overview */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Metadata &amp; Structural Findings
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Client-side binary inspection across EXIF, TIFF IFDs, GPS, XMP XML, IPTC-IIM, and file signatures
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
              <span>{evidence.metadata.entries.length} tags parsed</span>
              <span aria-hidden="true">·</span>
              <span>{evidence.findings.length} findings</span>
            </div>
            <button
              type="button"
              data-testid="export-exif-csv-top-btn"
              disabled={evidence.metadata.entries.length === 0}
              onClick={() => handleExportExifCsv('raw')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 disabled:opacity-45 rounded-md whitespace-nowrap cursor-pointer"
              title="Download the complete raw EXIF/XMP/IPTC metadata dictionary as a CSV file"
            >
              {csvExportedMode === 'raw' ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  Exported CSV
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Export EXIF CSV
                </>
              )}
            </button>
            <button
              type="button"
              disabled={!evidence.rawBytes || evidence.rawBytes.length === 0}
              onClick={() => handleOpenHexModal(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 disabled:opacity-45 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Binary className="w-3.5 h-3.5" aria-hidden="true" />
              Raw Hex &amp; APP1 Modal
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {evidence.findings.map((finding) => {
            const severityStyle =
              finding.severity === 'high'
                ? 'text-rose-700 dark:text-rose-400'
                : finding.severity === 'medium'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-600 dark:text-slate-400';
            const glyph =
              finding.severity === 'high'
                ? '▲ Priority'
                : finding.severity === 'medium'
                  ? '◆ Caution'
                  : '● Note';

            return (
              <div
                key={finding.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`font-mono font-semibold ${severityStyle}`}>
                      {glyph}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 font-medium">
                      {finding.category}
                    </span>
                  </div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {finding.title}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
                    {finding.detail}
                  </p>
                </div>

                {finding.id === 'gps-present' && (
                  <button
                    type="button"
                    onClick={onJumpToMaps}
                    className="px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md whitespace-nowrap shrink-0 self-start cursor-pointer"
                  >
                    Open Maps &amp; Geo
                  </button>
                )}
                {(finding.id === 'editor-trace' || finding.id === 'exif-stripped') && (
                  <button
                    type="button"
                    onClick={onJumpToForensics}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap shrink-0 self-start cursor-pointer"
                  >
                    Run Visual ELA
                  </button>
                )}
                {finding.id === 'embedded-thumbnail' && evidence.metadata.embeddedThumbnail && (
                  <button
                    type="button"
                    onClick={() =>
                      document
                        .getElementById('embedded-thumbnail-panel')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }
                    className="px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 rounded-md whitespace-nowrap shrink-0 self-start cursor-pointer"
                  >
                    Compare Thumbnail
                  </button>
                )}
                {finding.id === 'trailing-bytes' && (
                  <button
                    type="button"
                    onClick={() => {
                      const trailSeg = evidence.metadata.binarySegments.find(
                        (s) => s.category === 'warning',
                      );
                      handleInspectOffsetInHex(trailSeg?.offset ?? 0);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-800 rounded-md whitespace-nowrap shrink-0 self-start cursor-pointer"
                  >
                    Inspect in Hex
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 1b. Embedded EXIF Thumbnail Comparison */}
      <EmbeddedThumbnailPanel
        evidence={evidence}
        onInspectOffsetInHex={handleInspectOffsetInHex}
      />

      {/* 2. Cryptographic & Perceptual Hashes */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Cryptographic &amp; Perceptual Hashes
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Filename origin: {evidence.filenameHeuristic.likelyOrigin} ({evidence.filenameHeuristic.confidence})
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-4 font-medium w-48">Algorithm</th>
                <th className="py-2 pr-4 font-medium">Digest</th>
                <th className="py-2 text-right font-medium w-24">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {hashRows.map((row) => (
                <tr key={row.key} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 pr-4 align-top">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{row.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {row.note}
                    </div>
                  </td>
                  <td className="py-2.5 pr-4 align-top font-mono text-slate-800 dark:text-slate-200 break-all">
                    {row.value}
                  </td>
                  <td className="py-2.5 text-right align-top">
                    <button
                      type="button"
                      onClick={() => handleCopy(row.key, row.value)}
                      aria-label={`Copy ${row.label} digest`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded cursor-pointer whitespace-nowrap"
                    >
                      {copiedKey === row.key ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Perceptual Hash Distance Comparator */}
        {evidence.hashes.dHash && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-3">
            <label
              htmlFor="hamming-compare-input"
              className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
            >
              Compare 64-bit Perceptual Hash:
            </label>
            <input
              id="hamming-compare-input"
              type="text"
              value={compareHash}
              onChange={(e) => setCompareHash(e.target.value)}
              placeholder="Paste another 16-char hex dHash/aHash to compute Hamming distance"
              className="flex-1 min-w-0 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            />
            {hammingResult && (
              <div className="text-xs font-mono text-slate-700 dark:text-slate-300">
                {hammingResult.valid ? (
                  <span>
                    dHash dist: <strong>{hammingResult.dDist}/64</strong> · {hammingResult.verdict}
                  </span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400">{hammingResult.message}</span>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. Extracted Metadata Table + Raw XMP / Strings / Raw Hex Dump Inspector */}
      <section
        id="raw-inspector-section"
        className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div
            role="tablist"
            aria-label="Binary metadata inspection views"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start"
          >
            {(
              [
                { id: 'table', label: 'Parsed Tags' },
                { id: 'xmp', label: 'Raw XMP' },
                { id: 'strings', label: `Strings (${evidence.metadata.printableStrings.length})` },
                {
                  id: 'hex',
                  label: `Raw Hex Dump · EXIF/APP1 (${evidence.metadata.binarySegments.length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={rawView === tab.id}
                data-testid={`metadata-tab-${tab.id}`}
                onClick={() => setRawView(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  rawView === tab.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.id === 'hex' && (
                  <Binary className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                )}
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {rawView === 'table' && (
              <div className="relative w-full sm:w-64">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  aria-label="Filter metadata tags"
                  placeholder="Filter tags or values..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>
            )}
            <button
              type="button"
              data-testid="export-exif-csv-btn"
              disabled={evidence.metadata.entries.length === 0}
              onClick={() => handleExportExifCsv('raw')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 disabled:opacity-45 rounded-md whitespace-nowrap cursor-pointer"
              title="Download full raw EXIF metadata dictionary as CSV"
            >
              {csvExportedMode === 'raw' ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  Exported CSV ({evidence.metadata.entries.length})
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Export EXIF CSV ({evidence.metadata.entries.length})
                </>
              )}
            </button>
            {rawView === 'table' &&
              isMetadataFiltered &&
              filteredEntries.length > 0 &&
              filteredEntries.length < evidence.metadata.entries.length && (
                <button
                  type="button"
                  data-testid="export-exif-csv-filtered-btn"
                  onClick={() => handleExportExifCsv('filtered')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap cursor-pointer"
                  title="Download only currently filtered metadata tags as CSV"
                >
                  {csvExportedMode === 'filtered' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      Exported Filtered
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      Export Filtered ({filteredEntries.length})
                    </>
                  )}
                </button>
              )}
            <button
              type="button"
              disabled={!evidence.rawBytes || evidence.rawBytes.length === 0}
              onClick={() => handleOpenHexModal(null)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 disabled:opacity-45 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              Open Hex Modal
            </button>
          </div>
        </div>

        {rawView === 'table' && (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              {groups.map((grp) => (
                <button
                  key={grp}
                  type="button"
                  onClick={() => setGroupFilter(grp)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    groupFilter === grp
                      ? 'bg-slate-900 dark:bg-sky-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {grp}
                </button>
              ))}
            </div>

            {filteredEntries.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                No metadata fields match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-medium w-24">Group</th>
                      <th className="py-2 pr-4 font-medium w-44">Tag</th>
                      <th className="py-2 pr-4 font-medium">Value</th>
                      <th className="py-2 text-right font-medium w-20">Copy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {filteredEntries.map((entry, idx) => {
                      const rowId = `meta-${entry.group}-${entry.tag}-${idx}`;
                      return (
                        <tr key={rowId} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 pr-3 font-mono text-slate-500 dark:text-slate-400 align-top whitespace-nowrap">
                            {entry.group}
                          </td>
                          <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-slate-100 align-top">
                            {entry.tag}
                          </td>
                          <td className="py-2.5 pr-4 align-top">
                            <div className="font-mono text-slate-800 dark:text-slate-200 break-words">
                              {entry.value}
                            </div>
                            {entry.osintRelevance && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {entry.osintRelevance}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 text-right align-top">
                            <button
                              type="button"
                              onClick={() => handleCopy(rowId, entry.value)}
                              aria-label={`Copy ${entry.tag}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded cursor-pointer"
                            >
                              {copiedKey === rowId ? 'Copied' : 'Copy'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {rawView === 'xmp' && (
          <div>
            {evidence.metadata.rawXmp ? (
              <pre className="p-4 bg-slate-950 text-slate-100 text-xs font-mono rounded-md overflow-x-auto max-h-96 leading-relaxed whitespace-pre-wrap break-all">
                {evidence.metadata.rawXmp}
              </pre>
            ) : (
              <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No XMP XML packet was found inside this image file.
              </p>
            )}
          </div>
        )}

        {rawView === 'strings' && (
          <div className="space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Printable ASCII sequences (length ≥ 6) extracted from binary headers and embedded segments:
            </p>
            {evidence.metadata.printableStrings.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No printable ASCII strings extracted (or remote file blocked binary access).
              </p>
            ) : (
              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md max-h-80 overflow-y-auto font-mono text-xs text-slate-800 dark:text-slate-200 space-y-1">
                {evidence.metadata.printableStrings.map((str, i) => (
                  <div key={`${i}-${str.slice(0, 12)}`} className="break-all">
                    <span className="text-slate-400 mr-2 select-none">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    {str}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {rawView === 'hex' && (
          <HexDumpViewer
            bytes={evidence.rawBytes}
            segments={evidence.metadata.binarySegments}
            fileName={evidence.name}
            jumpRequest={hexJumpRequest}
          />
        )}
      </section>

      <HexInspectorModal
        isOpen={isHexModalOpen}
        onClose={() => setIsHexModalOpen(false)}
        bytes={evidence.rawBytes}
        segments={evidence.metadata.binarySegments}
        fileName={evidence.name}
        initialOffset={hexModalOffset}
      />
    </div>
  );
}
