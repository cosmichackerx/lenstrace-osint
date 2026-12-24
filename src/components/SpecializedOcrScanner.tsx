import { useMemo, useState } from 'react';
import {
  Building2,
  Car,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Megaphone,
  ScanSearch,
  Sparkles,
  Store,
} from 'lucide-react';
import type {
  EvidenceItem,
  SpecializedOcrCategory,
  SpecializedOcrItem,
  SpecializedOcrResult,
} from '../types/osint';
import {
  buildSpecializedLookupPivots,
  normalizeSpecializedOcrResult,
  SPECIALIZED_CATEGORY_META,
} from '../utils/specializedOcr';

interface SpecializedOcrScannerProps {
  evidence: EvidenceItem;
  onUpdateSpecializedOcr: (result: SpecializedOcrResult) => void;
  onApplyLeadToQueries: (text: string, target: 'search' | 'maps' | 'social') => void;
}

const TARGET_MODES: Array<{
  id: 'all' | SpecializedOcrCategory;
  label: string;
}> = [
  { id: 'all', label: 'All Targets' },
  { id: 'license_plate', label: 'License Plates' },
  { id: 'storefront_sign', label: 'Storefront Signs' },
  { id: 'billboard', label: 'Billboards' },
  { id: 'corporate_logo', label: 'Corporate Logos' },
];

function CategoryIcon({ category }: { category: SpecializedOcrCategory }) {
  if (category === 'license_plate') {
    return <Car className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />;
  }
  if (category === 'storefront_sign') {
    return <Store className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />;
  }
  if (category === 'billboard') {
    return <Megaphone className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />;
  }
  return <Building2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />;
}

async function encodeEvidenceImage(objectUrl: string): Promise<{ base64: string; mimeType: string }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode image for specialized OCR.'));
    el.src = objectUrl;
  });
  const maxDim = 1500;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 640) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 480) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(img, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const base64 = dataUrl.split(',')[1] ?? '';
  if (!base64) throw new Error('Failed to encode image.');
  return { base64, mimeType: 'image/jpeg' };
}

export function SpecializedOcrScanner({
  evidence,
  onUpdateSpecializedOcr,
  onApplyLeadToQueries,
}: SpecializedOcrScannerProps) {
  const [targetFilter, setTargetFilter] = useState<'all' | SpecializedOcrCategory>('all');
  const [scanFocus, setScanFocus] = useState<'all' | SpecializedOcrCategory>('all');
  const [manualInput, setManualInput] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const placeContext = useMemo(() => {
    return (
      evidence.ocr?.suggestedPlace ||
      [evidence.metadata.city, evidence.metadata.country].filter(Boolean).join(', ') ||
      ''
    );
  }, [evidence.ocr?.suggestedPlace, evidence.metadata.city, evidence.metadata.country]);

  // Auto-derive baseline detections from existing OCR/metadata if not yet scanned
  const activeResult: SpecializedOcrResult | null = useMemo(() => {
    if (evidence.specializedOcr) return evidence.specializedOcr;
    const seedText = [
      evidence.ocr?.fullText ?? '',
      evidence.metadata.headline ?? '',
      evidence.metadata.keywords.join(' '),
    ]
      .filter(Boolean)
      .join('\n');
    if (!seedText.trim()) return null;
    const det = normalizeSpecializedOcrResult({}, seedText, 'deterministic');
    return det.items.length > 0 ? det : null;
  }, [evidence.specializedOcr, evidence.ocr?.fullText, evidence.metadata.headline, evidence.metadata.keywords]);

  const counts = useMemo(() => {
    const items = activeResult?.items ?? [];
    return {
      all: items.length,
      license_plate: items.filter((i) => i.category === 'license_plate').length,
      storefront_sign: items.filter((i) => i.category === 'storefront_sign').length,
      billboard: items.filter((i) => i.category === 'billboard').length,
      corporate_logo: items.filter((i) => i.category === 'corporate_logo').length,
    };
  }, [activeResult]);

  const filteredItems = useMemo(() => {
    const items = activeResult?.items ?? [];
    if (targetFilter === 'all') return items;
    return items.filter((i) => i.category === targetFilter);
  }, [activeResult, targetFilter]);

  const handleRunVisionSpecializedScan = async () => {
    if (evidence.corsRestricted || !evidence.objectUrl || isScanning) return;
    setIsScanning(true);
    setScanError(null);
    try {
      const encoded = await encodeEvidenceImage(evidence.objectUrl);
      const res = await fetch('/api/ocr/specialized', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: encoded.base64,
          mimeType: encoded.mimeType,
          focusCategory: scanFocus,
          fileName: evidence.name,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: Partial<SpecializedOcrResult>;
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || `Specialized OCR failed (HTTP ${res.status}).`);
      }
      const normalized = normalizeSpecializedOcrResult(
        data.result,
        [evidence.ocr?.fullText ?? '', manualInput].filter(Boolean).join('\n'),
        'vision-ai',
      );
      onUpdateSpecializedOcr(normalized);
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Specialized plate/sign/billboard/logo OCR scan failed.',
      );
    } finally {
      setIsScanning(false);
    }
  };

  const handleParseManualTargets = () => {
    const combined = [manualInput, evidence.ocr?.fullText ?? ''].filter(Boolean).join('\n');
    if (!combined.trim()) return;
    const normalized = normalizeSpecializedOcrResult(
      { items: evidence.specializedOcr?.items ?? [] },
      combined,
      evidence.specializedOcr?.source === 'vision-ai' ? 'vision-ai' : 'deterministic',
    );
    onUpdateSpecializedOcr(normalized);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const handleSendToQueryBuilder = (item: SpecializedOcrItem) => {
    const target: 'search' | 'maps' | 'social' =
      item.category === 'storefront_sign' ? 'maps' : 'search';
    onApplyLeadToQueries(item.text, target);
  };

  return (
    <section
      aria-labelledby="specialized-ocr-heading"
      data-testid="specialized-ocr-scanner"
      className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <h2
              id="specialized-ocr-heading"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              License Plate, Storefront, Billboard &amp; Corporate Logo OCR Scanner
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Dedicated multi-target optical scanner with automated OSINT lookup pivots (PlatesMania, Google Maps, OpenCorporates, Trademark &amp; Ad Campaign dorks)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label htmlFor="specialized-ocr-focus" className="sr-only">
            OCR scan target mode
          </label>
          <select
            id="specialized-ocr-focus"
            value={scanFocus}
            onChange={(e) => setScanFocus(e.target.value as 'all' | SpecializedOcrCategory)}
            disabled={isScanning}
            className="px-2.5 py-2 text-xs text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-sky-600"
          >
            <option value="all">Scan All 4 Targets</option>
            <option value="license_plate">Focus: License Plates</option>
            <option value="storefront_sign">Focus: Storefront Signs</option>
            <option value="billboard">Focus: Billboards</option>
            <option value="corporate_logo">Focus: Corporate Logos</option>
          </select>

          <button
            type="button"
            disabled={isScanning || evidence.corsRestricted}
            onClick={() => void handleRunVisionSpecializedScan()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isScanning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Scanning Targets...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Scan Plates, Signs &amp; Logos
              </>
            )}
          </button>
        </div>
      </div>

      {scanError && (
        <div
          role="alert"
          className="px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-md"
        >
          {scanError} You can still enter observed plate numbers, storefront names, billboard slogans, or logos below to generate automated lookup pivots immediately.
        </div>
      )}

      {/* Manual / Instant Offline Parser Bar */}
      <div className="flex flex-col sm:flex-row gap-2">
        <label htmlFor="specialized-ocr-manual-input" className="sr-only">
          Manual license plate, storefront sign, billboard, or corporate logo input
        </label>
        <input
          id="specialized-ocr-manual-input"
          type="text"
          value={manualInput}
          onChange={(e) => setManualInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleParseManualTargets();
            }
          }}
          placeholder="Type observed clues to test instant lookup pivots (e.g. Plate TI-482-KL · Innsbruck HBF · ÖBB · Billboard: Grand Opening +43 512 5550)"
          className="flex-1 min-w-0 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
        />
        <button
          type="button"
          onClick={handleParseManualTargets}
          disabled={!manualInput.trim() && !evidence.ocr?.fullText}
          className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-45 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          Parse &amp; Build Pivots
        </button>
      </div>

      {/* Category Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Filter specialized OCR detections"
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg"
        >
          {TARGET_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setTargetFilter(m.id)}
              aria-pressed={targetFilter === m.id}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                targetFilter === m.id
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {m.label} ({counts[m.id]})
            </button>
          ))}
        </div>

        {activeResult && (
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Source: {activeResult.source === 'vision-ai' ? 'Vision OCR' : 'Deterministic Parser'}
          </span>
        )}
      </div>

      {/* Results List with Automated Lookup Pivots */}
      {filteredItems.length === 0 ? (
        <div className="p-6 text-center bg-slate-50 dark:bg-slate-950 border border-dashed border-slate-200 dark:border-slate-800 rounded-md space-y-1">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            No {targetFilter === 'all' ? 'plates, storefront signs, billboards, or corporate logos' : SPECIALIZED_CATEGORY_META[targetFilter].shortLabel.toLowerCase()} detected yet
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Click &ldquo;Scan Plates, Signs &amp; Logos&rdquo; to inspect pixels with Vision OCR, or enter observed text above to generate instant lookup pivots.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {filteredItems.map((item) => {
            const pivots = buildSpecializedLookupPivots(item, placeContext);
            const meta = SPECIALIZED_CATEGORY_META[item.category];
            return (
              <div key={item.id} className="py-3.5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <CategoryIcon category={item.category} />
                      <span className="font-medium text-slate-600 dark:text-slate-400">
                        {meta.shortLabel}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                        ·
                      </span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                        {item.text}
                      </span>
                      {item.translatedText && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span className="text-slate-600 dark:text-slate-300 italic">
                            &ldquo;{item.translatedText}&rdquo;
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{item.regionOrBrandHint || meta.label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Confidence: {item.confidence}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        Legibility: {item.legibility.replace('_', ' ')}
                      </span>
                    </div>

                    {item.notes && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        {item.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSendToQueryBuilder(item)}
                      className="px-2.5 py-1 text-[11px] font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded whitespace-nowrap cursor-pointer"
                    >
                      Use in Stage 5 Queries
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(item.id, item.text)}
                      aria-label={`Copy ${item.text}`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded whitespace-nowrap cursor-pointer"
                    >
                      {copiedId === item.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Automated Lookup Pivots Strip */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mr-1">
                    Auto Lookup Pivots:
                  </span>
                  {pivots.map((piv) => (
                    <a
                      key={`${item.id}-${piv.platform}`}
                      href={piv.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={piv.purpose}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/60 hover:text-sky-800 dark:hover:text-sky-300 rounded whitespace-nowrap transition-colors"
                    >
                      {piv.platform}
                      <ExternalLink className="w-2.5 h-2.5 opacity-70" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
