import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Lock,
  LockOpen,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  EvidenceItem,
  GeneratedPivotQuery,
  PivotStatus,
  QueryBuilderParams,
  ReverseEngineEntry,
  SavedCaseRecord,
} from '../types/osint';
import {
  collectCaseCoordinates,
  generateCaseZipBlob,
  generateStandardizedPdfBlob,
  prepareEvidencePreviews,
  triggerBlobDownload,
} from '../utils/archiveExporter';
import {
  buildBatchRawExifMetadataCsv,
  triggerFileDownload,
} from '../utils/reportExporter';
import type { ExportToastState } from './ExportToast';

interface ExportDossierModalProps {
  isOpen: boolean;
  onClose: () => void;
  evidence: EvidenceItem | null;
  queue: EvidenceItem[];
  queryParams: QueryBuilderParams;
  reverseMatrix: ReverseEngineEntry[];
  allPivots: GeneratedPivotQuery[];
  pivotStatuses: Record<string, PivotStatus>;
  notes: string;
  savedCases: SavedCaseRecord[];
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onExportHtmlLaunchpad: () => void;
  onSaveCurrentCase: () => void;
  onRestoreCase: (record: SavedCaseRecord) => void;
  onDeleteSavedCase: (id: string) => void;
  onNotifyExport?: (toast: ExportToastState | null) => void;
  onEmitExportTelemetry?: (
    action: 'start' | 'done' | 'error',
    message: string,
    activeClientThreads: number,
  ) => void;
}

const ARCHIVE_MANIFEST_FILES = [
  'dossier_report.pdf',
  'previews/<source>_preview.jpg',
  'source_evidence/<original>',
  'dossier_report.md',
  'investigation_notes.txt',
  'forensic_findings.csv',
  'ocr_extractions.txt',
  'ocr_entities.csv',
  'specialized_targets.csv',
  'map_coordinates.geojson',
  'map_coordinates.csv',
  'dossier_data.json',
  'launchpad.html',
  'manifest.json',
];

export function ExportDossierModal({
  isOpen,
  onClose,
  evidence,
  queue,
  queryParams,
  reverseMatrix,
  allPivots,
  pivotStatuses,
  notes,
  savedCases,
  onExportMarkdown,
  onExportJson,
  onExportHtmlLaunchpad,
  onSaveCurrentCase,
  onRestoreCase,
  onDeleteSavedCase,
  onNotifyExport,
  onEmitExportTelemetry,
}: ExportDossierModalProps) {
  const [scope, setScope] = useState<'active' | 'batch'>('active');
  const [encryptAes256, setEncryptAes256] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [compilingMessage, setCompilingMessage] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);

  const effectiveItems = useMemo(() => {
    if (!evidence) return [];
    return scope === 'batch' && queue.length > 0 ? queue : [evidence];
  }, [evidence, queue, scope]);

  const summaryCounts = useMemo(() => {
    if (effectiveItems.length === 0) {
      return { findings: 0, ocrLeads: 0, coords: 0 };
    }
    const findings = effectiveItems.reduce((acc, it) => acc + it.findings.length, 0);
    const ocrLeads = effectiveItems.reduce(
      (acc, it) =>
        acc +
        (it.ocr?.entities.length ?? 0) +
        (it.specializedOcr?.items.length ?? 0),
      0,
    );
    const coords = collectCaseCoordinates(effectiveItems, queryParams).records.length;
    return { findings, ocrLeads, coords };
  }, [effectiveItems, queryParams]);

  if (!isOpen) return null;

  const totalExifTagCount = effectiveItems.reduce(
    (acc, it) => acc + it.metadata.entries.length,
    0,
  );

  const handleDownloadRawExifCsv = () => {
    if (effectiveItems.length === 0) return;
    setExportError(null);
    const { csv, fileName, rowCount } = buildBatchRawExifMetadataCsv(effectiveItems);
    triggerFileDownload(csv, fileName, 'text/csv;charset=utf-8');
    const summaryText = `Raw EXIF metadata CSV downloaded (${rowCount} ${
      rowCount === 1 ? 'tag' : 'tags'
    } across ${effectiveItems.length} ${effectiveItems.length === 1 ? 'photo' : 'photos'}).`;
    setExportSuccess(summaryText);
    onNotifyExport?.({
      id: Date.now(),
      state: 'success',
      format: 'pdf',
      title: 'Raw EXIF Metadata CSV Ready',
      detail: `${rowCount} tags exported`,
      fileName,
    });
  };

  const handleDownloadPdf = async () => {
    if (!evidence || isExportingPdf) return;
    const toastId = Date.now();
    setExportError(null);
    setExportSuccess(null);
    setIsExportingPdf(true);
    setCompilingMessage(
      `Compiling Standardized PDF Dossier for ${effectiveItems.length} ${
        effectiveItems.length === 1 ? 'photo' : 'photos'
      }...`,
    );
    onNotifyExport?.({
      id: toastId,
      state: 'compiling',
      format: 'pdf',
      title: 'Compiling Standardized PDF Dossier',
      detail: 'Embedding source preview, EXIF thumbnail, hashes, OCR leads, coordinates & AI verdict...',
    });
    onEmitExportTelemetry?.(
      'start',
      `Compiling Standardized PDF Dossier (${effectiveItems.length} photo${effectiveItems.length === 1 ? '' : 's'} + source preview)...`,
      1,
    );

    try {
      // Yield briefly so the animated compilation spinner renders cleanly before synchronous jsPDF work
      await new Promise((resolve) => window.setTimeout(resolve, 200));
      const previewImages = await prepareEvidencePreviews(effectiveItems);

      const pdf = generateStandardizedPdfBlob({
        activeEvidence: evidence,
        items: effectiveItems,
        scope,
        params: queryParams,
        reverseEngines: reverseMatrix,
        pivots: allPivots,
        pivotStatuses,
        notes,
        previewImages,
      });
      triggerBlobDownload(pdf.blob, pdf.fileName);
      const previewCount = Object.keys(previewImages).length;
      const summaryText = `Standardized PDF downloaded (${pdf.pageCount} ${
        pdf.pageCount === 1 ? 'page' : 'pages'
      }, ${previewCount} source ${previewCount === 1 ? 'preview' : 'previews'} embedded, ${(
        pdf.bytes.byteLength / 1024
      ).toFixed(1)} KB).`;
      setExportSuccess(summaryText);
      onNotifyExport?.({
        id: toastId,
        state: 'success',
        format: 'pdf',
        title: 'Standardized PDF Dossier Ready',
        detail: `${pdf.pageCount} ${pdf.pageCount === 1 ? 'page' : 'pages'} · ${previewCount} source preview · ${(
          pdf.bytes.byteLength / 1024
        ).toFixed(1)} KB`,
        fileName: pdf.fileName,
      });
      onEmitExportTelemetry?.('done', summaryText, 0);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to generate PDF case dossier.';
      setExportError(msg);
      onNotifyExport?.({
        id: toastId,
        state: 'error',
        format: 'pdf',
        title: 'PDF Compilation Failed',
        detail: msg,
      });
      onEmitExportTelemetry?.('error', msg, 0);
    } finally {
      setIsExportingPdf(false);
      setCompilingMessage(null);
    }
  };

  const handleDownloadZip = async () => {
    if (!evidence || isExportingZip) return;
    setExportError(null);
    setExportSuccess(null);

    if (encryptAes256) {
      const trimmed = password.trim();
      if (trimmed.length < 6) {
        setExportError(
          'Enter an encryption passphrase of at least 6 characters (or switch to Standard Unencrypted ZIP).',
        );
        return;
      }
      if (password !== confirmPassword) {
        setExportError('Encryption passphrases do not match. Re-enter both fields.');
        return;
      }
    }

    const toastId = Date.now();
    setIsExportingZip(true);
    setCompilingMessage(
      encryptAes256
        ? `Packaging & encrypting ${ARCHIVE_MANIFEST_FILES.length} forensic files with WinZip AES-256...`
        : `Packaging ${ARCHIVE_MANIFEST_FILES.length} forensic files into ZIP archive...`,
    );
    onNotifyExport?.({
      id: toastId,
      state: 'compiling',
      format: 'zip',
      title: encryptAes256 ? 'Encrypting AES-256 Forensic Archive' : 'Packaging Forensic ZIP Archive',
      detail: `Bundling PDF, source preview image(s), CSV, GeoJSON, OCR & SHA-256 manifest...`,
    });
    onEmitExportTelemetry?.(
      'start',
      `${encryptAes256 ? 'Encrypting AES-256' : 'Packaging Standard'} ZIP archive with source preview image(s)...`,
      1,
    );

    try {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      const previewImages = await prepareEvidencePreviews(effectiveItems);
      const result = await generateCaseZipBlob(
        {
          activeEvidence: evidence,
          items: effectiveItems,
          scope,
          params: queryParams,
          reverseEngines: reverseMatrix,
          pivots: allPivots,
          pivotStatuses,
          notes,
          previewImages,
        },
        {
          password,
          encryptAes256,
        },
      );
      triggerBlobDownload(result.blob, result.fileName);
      const summaryText = `${result.encrypted ? 'AES-256 Encrypted ZIP' : 'Standard ZIP'} downloaded (${
        result.fileCount
      } files incl. source preview, ${(result.byteLength / 1024).toFixed(1)} KB).`;
      setExportSuccess(summaryText);
      onNotifyExport?.({
        id: toastId,
        state: 'success',
        format: 'zip',
        title: result.encrypted
          ? 'AES-256 Encrypted ZIP Downloaded'
          : 'Forensic ZIP Archive Downloaded',
        detail: `${result.fileCount} files incl. source preview · ${(result.byteLength / 1024).toFixed(
          1,
        )} KB`,
        fileName: result.fileName,
      });
      onEmitExportTelemetry?.('done', summaryText, 0);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to build ZIP evidence archive.';
      setExportError(msg);
      onNotifyExport?.({
        id: toastId,
        state: 'error',
        format: 'zip',
        title: 'ZIP Archive Export Failed',
        detail: msg,
      });
      onEmitExportTelemetry?.('error', msg, 0);
    } finally {
      setIsExportingZip(false);
      setCompilingMessage(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
    >
      <div className="surface-card w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2
              id="export-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Export Investigation Dossier &amp; Encrypted Archive
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Download standardized PDF dossiers, AES-256 password-protected ZIP bundles (notes, forensics, OCR, GeoJSON/CSV map coordinates), or local case snapshots
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto">
          {evidence ? (
            <>
              {/* Scope Selector & Live Evidence Summary with Source Preview Thumbnail */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-3 min-w-0">
                  {evidence.objectUrl && (
                    <img
                      src={evidence.objectUrl}
                      alt={`Source preview for ${evidence.name}`}
                      data-testid="export-source-preview"
                      className="w-14 h-10 object-cover rounded border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
                    />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      Active Evidence: {evidence.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      Source preview included · {summaryCounts.findings} findings · {summaryCounts.ocrLeads} OCR leads ·{' '}
                      {summaryCounts.coords} coords
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {queue.length > 1 && (
                    <div
                      role="group"
                      aria-label="Export scope"
                      className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => setScope('active')}
                        aria-pressed={scope === 'active'}
                        className={`px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                          scope === 'active'
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        Active Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => setScope('batch')}
                        aria-pressed={scope === 'batch'}
                        className={`px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                          scope === 'batch'
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        All Queued ({queue.length})
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={onSaveCurrentCase}
                    className="px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Save Snapshot
                  </button>
                </div>
              </div>

              {/* Sleek Animated Compilation Spinner & Status Feedback (single unified slot) */}
              <AnimatePresence mode="wait">
                {(isExportingPdf || isExportingZip) && compilingMessage ? (
                  <motion.div
                    key="compiling-banner"
                    data-testid="export-compiling-spinner"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.14 }}
                    className="p-3.5 bg-sky-50/90 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 rounded-md flex items-center gap-3"
                  >
                    <div className="relative w-7 h-7 shrink-0 flex items-center justify-center">
                      <motion.span
                        animate={{ rotate: 360 }}
                        transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
                        className="absolute inset-0 rounded-full border-2 border-sky-200 dark:border-sky-900 border-t-sky-600 dark:border-t-sky-400"
                        aria-hidden="true"
                      />
                      <motion.span
                        animate={{ rotate: -360 }}
                        transition={{ repeat: Infinity, duration: 1.6, ease: 'linear' }}
                        className="absolute inset-1 rounded-full border-2 border-transparent border-b-emerald-500"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-sky-950 dark:text-sky-100">
                        {compilingMessage}
                      </div>
                      <div className="text-[11px] text-sky-700/80 dark:text-sky-300/80">
                        Running 100% locally in your browser — download starts automatically.
                      </div>
                    </div>
                  </motion.div>
                ) : exportError ? (
                  <motion.div
                    key="error-banner"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    role="alert"
                    data-testid="export-error-banner"
                    className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-md text-xs text-rose-800 dark:text-rose-300"
                  >
                    {exportError}
                  </motion.div>
                ) : exportSuccess ? (
                  <motion.div
                    key="success-banner"
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    role="status"
                    data-testid="export-success-banner"
                    className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-md text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{exportSuccess}</span>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              {/* Primary Export Packages: Standardized PDF + Encrypted ZIP Archive */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. Standardized PDF Dossier */}
                <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50/70 dark:bg-slate-950 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <FileText className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                        Standardized PDF Dossier
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        .pdf · A4
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Multi-page, page-numbered OSINT case report formatted for archival review and briefing handoffs.
                    </p>
                    <ul className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1 pt-1">
                      <li>· Embedded source evidence preview &amp; EXIF IFD1 thumbnail</li>
                      <li>· Cryptographic (SHA-256/SHA-1/MD5) &amp; perceptual hashes</li>
                      <li>· Map coordinates (Decimal, DMS, Geohash &amp; Maidenhead)</li>
                      <li>· Forensic findings, OCR leads, AI verdict &amp; analyst notes</li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={isExportingPdf}
                    onClick={() => void handleDownloadPdf()}
                    data-testid="export-pdf-button"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                  >
                    {isExportingPdf ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        Building PDF Dossier...
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        Download Standardized PDF
                      </>
                    )}
                  </button>
                </div>

                {/* 2. AES-256 Encrypted ZIP Evidence Bundle */}
                <div className="p-4 border border-sky-200 dark:border-sky-900 rounded-lg bg-slate-50/70 dark:bg-slate-950 flex flex-col justify-between gap-3">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <Archive className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                        Case Evidence ZIP Archive
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setEncryptAes256((v) => !v);
                          setExportError(null);
                        }}
                        aria-pressed={encryptAes256}
                        data-testid="toggle-zip-encryption"
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer transition-colors ${
                          encryptAes256
                            ? 'bg-sky-50 dark:bg-sky-950/70 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-300'
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {encryptAes256 ? (
                          <>
                            <Lock className="w-3 h-3" aria-hidden="true" />
                            AES-256 ON
                          </>
                        ) : (
                          <>
                            <LockOpen className="w-3 h-3" aria-hidden="true" />
                            Unencrypted
                          </>
                        )}
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Packages the PDF dossier, source preview JPEG &amp; original evidence file, notes, findings CSV, OCR transcripts, GeoJSON &amp; CSV map coordinates, HTML launchpad, and SHA-256 manifest locally.
                    </p>

                    {encryptAes256 && (
                      <div className="space-y-2 pt-0.5">
                        <div className="relative">
                          <label htmlFor="zip-passphrase" className="sr-only">
                            Archive encryption passphrase
                          </label>
                          <input
                            id="zip-passphrase"
                            data-testid="zip-passphrase-input"
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              setExportError(null);
                            }}
                            placeholder="Archive passphrase (min 6 chars)"
                            autoComplete="new-password"
                            className="w-full px-2.5 py-1.5 pr-8 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'Hide passphrase' : 'Show passphrase'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            {showPassword ? (
                              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>

                        <div>
                          <label htmlFor="zip-passphrase-confirm" className="sr-only">
                            Confirm encryption passphrase
                          </label>
                          <input
                            id="zip-passphrase-confirm"
                            data-testid="zip-passphrase-confirm"
                            type={showPassword ? 'text' : 'password'}
                            value={confirmPassword}
                            onChange={(e) => {
                              setConfirmPassword(e.target.value);
                              setExportError(null);
                            }}
                            placeholder="Confirm passphrase"
                            autoComplete="new-password"
                            className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
                          />
                        </div>
                      </div>
                    )}

                    <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 leading-relaxed">
                      Includes {ARCHIVE_MANIFEST_FILES.length} files:{' '}
                      {ARCHIVE_MANIFEST_FILES.slice(0, 6).join(', ')} +{' '}
                      {ARCHIVE_MANIFEST_FILES.length - 6} more (with SHA-256 manifest)
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isExportingZip}
                    onClick={() => void handleDownloadZip()}
                    data-testid="export-zip-button"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-700 hover:bg-slate-800 dark:hover:bg-sky-600 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                  >
                    {isExportingZip ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        Encrypting &amp; Packaging ZIP...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        {encryptAes256
                          ? 'Download AES-256 Encrypted ZIP'
                          : 'Download Standard ZIP Archive'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Single-File Quick Exports */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Single-File Quick Exports
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <button
                    type="button"
                    data-testid="export-modal-exif-csv-btn"
                    onClick={handleDownloadRawExifCsv}
                    disabled={totalExifTagCount === 0}
                    className="p-3 text-left border border-emerald-200 dark:border-emerald-800 hover:border-emerald-500 dark:hover:border-emerald-500 rounded-md bg-emerald-50/60 dark:bg-emerald-950/30 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 disabled:opacity-45 transition-colors cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-emerald-950 dark:text-emerald-200">
                      <span>Raw EXIF CSV</span>
                      <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                    </div>
                    <p className="text-[11px] text-emerald-900/80 dark:text-emerald-300/80">
                      Raw EXIF/XMP/IPTC dictionary ({totalExifTagCount} tags · .csv)
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={onExportMarkdown}
                    className="p-3 text-left border border-slate-200 dark:border-slate-700 hover:border-sky-500 dark:hover:border-sky-500 rounded-md bg-slate-50/70 dark:bg-slate-950 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <span>Markdown Dossier</span>
                      <Download className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Findings, OCR leads, hashes, notes &amp; pivot links (.md)
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={onExportJson}
                    className="p-3 text-left border border-slate-200 dark:border-slate-700 hover:border-sky-500 dark:hover:border-sky-500 rounded-md bg-slate-50/70 dark:bg-slate-950 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <span>Structured JSON</span>
                      <Download className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Machine-readable metadata, OCR entities &amp; query state (.json)
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={onExportHtmlLaunchpad}
                    className="p-3 text-left border border-slate-200 dark:border-slate-700 hover:border-sky-500 dark:hover:border-sky-500 rounded-md bg-slate-50/70 dark:bg-slate-950 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <span>HTML Launchpad</span>
                      <Download className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Standalone bookmark page with all reverse &amp; dork links (.html)
                    </p>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Load an image first to export a dossier.
            </p>
          )}

          {/* Saved Local Case Snapshots */}
          <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-baseline justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Saved Local Case Snapshots ({savedCases.length})
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Stored in browser localStorage
              </span>
            </div>

            {savedCases.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-md">
                No saved snapshots yet. Click &ldquo;Save Snapshot&rdquo; above to keep case parameters and pivot checklists.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                {savedCases.map((rec) => {
                  const leads = Object.values(rec.pivotStatuses).filter((s) => s === 'lead').length;
                  const checked = Object.values(rec.pivotStatuses).filter((s) => s !== 'pending').length;
                  return (
                    <div
                      key={rec.id}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {rec.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {new Date(rec.savedAt).toLocaleString()} · {checked} checked · {leads} leads
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRestoreCase(rec)}
                          className="px-2.5 py-1 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded cursor-pointer"
                        >
                          Restore Params
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSavedCase(rec.id)}
                          aria-label={`Delete saved case ${rec.name}`}
                          className="p-1.5 text-slate-500 hover:text-rose-700 dark:hover:text-rose-400 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
