import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Car,
  CheckCircle2,
  ExternalLink,
  Loader2,
  ScanFace,
  Sparkles,
  Store,
  Tag,
  UserCheck,
} from 'lucide-react';
import type { EvidenceItem } from '../types/osint';
import {
  buildFaceOsintPivots,
  validateLicensePlateFormat,
  type FaceObjectIntelResult,
} from '../utils/plateAndIntel';
import { RadarSweepBadge, WorkspaceHeaderRadarBar } from './RadarSweepBadge';

interface FaceObjectIntelPanelProps {
  evidence: EvidenceItem | null;
  queue: EvidenceItem[];
  onSaveIntelResult: (evidenceId: string, result: FaceObjectIntelResult) => void;
  onSelectEvidence: (id: string) => void;
  isTelemetryActive?: boolean;
}

const SAMPLE_PLATES = [
  { plate: 'IL-482-KT', hint: 'Austria (Tyrol)' },
  { plate: 'M-AB 1234', hint: 'Germany (Munich)' },
  { plate: 'AB12 CDE', hint: 'United Kingdom' },
  { plate: '34 ABC 123', hint: 'Turkey (Istanbul)' },
  { plate: '7TRJ241', hint: 'US (California)' },
];

async function imageUrlToBase64(objectUrl: string): Promise<{ imageBase64: string; mimeType: string }> {
  const res = await fetch(objectUrl);
  const blob = await res.blob();
  const mimeType = blob.type || 'image/jpeg';
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image data for Vision AI scan.'));
    reader.readAsDataURL(blob);
  });
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  return { imageBase64: base64, mimeType };
}

export function FaceObjectIntelPanel({
  evidence,
  queue,
  onSaveIntelResult,
  onSelectEvidence,
  isTelemetryActive = false,
}: FaceObjectIntelPanelProps) {
  const [subTab, setSubTab] = useState<'objects' | 'faces'>('objects');
  const [plateInput, setPlateInput] = useState('IL-482-KT');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const intel = evidence?.faceObjectIntel ?? null;

  const plateValidation = useMemo(
    () => validateLicensePlateFormat(plateInput),
    [plateInput],
  );

  // Combine deterministic OCR plates/logos/brands with Vision AI results
  const extractedPlates = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    const add = (val?: string) => {
      const t = (val || '').trim();
      if (!t || seen.has(t.toUpperCase())) return;
      seen.add(t.toUpperCase());
      list.push(t);
    };
    evidence?.specializedOcr?.items
      ?.filter((i) => i.category === 'license_plate')
      .forEach((i) => add(i.text));
    intel?.vehicles.forEach((v) => {
      if (v.plateText && v.plateText.length >= 3) add(v.plateText);
    });
    return list;
  }, [evidence?.specializedOcr, intel?.vehicles]);

  const combinedBrands = useMemo(() => {
    const rows: Array<{
      name: string;
      category: string;
      context: string;
      confidence: string;
      source: string;
    }> = [];
    intel?.brandsAndLogos.forEach((b) =>
      rows.push({
        name: b.name,
        category: b.category,
        context: b.context,
        confidence: b.confidence,
        source: 'Vision AI',
      }),
    );
    evidence?.specializedOcr?.items
      ?.filter((i) => i.category !== 'license_plate')
      .forEach((i) => {
        if (!rows.some((r) => r.name.toLowerCase() === i.text.toLowerCase())) {
          rows.push({
            name: i.text,
            category:
              i.category === 'storefront_sign'
                ? 'Storefront'
                : i.category === 'corporate_logo'
                  ? 'Corporate Logo'
                  : 'Billboard',
            context: i.regionOrBrandHint || i.notes,
            confidence: i.confidence,
            source: 'Specialized OCR',
          });
        }
      });
    return rows;
  }, [intel?.brandsAndLogos, evidence?.specializedOcr]);

  const batchFaceClusterSummary = useMemo(() => {
    const clusters = new Map<string, string[]>();
    for (const item of queue) {
      for (const person of item.faceObjectIntel?.facesAndPeople ?? []) {
        const key = person.clusterHint || person.label;
        const arr = clusters.get(key) ?? [];
        if (!arr.includes(item.name)) arr.push(item.name);
        clusters.set(key, arr);
      }
    }
    return Array.from(clusters.entries()).map(([cluster, files]) => ({ cluster, files }));
  }, [queue]);

  const facePivots = useMemo(() => {
    const firstClothing = intel?.facesAndPeople?.[0]?.clothingAndAccessories;
    return buildFaceOsintPivots(firstClothing);
  }, [intel?.facesAndPeople]);

  const handleRunVisionScan = async () => {
    if (!evidence || scanning) return;
    setScanning(true);
    setScanError(null);
    try {
      const { imageBase64, mimeType } = await imageUrlToBase64(evidence.objectUrl);
      const contextLines = [
        evidence.metadata.city ? `EXIF City: ${evidence.metadata.city}` : '',
        evidence.metadata.country ? `EXIF Country: ${evidence.metadata.country}` : '',
        evidence.ocr?.fullText ? `OCR: ${evidence.ocr.fullText.slice(0, 400)}` : '',
      ].filter(Boolean);

      const res = await fetch('/api/osint/intel-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType,
          fileName: evidence.name,
          contextHint: contextLines.join('\n'),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        result?: FaceObjectIntelResult;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || 'Vision Face & Object scan failed.');
      }
      onSaveIntelResult(evidence.id, data.result);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Vision Face & Object scan failed.');
    } finally {
      setScanning(false);
    }
  };

  if (!evidence) {
    return (
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-sm text-slate-600 dark:text-slate-400">
        Load an evidence photo to run License Plate Country Detection, Object/Brand/Architecture Intelligence, and Face &amp; Person OSINT.
      </section>
    );
  }

  return (
    <div data-testid="face-object-intel-panel" className="space-y-6">
      {/* Header */}
      <section className="surface-card relative overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <WorkspaceHeaderRadarBar active={isTelemetryActive || scanning} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <RadarSweepBadge
              size="md"
              active={isTelemetryActive || scanning}
              label="Face and Object Intelligence radar"
            />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Face &amp; Object Intelligence Workbench
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Dedicated License Plate country validator, vehicle make/model &amp; brand/storefront extractor, architectural style classifier, and Face &amp; Apparel OSINT pivots.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="run-face-object-scan-btn"
              onClick={handleRunVisionScan}
              disabled={scanning}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {scanning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Scanning Subjects &amp; Objects...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Run Vision AI Face &amp; Object Scan
                </>
              )}
            </button>
          </div>
        </div>

        {/* 2-Mode Sub-Tab Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5">
            <button
              type="button"
              data-testid="intel-subtab-objects"
              onClick={() => setSubTab('objects')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                subTab === 'objects'
                  ? 'bg-sky-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Car className="w-3.5 h-3.5" aria-hidden="true" />
              Object, Plate &amp; Brand Intel
            </button>
            <button
              type="button"
              data-testid="intel-subtab-faces"
              onClick={() => setSubTab('faces')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                subTab === 'faces'
                  ? 'bg-sky-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ScanFace className="w-3.5 h-3.5" aria-hidden="true" />
              Face &amp; Person OSINT ({intel?.facesAndPeople.length ?? 0})
            </button>
          </div>

          {queue.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500">Active photo:</span>
              {queue.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onSelectEvidence(q.id)}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer ${
                    q.id === evidence.id
                      ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-400 text-sky-900 dark:text-sky-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {q.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {scanError && (
          <div className="p-3 rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{scanError}</span>
          </div>
        )}

        {intel && (
          <div className="p-3 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 text-xs text-emerald-950 dark:text-emerald-200 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>{intel.summary}</span>
            </div>
            {intel.providerUsed && (
              <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 shrink-0">
                {intel.providerUsed === 'groq-fallback' ? 'Groq Vision' : 'Gemini Vision'}
              </span>
            )}
          </div>
        )}
      </section>

      {subTab === 'objects' ? (
        <div className="space-y-6">
          {/* Deterministic Multi-Country License Plate Validator & Lookup */}
          <section
            data-testid="plate-country-validator"
            className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Car className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                  License Plate Country &amp; Format Validator (17+ Jurisdictions)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Instantly classify partial or full license plates across Austria, Germany, UK, US, France, Italy, Spain, Poland, Ukraine, Russia, Turkey, India, Pakistan, UAE, Japan, Australia &amp; Canada.
                </p>
              </div>
              {extractedPlates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">From OCR:</span>
                  {extractedPlates.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPlateInput(p)}
                      className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 rounded cursor-pointer"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-5 space-y-3">
                <div className="space-y-1">
                  <label htmlFor="plate-validator-input" className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    License Plate Text
                  </label>
                  <input
                    id="plate-validator-input"
                    data-testid="plate-validator-input"
                    type="text"
                    value={plateInput}
                    onChange={(e) => setPlateInput(e.target.value)}
                    placeholder="e.g. M-AB 1234, IL-482-KT, AB12 CDE"
                    className="w-full px-3 py-2 text-sm font-mono uppercase tracking-wider bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Quick Format Presets:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {SAMPLE_PLATES.map((sp) => (
                      <button
                        key={sp.plate}
                        type="button"
                        onClick={() => setPlateInput(sp.plate)}
                        className="px-2 py-1 text-[11px] font-mono bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded cursor-pointer"
                        title={sp.hint}
                      >
                        {sp.plate}
                      </button>
                    ))}
                  </div>
                </div>

                {plateValidation.pivots.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Automated Plate Lookup Pivots
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {plateValidation.pivots.map((pv) => (
                        <a
                          key={pv.platform}
                          href={pv.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={pv.description}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300 hover:bg-sky-100 rounded"
                        >
                          {pv.platform}
                          <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="lg:col-span-7 space-y-2.5" data-testid="plate-matches-list">
                {plateValidation.matches.length > 0 ? (
                  plateValidation.matches.map((m) => (
                    <div
                      key={`${m.countryCode}-${m.formatPattern}`}
                      data-testid={`plate-match-${m.countryCode.toLowerCase()}`}
                      className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 text-[11px] font-mono font-bold rounded bg-sky-700 text-white">
                            {m.countryCode}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {m.countryName}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                            m.confidence === 'High'
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {m.confidence} Match
                        </span>
                      </div>
                      <div className="text-xs font-medium text-sky-800 dark:text-sky-300">
                        Region Decode: {m.regionHint}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Pattern: {m.formatPattern}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                        {m.notes}
                      </p>
                    </div>
                  ))
                ) : (
                  <div className="p-4 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 dark:text-slate-400">
                    No standard national plate pattern matched <span className="font-mono font-semibold">{plateValidation.normalized || '(empty)'}</span>. Try including spaces/hyphens (e.g. <span className="font-mono">M-AB 1234</span> or <span className="font-mono">AB12 CDE</span>) or use the exact plate pivots on the left.
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Vehicles, Storefront/Brand Logos & Architectural Style Classifier */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Vehicles & Storefront/Brands */}
            <section className="xl:col-span-7 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
              <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Store className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  Vehicles, Storefronts, Products &amp; Brand Intelligence
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {(intel?.vehicles.length ?? 0)} vehicles · {combinedBrands.length} brands/signs
                </span>
              </div>

              {intel && intel.vehicles.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Detected Vehicles &amp; Transit Fleet
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {intel.vehicles.map((v, idx) => (
                      <div
                        key={`veh-${idx}`}
                        className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {v.makeModel}
                          </span>
                          <span className="text-[10px] font-mono text-sky-700 dark:text-sky-400">
                            {v.confidence}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400">
                          {v.color} · {v.bodyType} · {v.regionHint}
                        </div>
                        {v.plateText && (
                          <button
                            type="button"
                            onClick={() => setPlateInput(v.plateText)}
                            className="text-[11px] font-mono font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                          >
                            Plate: {v.plateText} (Validate ↑)
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {combinedBrands.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Storefronts, Corporate Logos &amp; Apparel Brands
                  </div>
                  <div className="space-y-2">
                    {combinedBrands.map((b, idx) => (
                      <div
                        key={`brand-${idx}-${b.name}`}
                        className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Tag className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {b.name}
                            </span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                              {b.category}
                            </span>
                          </div>
                          {b.context && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {b.context}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={`https://www.google.com/maps/search/${encodeURIComponent(b.name)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-sky-400 rounded text-slate-700 dark:text-slate-200"
                          >
                            Maps
                            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                          </a>
                          <a
                            href={`https://opencorporates.com/companies?q=${encodeURIComponent(b.name)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-sky-400 rounded text-slate-700 dark:text-slate-200"
                          >
                            Registry
                            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                  Click <strong>Run Vision AI Face &amp; Object Scan</strong> above to automatically extract vehicle models, transit liveries, storefronts, clothing brands, and architectural indicators from <span className="font-mono">{evidence.name}</span>.
                </div>
              )}
            </section>

            {/* Building / Architecture Style Classifier */}
            <section className="xl:col-span-5 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
              <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  Building &amp; Architecture Style Classifier
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Regional masonry, roof lines, utility poles, and transit infrastructure cues narrow down countries rapidly.
                </p>
              </div>

              {intel?.architectureStyle ? (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {intel.architectureStyle.styleName}
                    </div>
                    <div className="text-xs font-mono text-slate-600 dark:text-slate-400">
                      Era / Period: {intel.architectureStyle.periodEstimate}
                    </div>
                    {intel.architectureStyle.likelyRegions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {intel.architectureStyle.likelyRegions.map((reg) => (
                          <span
                            key={reg}
                            className="px-2 py-0.5 text-[11px] font-medium bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300 rounded"
                          >
                            {reg}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {intel.architectureStyle.keyFeatures.length > 0 && (
                    <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4">
                      {intel.architectureStyle.keyFeatures.map((feat, idx) => (
                        <li key={`arch-${idx}`}>{feat}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-400">
                  <p>
                    No Vision AI architectural classification cached for <span className="font-mono">{evidence.name}</span> yet. Run the scan above to classify regional building styles, roof geometry, and era estimates.
                  </p>
                  {(evidence.metadata.city || evidence.metadata.country) && (
                    <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">EXIF Location Context:</span>{' '}
                      {[evidence.metadata.city, evidence.metadata.country].filter(Boolean).join(', ')}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* Mode B — Face & Person OSINT */
        <div data-testid="face-person-osint-section" className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Annotated Subject Preview + Detected People Cards */}
          <section className="xl:col-span-7 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <ScanFace className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                Subject Detection, Clothing &amp; Accessories Extraction
              </h2>
              <span className="text-[11px] font-mono text-slate-500">
                {intel?.facesAndPeople.length ?? 0} detected
              </span>
            </div>

            <div className="relative w-full aspect-[16/10] rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950">
              <img
                src={evidence.objectUrl}
                alt={`Subject detection canvas for ${evidence.name}`}
                className="w-full h-full object-contain block"
              />
              {intel?.facesAndPeople.map((p) =>
                p.box ? (
                  <div
                    key={p.id}
                    style={{
                      left: `${p.box.x * 100}%`,
                      top: `${p.box.y * 100}%`,
                      width: `${p.box.width * 100}%`,
                      height: `${p.box.height * 100}%`,
                    }}
                    className="absolute border-2 border-sky-400 bg-sky-500/10 rounded-sm pointer-events-none"
                  >
                    <span className="absolute -top-5 left-0 px-1.5 py-0.5 text-[9px] font-mono font-semibold bg-sky-700 text-white rounded whitespace-nowrap">
                      {p.label}
                    </span>
                  </div>
                ) : null,
              )}
            </div>

            {intel && intel.facesAndPeople.length > 0 ? (
              <div className="space-y-2.5">
                {intel.facesAndPeople.map((person) => (
                  <div
                    key={person.id}
                    className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {person.label}
                      </span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300">
                        {person.clusterHint} · Age {person.approximateAgeRange}
                      </span>
                    </div>
                    <div className="text-xs text-slate-700 dark:text-slate-300">
                      <strong>Apparel &amp; Gear:</strong> {person.clothingAndAccessories}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      <strong>Distinguishing Clues:</strong> {person.distinguishingClues}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                Run <strong>Vision AI Face &amp; Object Scan</strong> above to detect visible subjects, bounding boxes, clothing/accessories, and cross-photo appearance clusters.
              </div>
            )}
          </section>

          {/* Batch Clustering + PimEyes / FaceCheck / Yandex Face Pivots */}
          <section className="xl:col-span-5 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                Face Search Pivots &amp; Batch Subject Clustering
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Use the ROI Crop tool in the left sidebar to isolate a face or jacket, then pivot into specialized reverse-face and apparel engines.
              </p>
            </div>

            {batchFaceClusterSummary.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Cross-Batch Subject Clusters ({batchFaceClusterSummary.length})
                </div>
                <div className="space-y-1.5">
                  {batchFaceClusterSummary.map((c) => (
                    <div
                      key={c.cluster}
                      className="px-3 py-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {c.cluster}
                      </span>
                      <span className="text-[11px] text-slate-500 truncate">
                        {c.files.join(', ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2.5">
              {facePivots.map((pv) => (
                <a
                  key={pv.name}
                  href={pv.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group block p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 hover:border-sky-400 dark:hover:border-sky-600 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {pv.name}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-600" aria-hidden="true" />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                    {pv.role}
                  </p>
                </a>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
