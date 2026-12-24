import { useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Barcode,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  QrCode,
  ScanLine,
  Sparkles,
  Type as TypeIcon,
} from 'lucide-react';
import type { CodeScanResult, DetectedCodeItem, EvidenceItem } from '../types/osint';
import {
  buildCodeOsintPivots,
  classifyDecodedPayload,
  extractHiddenMicrotextCandidates,
  mergeCodeScanItems,
} from '../utils/codeScanner';

interface CodeMicrotextScannerProps {
  evidence: EvidenceItem;
  onUpdateCodeScan: (result: CodeScanResult) => void;
  onScanningStateChange?: (scanning: boolean) => void;
  onApplyCodeToQuery?: (value: string) => void;
}

interface NativeBarcodeMatch {
  format?: string;
  rawValue?: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
}

type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => {
  detect: (source: CanvasImageSource) => Promise<NativeBarcodeMatch[]>;
};

async function runClientSideCodeDetection(evidence: EvidenceItem): Promise<DetectedCodeItem[]> {
  const localMicrotext = extractHiddenMicrotextCandidates(evidence);
  if (!evidence.objectUrl || evidence.corsRestricted) {
    return localMicrotext;
  }

  const decodedVisual: DetectedCodeItem[] = [];

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = evidence.objectUrl;
    });

    const maxDim = 1400;
    const natW = img.naturalWidth || evidence.width || 640;
    const natH = img.naturalHeight || evidence.height || 480;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const w = Math.max(32, Math.round(natW * scale));
    const h = Math.max(32, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return localMicrotext;

    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);

    // 1. Pure-JS QR Code scanner (works reliably across all browsers including headless Chromium)
    const qrHit = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (qrHit && qrHit.data.trim()) {
      const loc = qrHit.location;
      const xs = [
        loc.topLeftCorner.x,
        loc.topRightCorner.x,
        loc.bottomLeftCorner.x,
        loc.bottomRightCorner.x,
      ];
      const ys = [
        loc.topLeftCorner.y,
        loc.topRightCorner.y,
        loc.bottomLeftCorner.y,
        loc.bottomRightCorner.y,
      ];
      const minX = Math.max(0, Math.min(...xs));
      const maxX = Math.min(w, Math.max(...xs));
      const minY = Math.max(0, Math.min(...ys));
      const maxY = Math.min(h, Math.max(...ys));
      const classified = classifyDecodedPayload(qrHit.data);

      decodedVisual.push({
        id: `jsqr-${Date.now()}`,
        kind: 'qr',
        format: 'QR Code',
        rawValue: qrHit.data.trim(),
        payloadType: classified.payloadType,
        payloadSummary: classified.summary,
        regionHint: `Frame region (${Math.round((minX / w) * 100)}%, ${Math.round((minY / h) * 100)}%)`,
        box: {
          x: minX / w,
          y: minY / h,
          width: Math.max(0.04, (maxX - minX) / w),
          height: Math.max(0.04, (maxY - minY) / h),
        },
        confidence: 'High',
        source: 'local-jsqr',
      });
    }

    // 2. Native Web BarcodeDetector API (EAN-13, UPC-A, Code 128, PDF417, DataMatrix, Aztec, QR)
    const winWithBarcode = window as unknown as { BarcodeDetector?: BarcodeDetectorCtor };
    if (typeof winWithBarcode.BarcodeDetector === 'function') {
      try {
        const detector = new winWithBarcode.BarcodeDetector({
          formats: [
            'qr_code',
            'ean_13',
            'ean_8',
            'upc_a',
            'upc_e',
            'code_128',
            'code_39',
            'data_matrix',
            'pdf417',
            'aztec',
          ],
        });
        const detected = await detector.detect(canvas);
        detected.forEach((m, idx) => {
          const val = (m.rawValue || '').trim();
          if (!val) return;
          const fmt = (m.format || 'barcode').toUpperCase();
          const isQr = /QR/i.test(fmt);
          const classified = classifyDecodedPayload(val);
          decodedVisual.push({
            id: `native-bc-${idx}-${Date.now()}`,
            kind: isQr ? 'qr' : 'barcode',
            format: fmt.replace(/_/g, ' '),
            rawValue: val,
            payloadType: classified.payloadType,
            payloadSummary: classified.summary,
            regionHint: 'Detected visually in frame',
            box: m.boundingBox
              ? {
                  x: Math.max(0, m.boundingBox.x / w),
                  y: Math.max(0, m.boundingBox.y / h),
                  width: Math.min(1, Math.max(0.03, m.boundingBox.width / w)),
                  height: Math.min(1, Math.max(0.03, m.boundingBox.height / h)),
                }
              : undefined,
            confidence: 'High',
            source: 'native-barcode',
          });
        });
      } catch {
        // BarcodeDetector unsupported format or unavailable — fallback silently
      }
    }
  } catch {
    // Canvas pixel read unavailable — keep metadata/binary microtext candidates
  }

  return mergeCodeScanItems(decodedVisual, localMicrotext);
}

export function CodeMicrotextScanner({
  evidence,
  onUpdateCodeScan,
  onScanningStateChange,
  onApplyCodeToQuery,
}: CodeMicrotextScannerProps) {
  const [isLocalScanning, setIsLocalScanning] = useState(false);
  const [isAiScanning, setIsAiScanning] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<'all' | 'qr' | 'barcode' | 'microtext'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const autoScannedRef = useRef<string | null>(null);

  const codeScan = evidence.codeScan;

  // Automatically run client-side QR + Barcode + Hidden Microtext scan whenever a new photo becomes active
  useEffect(() => {
    if (autoScannedRef.current === evidence.id && codeScan) return;
    let cancelled = false;
    autoScannedRef.current = evidence.id;

    const runAuto = async () => {
      setIsLocalScanning(true);
      onScanningStateChange?.(true);
      try {
        const localItems = await runClientSideCodeDetection(evidence);
        if (cancelled) return;
        const merged = mergeCodeScanItems(localItems, codeScan?.items ?? []);
        const qrCount = merged.filter((i) => i.kind === 'qr').length;
        const bcCount = merged.filter((i) => i.kind === 'barcode').length;
        const microCount = merged.filter((i) => i.kind === 'microtext').length;
        onUpdateCodeScan({
          items: merged,
          summary:
            merged.length > 0
              ? `Auto-scan decoded ${qrCount} QR, ${bcCount} barcode, and ${microCount} hidden microtext artifact(s).`
              : 'Auto-scan checked frame pixels & binary headers; no QR/barcodes found locally. Run Deep Vision Scan for blurred or micro-printed text.',
          usedVisionAi: codeScan?.usedVisionAi ?? false,
          providerUsed: codeScan?.providerUsed,
          fallbackModel: codeScan?.fallbackModel,
          scannedAt: new Date().toISOString(),
        });
      } finally {
        if (!cancelled) {
          setIsLocalScanning(false);
          onScanningStateChange?.(false);
        }
      }
    };

    void runAuto();
    return () => {
      cancelled = true;
    };
  }, [evidence.id]);

  const handleDeepVisionScan = async () => {
    if (!evidence.objectUrl || evidence.corsRestricted) {
      setAiError('Vision AI scan requires local or CORS-accessible image pixels.');
      return;
    }

    setIsAiScanning(true);
    onScanningStateChange?.(true);
    setAiError(null);

    try {
      // Encode active image cleanly to JPEG base64
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not read evidence image.'));
        el.src = evidence.objectUrl;
      });
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(32, Math.round((img.naturalWidth || 640) * scale));
      canvas.height = Math.max(32, Math.round((img.naturalHeight || 480) * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      const imageBase64 = dataUrl.split(',')[1] || '';

      const resp = await fetch('/api/codes/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType: 'image/jpeg',
          fileName: evidence.name,
          metadataHint: [
            evidence.metadata.cameraModel ? `Camera: ${evidence.metadata.cameraModel}` : '',
            evidence.metadata.software ? `Software: ${evidence.metadata.software}` : '',
            evidence.metadata.city ? `Location hint: ${evidence.metadata.city}` : '',
          ]
            .filter(Boolean)
            .join(' | '),
        }),
      });

      const payload = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        result?: CodeScanResult;
      };
      if (!resp.ok || !payload.result) {
        throw new Error(payload.error || 'Vision QR & microtext scan failed.');
      }

      const merged = mergeCodeScanItems(codeScan?.items ?? [], payload.result.items);
      onUpdateCodeScan({
        ...payload.result,
        items: merged,
        usedVisionAi: true,
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Vision AI scan failed.');
    } finally {
      setIsAiScanning(false);
      onScanningStateChange?.(false);
    }
  };

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Clipboard ignored
    }
  };

  const items = codeScan?.items ?? [];
  const counts = useMemo(
    () => ({
      all: items.length,
      qr: items.filter((i) => i.kind === 'qr').length,
      barcode: items.filter((i) => i.kind === 'barcode').length,
      microtext: items.filter((i) => i.kind === 'microtext').length,
    }),
    [items],
  );

  const visibleItems = useMemo(() => {
    if (kindFilter === 'all') return items;
    return items.filter((i) => i.kind === kindFilter);
  }, [items, kindFilter]);

  return (
    <section
      data-testid="code-microtext-scanner"
      className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Auto QR Code, Barcode &amp; Hidden Microtext Decoder
            </h2>
            {isLocalScanning && (
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-sky-700 dark:text-sky-400">
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                Scanning...
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Automatically decodes QR matrices (jsQR), 1D/2D barcodes, and hidden binary/XMP microtext on load — with on-demand Vision AI recovery for skewed or blurred codes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="run-vision-code-scan-btn"
            onClick={handleDeepVisionScan}
            disabled={isAiScanning || evidence.corsRestricted}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {isAiScanning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Deep Scanning...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Deep Vision Code &amp; Microtext Scan
              </>
            )}
          </button>
        </div>
      </div>

      {/* Summary & Category Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Filter decoded codes and microtext"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'qr', label: `QR Codes (${counts.qr})` },
              { id: 'barcode', label: `Barcodes (${counts.barcode})` },
              { id: 'microtext', label: `Hidden Microtext (${counts.microtext})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={kindFilter === tab.id}
              onClick={() => setKindFilter(tab.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                kindFilter === tab.id
                  ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-400 dark:border-sky-600 text-sky-900 dark:text-sky-200'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {codeScan?.usedVisionAi && (
          <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
            Vision AI verified {codeScan.providerUsed === 'groq-fallback' ? '(Groq fallback)' : '(Gemini)'}
          </span>
        )}
      </div>

      {aiError && (
        <p role="alert" className="text-xs text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-md px-3 py-2">
          {aiError}
        </p>
      )}

      {visibleItems.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleItems.map((item) => {
            const pivots = buildCodeOsintPivots(item);
            const Icon =
              item.kind === 'qr' ? QrCode : item.kind === 'barcode' ? Barcode : TypeIcon;
            const kindStyle =
              item.kind === 'qr'
                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                : item.kind === 'barcode'
                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                  : 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800';

            return (
              <div
                key={item.id}
                data-testid={`decoded-code-card-${item.kind}`}
                className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold uppercase rounded border ${kindStyle}`}
                    >
                      <Icon className="w-3 h-3" aria-hidden="true" />
                      {item.format}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      {item.payloadType.toUpperCase()} · {item.confidence}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(item.id, item.rawValue)}
                    aria-label={`Copy decoded payload ${item.rawValue}`}
                    className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    {copiedId === item.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>

                <div className="font-mono text-xs text-slate-900 dark:text-slate-100 break-all bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5">
                  {item.rawValue}
                </div>

                <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                  {item.payloadSummary} ·{' '}
                  <span className="font-mono text-slate-500">{item.regionHint}</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {pivots.map((pv) => (
                    <a
                      key={pv.label}
                      href={pv.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:text-sky-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-sky-400 rounded transition-colors"
                    >
                      {pv.label}
                      <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                    </a>
                  ))}
                  {onApplyCodeToQuery && (
                    <button
                      type="button"
                      onClick={() => onApplyCodeToQuery(item.rawValue)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded transition-colors cursor-pointer"
                    >
                      <ScanLine className="w-2.5 h-2.5" aria-hidden="true" />
                      Send to Dorks
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="p-4 rounded-md border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 text-xs text-slate-600 dark:text-slate-400">
          {codeScan?.summary ||
            'No items matched this filter. Click "Deep Vision Code & Microtext Scan" to inspect faint or perspective-skewed visual codes.'}
        </div>
      )}
    </section>
  );
}
