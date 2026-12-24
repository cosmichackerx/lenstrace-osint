import { useEffect, useMemo, useState } from 'react';
import {
  Binary,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Search,
} from 'lucide-react';
import type { BinarySegment } from '../types/osint';
import {
  extractBinarySignatures,
  searchBinaryPattern,
} from '../utils/metadataParser';

interface HexDumpViewerProps {
  bytes?: Uint8Array;
  segments: BinarySegment[];
  fileName: string;
  jumpRequest?: { offset: number; seq: number } | null;
}

const BYTES_PER_ROW = 16;

function formatHexOffset(offset: number): string {
  return `0x${offset.toString(16).toUpperCase().padStart(8, '0')}`;
}

function getCategoryStyle(
  category: BinarySegment['category'],
  isActive: boolean,
): string {
  if (isActive) {
    return 'bg-slate-900 dark:bg-sky-600 text-white border-slate-900 dark:border-sky-500';
  }
  switch (category) {
    case 'exif':
      return 'bg-sky-50 dark:bg-sky-950/50 text-sky-900 dark:text-sky-200 border-sky-200 dark:border-sky-800 hover:bg-sky-100 dark:hover:bg-sky-900/60';
    case 'thumbnail':
      return 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60';
    case 'xmp':
      return 'bg-violet-50 dark:bg-violet-950/50 text-violet-900 dark:text-violet-200 border-violet-200 dark:border-violet-800 hover:bg-violet-100 dark:hover:bg-violet-900/60';
    case 'iptc':
      return 'bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/60';
    case 'warning':
      return 'bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 border-rose-200 dark:border-rose-800 hover:bg-rose-100 dark:hover:bg-rose-900/60';
    default:
      return 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800';
  }
}

export function HexDumpViewer({
  bytes,
  segments,
  fileName,
  jumpRequest,
}: HexDumpViewerProps) {
  const [windowSize, setWindowSize] = useState<number>(512);
  const [pageStart, setPageStart] = useState<number>(0);
  const [selectedOffset, setSelectedOffset] = useState<number>(0);
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(
    segments[0]?.id ?? null,
  );
  const [offsetInput, setOffsetInput] = useState('');
  const [searchMode, setSearchMode] = useState<'ascii' | 'hex'>('ascii');
  const [searchQuery, setSearchQuery] = useState('');
  const [matchCursor, setMatchCursor] = useState(0);
  const [copiedSlice, setCopiedSlice] = useState(false);

  const totalBytes = bytes?.length ?? 0;

  // Reset pagination when file changes
  useEffect(() => {
    setPageStart(0);
    setSelectedOffset(0);
    setActiveSegmentId(segments[0]?.id ?? null);
    setSearchQuery('');
    setMatchCursor(0);
  }, [fileName, totalBytes, segments]);

  const alignOffsetToRow = (off: number) => {
    const clamped = Math.max(0, Math.min(off, Math.max(0, totalBytes - 1)));
    return Math.floor(clamped / BYTES_PER_ROW) * BYTES_PER_ROW;
  };

  const jumpToOffset = (off: number, segId?: string | null) => {
    if (totalBytes === 0) return;
    const clamped = Math.max(0, Math.min(off, totalBytes - 1));
    setSelectedOffset(clamped);
    setPageStart(alignOffsetToRow(clamped));
    if (segId !== undefined) {
      setActiveSegmentId(segId);
    } else {
      // Find most specific segment covering clamped
      const containing = segments
        .filter((s) => clamped >= s.offset && clamped < s.offset + Math.max(s.length, 1))
        .sort((a, b) => a.length - b.length);
      setActiveSegmentId(containing[0]?.id ?? null);
    }
  };

  // Honor external jump requests (e.g., "Inspect Thumbnail in Hex Viewer")
  useEffect(() => {
    if (!jumpRequest || totalBytes === 0) return;
    jumpToOffset(jumpRequest.offset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpRequest?.seq, totalBytes]);

  const searchMatches = useMemo(() => {
    if (!bytes || !searchQuery.trim()) return [];
    return searchBinaryPattern(bytes, searchQuery, searchMode, 128);
  }, [bytes, searchQuery, searchMode]);

  const searchNeedleLen = useMemo(() => {
    const t = searchQuery.trim();
    if (!t) return 0;
    if (searchMode === 'hex') {
      const clean = t.replace(/^0x/i, '').replace(/[\s,:-]+/g, '');
      return clean.length >= 2 && clean.length % 2 === 0 ? clean.length / 2 : 0;
    }
    return t.length;
  }, [searchQuery, searchMode]);

  useEffect(() => {
    setMatchCursor(0);
    if (searchMatches.length > 0) {
      jumpToOffset(searchMatches[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchMode]);

  const handleStepMatch = (dir: 1 | -1) => {
    if (searchMatches.length === 0) return;
    const nextIdx =
      (matchCursor + dir + searchMatches.length) % searchMatches.length;
    setMatchCursor(nextIdx);
    jumpToOffset(searchMatches[nextIdx]);
  };

  const handleOffsetFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = offsetInput.trim();
    if (!raw) return;
    const parsed = /^0x/i.test(raw)
      ? parseInt(raw.slice(2), 16)
      : /^[0-9a-f]+$/i.test(raw) && /[a-f]/i.test(raw)
        ? parseInt(raw, 16)
        : parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      jumpToOffset(parsed);
    }
  };

  const activeSegment = useMemo(
    () => segments.find((s) => s.id === activeSegmentId) ?? null,
    [segments, activeSegmentId],
  );

  const signatureRows = useMemo(
    () => (bytes ? extractBinarySignatures(bytes, segments) : []),
    [bytes, segments],
  );

  // Most specific owning segment for the selected byte
  const selectedOwners = useMemo(() => {
    return segments
      .filter(
        (s) =>
          selectedOffset >= s.offset &&
          selectedOffset < s.offset + Math.max(s.length, 1),
      )
      .sort((a, b) => a.length - b.length);
  }, [segments, selectedOffset]);

  // Precompute match byte offsets inside the visible window for O(1) cell lookup
  const visibleEnd = Math.min(totalBytes, pageStart + windowSize);
  const matchByteSet = useMemo(() => {
    const set = new Set<number>();
    if (searchNeedleLen <= 0 || searchMatches.length === 0) return set;
    for (const m of searchMatches) {
      if (m + searchNeedleLen <= pageStart || m >= visibleEnd) continue;
      for (let k = 0; k < searchNeedleLen; k++) {
        set.add(m + k);
      }
    }
    return set;
  }, [searchMatches, searchNeedleLen, pageStart, visibleEnd]);

  const rows = useMemo(() => {
    if (!bytes || totalBytes === 0) return [];
    const list: Array<{ rowOffset: number; slice: Uint8Array }> = [];
    for (let off = pageStart; off < visibleEnd; off += BYTES_PER_ROW) {
      list.push({
        rowOffset: off,
        slice: bytes.subarray(off, Math.min(off + BYTES_PER_ROW, visibleEnd)),
      });
    }
    return list;
  }, [bytes, totalBytes, pageStart, visibleEnd]);

  const handleCopyVisibleHex = async () => {
    if (!bytes || rows.length === 0) return;
    const text = rows
      .map(({ rowOffset, slice }) => {
        const hex = Array.from(slice)
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ')
          .padEnd(47, ' ');
        const ascii = Array.from(slice)
          .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
          .join('');
        return `${rowOffset.toString(16).toUpperCase().padStart(8, '0')}  ${hex}  |${ascii}|`;
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSlice(true);
      setTimeout(() => setCopiedSlice(false), 1600);
    } catch {
      // ignore
    }
  };

  if (!bytes || totalBytes === 0) {
    return (
      <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
        Raw binary bytes are unavailable for CORS-restricted remote URLs. Upload a local file or load a sample case to inspect marker offsets.
      </div>
    );
  }

  const selByte = bytes[selectedOffset] ?? 0;
  const hasNextByte = selectedOffset + 1 < totalBytes;
  const uint16BE = hasNextByte ? (selByte << 8) | bytes[selectedOffset + 1] : null;
  const uint16LE = hasNextByte ? selByte | (bytes[selectedOffset + 1] << 8) : null;
  const selAscii =
    selByte >= 32 && selByte <= 126 ? `'${String.fromCharCode(selByte)}'` : 'non-printable';

  return (
    <div className="space-y-4">
      {/* 1. Parsed Marker Segments Navigator */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Jump to Marker Segment ({segments.length} mapped)
          </div>
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            Total {totalBytes.toLocaleString()} bytes · Viewing{' '}
            {formatHexOffset(pageStart)}–{formatHexOffset(Math.max(pageStart, visibleEnd - 1))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-1">
          {segments.map((seg) => {
            const isActive = seg.id === activeSegmentId;
            return (
              <button
                key={seg.id}
                type="button"
                onClick={() => jumpToOffset(seg.offset, seg.id)}
                title={`${seg.name} — ${seg.detail}`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${getCategoryStyle(
                  seg.category,
                  isActive,
                )}`}
              >
                <span className="font-semibold">{seg.name}</span>
                <span className="opacity-75">
                  @0x{seg.offset.toString(16).toUpperCase()}
                </span>
                <span className="opacity-60">({seg.length.toLocaleString()}B)</span>
              </button>
            );
          })}
        </div>

        {activeSegment && (
          <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
            Active segment: <strong className="text-slate-900 dark:text-slate-100">{activeSegment.name}</strong> ·{' '}
            {activeSegment.marker} · {formatHexOffset(activeSegment.offset)} →{' '}
            {formatHexOffset(activeSegment.offset + Math.max(activeSegment.length - 1, 0))} ·{' '}
            {activeSegment.detail}
          </div>
        )}
      </div>

      {/* 1b. EXIF / APP1 Marker Offsets & Raw Byte Signatures Table */}
      {signatureRows.length > 0 && (
        <div
          data-testid="hex-signature-table"
          className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 overflow-hidden"
        >
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-100/70 dark:bg-slate-900/70">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Binary className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              EXIF / APP1 Marker Offsets &amp; Byte Signatures ({signatureRows.length})
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Click any marker to highlight raw bytes &amp; inspect offsets
            </span>
          </div>
          <div className="max-h-48 overflow-y-auto overflow-x-auto">
            <table className="w-full table-fixed text-left border-collapse text-[11px]">
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-1.5 px-2.5 font-medium w-[23%]">Marker</th>
                  <th className="py-1.5 px-2 font-medium w-[12%]">Offset</th>
                  <th className="py-1.5 px-2 font-medium w-[9%]">Size</th>
                  <th className="py-1.5 px-2 font-medium w-[22%]">Byte Signature</th>
                  <th className="py-1.5 px-2 font-medium w-[24%]">Significance</th>
                  <th className="py-1.5 px-2.5 font-medium text-right w-[10%]">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80 font-mono">
                {signatureRows.map((row) => {
                  const isActive = row.id === activeSegmentId;
                  const compactSig = row.signatureHex.split(' ').slice(0, 8).join(' ');
                  return (
                    <tr
                      key={row.id}
                      className={
                        isActive
                          ? 'bg-sky-50/90 dark:bg-sky-950/40'
                          : 'hover:bg-white dark:hover:bg-slate-900/60'
                      }
                    >
                      <td
                        className="py-1.5 px-2.5 truncate font-semibold text-slate-900 dark:text-slate-100"
                        title={row.name}
                      >
                        {row.name}
                      </td>
                      <td className="py-1.5 px-2 whitespace-nowrap text-sky-700 dark:text-sky-400 tabular-nums">
                        {row.offsetHex}
                      </td>
                      <td className="py-1.5 px-2 whitespace-nowrap text-slate-600 dark:text-slate-400 tabular-nums">
                        {row.length.toLocaleString()} B
                      </td>
                      <td
                        className="py-1.5 px-2 truncate text-emerald-700 dark:text-emerald-400"
                        title={row.signatureHex}
                      >
                        {compactSig}
                      </td>
                      <td
                        className="py-1.5 px-2 font-sans text-slate-600 dark:text-slate-300 truncate"
                        title={row.significance}
                      >
                        {row.significance}
                      </td>
                      <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => jumpToOffset(row.offset, row.id)}
                          data-testid={`sig-jump-${row.id}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-sans font-medium text-sky-800 dark:text-sky-300 bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 hover:bg-sky-50 dark:hover:bg-sky-950/60 rounded cursor-pointer"
                        >
                          <Crosshair className="w-3 h-3" aria-hidden="true" />
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. Search + Offset Jump + Pagination Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
        {/* Search Mode Toggle + Input */}
        <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0">
          <div
            role="group"
            aria-label="Binary search mode"
            className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded border border-slate-200 dark:border-slate-700 shrink-0"
          >
            <button
              type="button"
              onClick={() => setSearchMode('ascii')}
              className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap ${
                searchMode === 'ascii'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              ASCII
            </button>
            <button
              type="button"
              onClick={() => setSearchMode('hex')}
              className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap ${
                searchMode === 'hex'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Hex
            </button>
          </div>

          <div className="relative flex-1 min-w-[140px]">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label={
                searchMode === 'ascii'
                  ? 'Search ASCII text in binary'
                  : 'Search hex byte sequence in binary'
              }
              placeholder={
                searchMode === 'ascii'
                  ? 'Find ASCII (Exif, Innsbruck, Adobe)...'
                  : 'Find Hex bytes (FF E1, FF ED, 45 78)...'
              }
              className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>

          {searchQuery.trim() && (
            <div className="flex items-center gap-1 text-[11px] font-mono text-slate-600 dark:text-slate-300 shrink-0">
              <span className="tabular-nums">
                {searchMatches.length > 0
                  ? `${matchCursor + 1}/${searchMatches.length}`
                  : '0 hits'}
              </span>
              <button
                type="button"
                disabled={searchMatches.length <= 1}
                onClick={() => handleStepMatch(-1)}
                aria-label="Previous binary search match"
                className="p-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={searchMatches.length <= 1}
                onClick={() => handleStepMatch(1)}
                aria-label="Next binary search match"
                className="p-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Direct Offset Jump */}
        <form onSubmit={handleOffsetFormSubmit} className="flex items-center gap-1 shrink-0">
          <input
            type="text"
            value={offsetInput}
            onChange={(e) => setOffsetInput(e.target.value)}
            aria-label="Jump to byte offset"
            placeholder="0x0000"
            className="w-24 px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-sky-600"
          />
          <button
            type="submit"
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md cursor-pointer whitespace-nowrap"
          >
            Go
          </button>
        </form>

        {/* Window size & Pagination */}
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Hex dump window size"
            value={windowSize}
            onChange={(e) => setWindowSize(Number(e.target.value))}
            className="px-2 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md cursor-pointer"
          >
            <option value={256}>256 B</option>
            <option value={512}>512 B</option>
            <option value={1024}>1024 B</option>
          </select>

          <button
            type="button"
            disabled={pageStart <= 0}
            onClick={() => setPageStart(0)}
            className="px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            Start
          </button>
          <button
            type="button"
            disabled={pageStart <= 0}
            onClick={() => setPageStart((p) => Math.max(0, p - windowSize))}
            aria-label="Previous hex page"
            className="px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
          >
            Prev
          </button>
          <button
            type="button"
            disabled={visibleEnd >= totalBytes}
            onClick={() =>
              setPageStart((p) =>
                Math.min(alignOffsetToRow(totalBytes - 1), p + windowSize),
              )
            }
            aria-label="Next hex page"
            className="px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
          >
            Next
          </button>
          <button
            type="button"
            disabled={visibleEnd >= totalBytes}
            onClick={() =>
              setPageStart(alignOffsetToRow(Math.max(0, totalBytes - windowSize)))
            }
            className="px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            EOF
          </button>

          <button
            type="button"
            onClick={handleCopyVisibleHex}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
          >
            {copiedSlice ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Copy Slice
              </>
            )}
          </button>
        </div>
      </div>

      {/* 3. Classic 16-Byte Forensic Hex + ASCII Grid */}
      <div className="rounded-md bg-slate-950 border border-slate-800 overflow-x-auto">
        <div className="min-w-[660px] p-3 font-mono text-[11px] leading-5 text-slate-200">
          {/* Column Header */}
          <div className="flex items-center gap-4 pb-1.5 mb-1.5 border-b border-slate-800 text-slate-400 select-none">
            <span className="w-20 shrink-0">OFFSET</span>
            <span className="flex items-center gap-3 flex-1">
              <span className="grid grid-cols-8 gap-1 w-[176px]">
                {['00', '01', '02', '03', '04', '05', '06', '07'].map((h) => (
                  <span key={h} className="text-center">
                    {h}
                  </span>
                ))}
              </span>
              <span className="grid grid-cols-8 gap-1 w-[176px]">
                {['08', '09', '0A', '0B', '0C', '0D', '0E', '0F'].map((h) => (
                  <span key={h} className="text-center">
                    {h}
                  </span>
                ))}
              </span>
            </span>
            <span className="w-36 shrink-0">ASCII</span>
          </div>

          {/* Byte Rows */}
          <div className="max-h-96 overflow-y-auto space-y-0.5">
            {rows.map(({ rowOffset, slice }) => (
              <div
                key={rowOffset}
                className="flex items-center gap-4 hover:bg-slate-900/80 rounded px-0.5"
              >
                <span className="w-20 shrink-0 text-slate-500 select-none tabular-nums">
                  {rowOffset.toString(16).toUpperCase().padStart(8, '0')}
                </span>

                {/* 2x8 Hex Bytes */}
                <div className="flex items-center gap-3 flex-1">
                  {[0, 8].map((groupStart) => (
                    <div
                      key={groupStart}
                      className="grid grid-cols-8 gap-1 w-[176px]"
                    >
                      {Array.from({ length: 8 }, (_, col) => {
                        const idx = groupStart + col;
                        if (idx >= slice.length) {
                          return <span key={col} />;
                        }
                        const absOff = rowOffset + idx;
                        const byteVal = slice[idx];
                        const isSelected = absOff === selectedOffset;
                        const isMatch = matchByteSet.has(absOff);
                        const inActiveSeg =
                          activeSegment !== null &&
                          absOff >= activeSegment.offset &&
                          absOff < activeSegment.offset + activeSegment.length;
                        const isMarkerStart =
                          activeSegment !== null &&
                          (absOff === activeSegment.offset ||
                            absOff === activeSegment.offset + 1);

                        let cellClass = 'text-slate-300 hover:bg-slate-800';
                        if (isSelected) {
                          cellClass = 'bg-sky-400 text-slate-950 font-bold';
                        } else if (isMatch) {
                          cellClass = 'bg-amber-400/35 text-amber-200 font-semibold';
                        } else if (isMarkerStart) {
                          cellClass = 'bg-emerald-400/30 text-emerald-200 font-semibold';
                        } else if (inActiveSeg) {
                          cellClass = 'bg-emerald-500/12 text-emerald-100';
                        } else if (byteVal === 0x00) {
                          cellClass = 'text-slate-600 hover:bg-slate-800';
                        }

                        return (
                          <button
                            key={col}
                            type="button"
                            onClick={() => setSelectedOffset(absOff)}
                            aria-label={`Byte at offset ${formatHexOffset(absOff)}: 0x${byteVal
                              .toString(16)
                              .toUpperCase()
                              .padStart(2, '0')}`}
                            className={`text-center rounded-sm cursor-pointer transition-colors ${cellClass}`}
                          >
                            {byteVal.toString(16).toUpperCase().padStart(2, '0')}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>

                {/* Printable ASCII Column */}
                <div className="w-36 shrink-0 flex items-center">
                  {Array.from(slice, (byteVal, idx) => {
                    const absOff = rowOffset + idx;
                    const ch =
                      byteVal >= 32 && byteVal <= 126
                        ? String.fromCharCode(byteVal)
                        : '.';
                    const isSelected = absOff === selectedOffset;
                    const isMatch = matchByteSet.has(absOff);
                    const inActiveSeg =
                      activeSegment !== null &&
                      absOff >= activeSegment.offset &&
                      absOff < activeSegment.offset + activeSegment.length;

                    let chClass =
                      ch === '.' ? 'text-slate-600' : 'text-slate-300';
                    if (isSelected) {
                      chClass = 'bg-sky-400 text-slate-950 font-bold';
                    } else if (isMatch) {
                      chClass = 'bg-amber-400/35 text-amber-200';
                    } else if (inActiveSeg && ch !== '.') {
                      chClass = 'text-emerald-300';
                    }

                    return (
                      <span
                        key={idx}
                        onClick={() => setSelectedOffset(absOff)}
                        className={`w-[8.5px] text-center cursor-pointer ${chClass}`}
                      >
                        {ch}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 4. Interactive Byte Inspector Readout */}
      <div
        data-testid="hex-byte-inspector"
        className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-mono text-slate-700 dark:text-slate-300"
      >
        <span>
          Offset:{' '}
          <strong className="text-slate-900 dark:text-slate-100">
            {formatHexOffset(selectedOffset)}
          </strong>{' '}
          <span className="text-slate-500">({selectedOffset.toLocaleString()})</span>
        </span>
        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
          ·
        </span>
        <span>
          Uint8:{' '}
          <strong className="text-slate-900 dark:text-slate-100">
            0x{selByte.toString(16).toUpperCase().padStart(2, '0')}
          </strong>{' '}
          <span className="text-slate-500">
            ({selByte} / {selByte.toString(2).padStart(8, '0')})
          </span>
        </span>
        {uint16BE !== null && uint16LE !== null && (
          <>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span>
              Uint16 BE/LE:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {uint16BE} / {uint16LE}
              </strong>
            </span>
          </>
        )}
        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
          ·
        </span>
        <span>
          ASCII:{' '}
          <strong className="text-slate-900 dark:text-slate-100">{selAscii}</strong>
        </span>
        {selectedOwners.length > 0 && (
          <>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span>
              Segment:{' '}
              <strong className="text-sky-700 dark:text-sky-400">
                {selectedOwners[0].name}
              </strong>
            </span>
          </>
        )}
      </div>
    </div>
  );
}
