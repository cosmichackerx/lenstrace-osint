import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Fingerprint,
  FlaskConical,
  Layers,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { EvidenceItem } from '../types/osint';
import {
  buildCryptoHashMatrix,
  exportHashMatrixCsv,
  type HashMatrixCell,
} from '../utils/hashMatrix';
import { triggerFileDownload } from '../utils/reportExporter';

interface HashComparisonMatrixProps {
  queue: EvidenceItem[];
  activeEvidenceId: string | null;
  onSelectEvidence: (id: string) => void;
  onLoadAllSamples: () => void;
  onSynthesizeDuplicateAndCrop?: () => void;
  isLoading: boolean;
}

function shortDigest(hash: string, prefix = 10, suffix = 6): string {
  if (!hash || hash.length <= prefix + suffix + 3) return hash || '—';
  return `${hash.slice(0, prefix)}…${hash.slice(-suffix)}`;
}

export function HashComparisonMatrix({
  queue,
  activeEvidenceId,
  onSelectEvidence,
  onLoadAllSamples,
  onSynthesizeDuplicateAndCrop,
  isLoading,
}: HashComparisonMatrixProps) {
  const matrix = useMemo(() => buildCryptoHashMatrix(queue, 10), [queue]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedPair, setSelectedPair] = useState<{ row: number; col: number } | null>(null);
  const [showFullDigests, setShowFullDigests] = useState(false);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Clipboard ignored
    }
  };

  const handleExportCsv = () => {
    const csv = exportHashMatrixCsv(matrix);
    triggerFileDownload(
      csv,
      `lenstrace_sha256_md5_matrix_${queue.length}files.csv`,
      'text/csv;charset=utf-8',
    );
  };

  const inspectedCell: {
    cell: HashMatrixCell;
    rowItem: (typeof matrix.items)[number];
    colItem: (typeof matrix.items)[number];
  } | null = useMemo(() => {
    if (!selectedPair) return null;
    const rowItem = matrix.items[selectedPair.row];
    const colItem = matrix.items[selectedPair.col];
    const cell = matrix.cells[selectedPair.row]?.[selectedPair.col];
    if (!rowItem || !colItem || !cell) return null;
    return { cell, rowItem, colItem };
  }, [selectedPair, matrix]);

  return (
    <section
      data-testid="crypto-hash-matrix"
      className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Fingerprint className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
            Side-by-Side SHA-256 &amp; MD5 Cryptographic Hash Comparison Matrix
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Compare bit-for-bit SHA-256, MD5, SHA-1 digests and perceptual dHash Hamming distances across every image loaded in the batch queue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowFullDigests((v) => !v)}
            className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md cursor-pointer"
          >
            {showFullDigests ? 'Compact Hashes' : 'Show Full 64-Char SHA-256'}
          </button>
          {onSynthesizeDuplicateAndCrop && queue.length >= 1 && (
            <button
              type="button"
              data-testid="hash-matrix-synth-btn"
              onClick={onSynthesizeDuplicateAndCrop}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 hover:bg-amber-100 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
              Synthesize Exact &amp; Cropped Copy
            </button>
          )}
          {queue.length < 3 && (
            <button
              type="button"
              data-testid="hash-matrix-load-samples-btn"
              onClick={onLoadAllSamples}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              Load All 3 Samples
            </button>
          )}
          <button
            type="button"
            data-testid="hash-matrix-export-csv-btn"
            onClick={handleExportCsv}
            disabled={queue.length === 0}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-sky-400 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export CSV
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
          <div className="text-[10px] font-mono uppercase text-slate-500">Queue Images</div>
          <div
            data-testid="hash-matrix-total-count"
            className="text-base font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums"
          >
            {matrix.items.length}
          </div>
        </div>
        <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
          <div className="text-[10px] font-mono uppercase text-slate-500">Exact SHA-256 Pairs</div>
          <div
            data-testid="hash-matrix-sha256-pairs"
            className={`text-base font-mono font-bold tabular-nums ${
              matrix.exactSha256Pairs > 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {matrix.exactSha256Pairs}
          </div>
        </div>
        <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
          <div className="text-[10px] font-mono uppercase text-slate-500">Exact MD5 Pairs</div>
          <div
            data-testid="hash-matrix-md5-pairs"
            className={`text-base font-mono font-bold tabular-nums ${
              matrix.exactMd5Pairs > 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {matrix.exactMd5Pairs}
          </div>
        </div>
        <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
          <div className="text-[10px] font-mono uppercase text-slate-500">Perceptual Near</div>
          <div className="text-base font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {matrix.perceptualPairs}
          </div>
        </div>
        <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
          <div className="text-[10px] font-mono uppercase text-slate-500">Unique SHA-256</div>
          <div className="text-base font-mono font-bold text-sky-700 dark:text-sky-400 tabular-nums">
            {matrix.uniqueSha256Count}
          </div>
        </div>
      </div>

      {/* Side-by-Side Cryptographic Digest Table */}
      <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
        <table
          data-testid="hash-digest-table"
          className="w-full text-left border-collapse text-xs"
        >
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase text-slate-500 dark:text-slate-400">
              <th className="py-2 px-3"># / Evidence File</th>
              <th className="py-2 px-3">SHA-256 Digest</th>
              <th className="py-2 px-3">MD5 Digest</th>
              <th className="py-2 px-3">dHash</th>
              <th className="py-2 px-3">Match Verdict</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {matrix.items.map((item, idx) => {
              const isActive = item.id === activeEvidenceId;
              return (
                <tr
                  key={item.id}
                  className={
                    isActive
                      ? 'bg-sky-50/60 dark:bg-sky-950/30'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-950/40'
                  }
                >
                  <td className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => onSelectEvidence(item.id)}
                      className="flex items-center gap-2 text-left cursor-pointer group"
                    >
                      <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        #{idx + 1}
                      </span>
                      {item.objectUrl && (
                        <img
                          src={item.objectUrl}
                          alt={item.name}
                          className="w-7 h-7 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-sky-700 dark:group-hover:text-sky-400 truncate max-w-[180px]">
                          {item.name}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                          {item.format} · {item.width}×{item.height} · {(item.byteLength / 1024).toFixed(1)} KB
                        </div>
                      </div>
                    </button>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                    <div className="flex items-center gap-1.5">
                      <span className={showFullDigests ? 'break-all' : 'whitespace-nowrap'}>
                        {showFullDigests ? item.sha256 : shortDigest(item.sha256, 12, 8)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(`sha256-${item.id}`, item.sha256)}
                        aria-label={`Copy SHA-256 for ${item.name}`}
                        className="p-1 text-slate-400 hover:text-sky-600 cursor-pointer shrink-0"
                      >
                        {copiedKey === `sha256-${item.id}` ? (
                          <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                    <div className="flex items-center gap-1.5">
                      <span className={showFullDigests ? 'break-all' : 'whitespace-nowrap'}>
                        {showFullDigests ? item.md5 : shortDigest(item.md5, 10, 6)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(`md5-${item.id}`, item.md5)}
                        aria-label={`Copy MD5 for ${item.name}`}
                        className="p-1 text-slate-400 hover:text-sky-600 cursor-pointer shrink-0"
                      >
                        {copiedKey === `md5-${item.id}` ? (
                          <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {item.dHash}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {item.exactMatchCount > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300">
                        <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                        EXACT MATCH ({item.exactMatchCount})
                      </span>
                    ) : item.perceptualMatchCount > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300">
                        NEAR DUPLICATE ({item.perceptualMatchCount})
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300">
                        <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                        UNIQUE
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Interactive N×N Pairwise Comparison Grid */}
      {matrix.items.length >= 2 && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Pairwise N×N SHA-256 / MD5 &amp; Perceptual Comparison Grid
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any cell to inspect exact SHA-256, MD5, SHA-1, and byte-size deltas
            </span>
          </div>

          <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
            <table
              data-testid="hash-pairwise-grid"
              className="w-full text-center border-collapse text-[11px] font-mono"
            >
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                  <th className="py-2 px-2.5 text-left text-slate-500">Pair</th>
                  {matrix.items.map((col, colIdx) => (
                    <th
                      key={`col-${col.id}`}
                      className="py-2 px-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap"
                      title={col.name}
                    >
                      #{colIdx + 1} {col.name.slice(0, 12)}
                      {col.name.length > 12 ? '…' : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {matrix.items.map((row, rowIdx) => (
                  <tr key={`row-${row.id}`}>
                    <td
                      className="py-2 px-2.5 text-left font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-950/70 whitespace-nowrap"
                      title={row.name}
                    >
                      #{rowIdx + 1} {row.name.slice(0, 14)}
                      {row.name.length > 14 ? '…' : ''}
                    </td>
                    {matrix.cells[rowIdx].map((cell, colIdx) => {
                      const isSelected =
                        selectedPair?.row === rowIdx && selectedPair?.col === colIdx;
                      const cellClasses = cell.isDiagonal
                        ? 'bg-slate-100 dark:bg-slate-800/70 text-slate-400'
                        : cell.relation === 'exact-crypto'
                          ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-900 dark:text-rose-200 font-bold hover:bg-rose-200'
                          : cell.relation === 'perceptual-near'
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 font-semibold hover:bg-amber-200'
                            : 'bg-white dark:bg-slate-900 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800';
                      const label = cell.isDiagonal
                        ? 'SELF'
                        : cell.relation === 'exact-crypto'
                          ? 'SHA256+MD5'
                          : cell.relation === 'md5-collision-only'
                            ? 'MD5 ONLY'
                            : cell.dHashDistance !== null
                              ? `Δ${cell.dHashDistance}b`
                              : 'DIFF';

                      return (
                        <td key={`${row.id}-${colIdx}`} className="p-1">
                          <button
                            type="button"
                            disabled={cell.isDiagonal}
                            onClick={() => setSelectedPair({ row: rowIdx, col: colIdx })}
                            className={`w-full px-2 py-1.5 rounded text-[10px] transition-colors cursor-pointer disabled:cursor-default ${cellClasses} ${
                              isSelected ? 'ring-2 ring-sky-600' : ''
                            }`}
                          >
                            {label}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {inspectedCell && (
            <div
              data-testid="hash-pair-inspector"
              className="p-3.5 rounded-md border border-sky-300 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/30 space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Pairwise Comparison: <span className="font-mono">{inspectedCell.rowItem.name}</span> vs.{' '}
                  <span className="font-mono">{inspectedCell.colItem.name}</span>
                </span>
                <span className="font-mono text-[11px] text-sky-800 dark:text-sky-300">
                  Byte Δ: {inspectedCell.cell.byteDelta.toLocaleString()} B · dHash Δ:{' '}
                  {inspectedCell.cell.dHashDistance ?? 'N/A'} bits
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[11px]">
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  SHA-256:{' '}
                  <strong className={inspectedCell.cell.sha256Match ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}>
                    {inspectedCell.cell.sha256Match ? 'IDENTICAL' : 'DIFFERENT'}
                  </strong>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  MD5:{' '}
                  <strong className={inspectedCell.cell.md5Match ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}>
                    {inspectedCell.cell.md5Match ? 'IDENTICAL' : 'DIFFERENT'}
                  </strong>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  SHA-1:{' '}
                  <strong className={inspectedCell.cell.sha1Match ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}>
                    {inspectedCell.cell.sha1Match ? 'IDENTICAL' : 'DIFFERENT'}
                  </strong>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
