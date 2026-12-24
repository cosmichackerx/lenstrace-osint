import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  FileSearch,
  Loader2,
  ScanText,
  Sparkles,
} from 'lucide-react';
import type {
  EntityType,
  EvidenceItem,
  ExtractedOsintEntity,
  OcrExtractionResult,
} from '../types/osint';
import {
  buildEntityQuickPivots,
  mergeOcrWithDeterministic,
} from '../utils/textOsint';

interface TextOcrPanelProps {
  evidence: EvidenceItem;
  isExtracting: boolean;
  ocrError: string | null;
  onRunVisionOcr: () => void;
  onUpdateOcr: (result: OcrExtractionResult) => void;
  onApplyAllToQueries: (ocr: OcrExtractionResult, jumpToQueries: boolean) => void;
  onApplyEntityToQueries: (entity: ExtractedOsintEntity) => void;
}

const ENTITY_FILTER_GROUPS: Array<{
  id: 'all' | 'identifier' | 'person_org' | 'geo' | 'contact_url' | 'other';
  label: string;
}> = [
  { id: 'all', label: 'All Entities' },
  { id: 'identifier', label: 'IDs & Serials' },
  { id: 'person_org', label: 'People & Orgs' },
  { id: 'geo', label: 'Addresses & Places' },
  { id: 'contact_url', label: 'Contacts & URLs' },
  { id: 'other', label: 'Dates & Signage' },
];

const TYPE_LABEL: Record<EntityType, string> = {
  person: 'Person',
  organization: 'Organization',
  location: 'Location',
  address: 'Address',
  identifier: 'ID / Serial',
  date: 'Date',
  contact: 'Contact',
  signage: 'Signage',
  url: 'URL',
  vehicle_or_vessel: 'Vessel / Vehicle',
  other: 'Clue',
};

const TYPE_COLOR: Record<EntityType, string> = {
  person: 'text-sky-700 dark:text-sky-400',
  organization: 'text-indigo-700 dark:text-indigo-400',
  location: 'text-emerald-700 dark:text-emerald-400',
  address: 'text-emerald-700 dark:text-emerald-400',
  identifier: 'text-rose-700 dark:text-rose-400',
  date: 'text-amber-700 dark:text-amber-400',
  contact: 'text-violet-700 dark:text-violet-400',
  signage: 'text-slate-700 dark:text-slate-300',
  url: 'text-sky-700 dark:text-sky-400',
  vehicle_or_vessel: 'text-teal-700 dark:text-teal-400',
  other: 'text-slate-600 dark:text-slate-400',
};

function matchesGroup(
  type: EntityType,
  group: (typeof ENTITY_FILTER_GROUPS)[number]['id'],
): boolean {
  if (group === 'all') return true;
  if (group === 'identifier') return type === 'identifier' || type === 'vehicle_or_vessel';
  if (group === 'person_org') return type === 'person' || type === 'organization';
  if (group === 'geo') return type === 'address' || type === 'location';
  if (group === 'contact_url') return type === 'contact' || type === 'url';
  return type === 'date' || type === 'signage' || type === 'other';
}

export function TextOcrPanel({
  evidence,
  isExtracting,
  ocrError,
  onRunVisionOcr,
  onUpdateOcr,
  onApplyAllToQueries,
  onApplyEntityToQueries,
}: TextOcrPanelProps) {
  const [manualDraft, setManualDraft] = useState(evidence.ocr?.fullText ?? '');
  const [lastEvidenceId, setLastEvidenceId] = useState(evidence.id);
  const [entityFilter, setEntityFilter] =
    useState<(typeof ENTITY_FILTER_GROUPS)[number]['id']>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pushedNotice, setPushedNotice] = useState(false);

  // Keep draft synced when switching photos or after Vision OCR completes
  if (lastEvidenceId !== evidence.id) {
    setLastEvidenceId(evidence.id);
    setManualDraft(evidence.ocr?.fullText ?? '');
  }

  const activeText = evidence.ocr?.fullText ?? manualDraft;

  const effectiveOcr: OcrExtractionResult | null = useMemo(() => {
    if (evidence.ocr) return evidence.ocr;
    if (!manualDraft.trim()) return null;
    return mergeOcrWithDeterministic({ source: 'manual' }, manualDraft);
  }, [evidence.ocr, manualDraft]);

  const filteredEntities = useMemo(() => {
    if (!effectiveOcr) return [];
    return effectiveOcr.entities.filter((e) => matchesGroup(e.type, entityFilter));
  }, [effectiveOcr, entityFilter]);

  const handleAnalyzeManualText = () => {
    const trimmed = manualDraft.trim();
    if (!trimmed) return;
    const merged = mergeOcrWithDeterministic(
      {
        ...(evidence.ocr ?? {}),
        source: evidence.ocr?.source === 'vision-ai' ? 'vision-ai' : 'manual',
      },
      trimmed,
    );
    onUpdateOcr(merged);
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  const handlePushAll = (jump: boolean) => {
    if (!effectiveOcr) return;
    onApplyAllToQueries(effectiveOcr, jump);
    if (!jump) {
      setPushedNotice(true);
      setTimeout(() => setPushedNotice(false), 2000);
    }
  };

  return (
    <section
      aria-labelledby="ocr-panel-heading"
      className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <ScanText className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <h2
              id="ocr-panel-heading"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Visible Text Extraction (OCR) &amp; OSINT Entity Pivots
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Extract printed signage, ID numbers, names, addresses, organizations, and dates from the image pixels—essential when EXIF metadata is stripped
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRunVisionOcr}
            disabled={isExtracting || evidence.corsRestricted}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isExtracting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Scanning Pixels...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Extract Text (Vision OCR)
              </>
            )}
          </button>

          {effectiveOcr && effectiveOcr.entities.length > 0 && (
            <button
              type="button"
              onClick={() => handlePushAll(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Send All to Query Builder
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {ocrError && (
        <div
          role="alert"
          className="px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-md"
        >
          {ocrError} You can still type or paste visible text below to mine OSINT entities and launch pivots immediately.
        </div>
      )}

      {/* Editable Transcript / Manual Text Input */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="ocr-transcript-input"
            className="text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Extracted / Visible Image Text (editable — paste signage, card fields, or captions to mine leads)
          </label>
          <div className="flex items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {effectiveOcr ? (
              <>
                <span>{effectiveOcr.entities.length} entities mined</span>
                <span aria-hidden="true">·</span>
                <span>{effectiveOcr.source === 'vision-ai' ? 'Vision OCR' : 'Manual Analysis'}</span>
              </>
            ) : (
              <span>No text extracted yet</span>
            )}
          </div>
        </div>

        <textarea
          id="ocr-transcript-input"
          rows={4}
          value={evidence.ocr && manualDraft === '' ? activeText : manualDraft}
          onChange={(e) => {
            const val = e.target.value;
            setManualDraft(val);
            if (!val.trim()) return;
            const merged = mergeOcrWithDeterministic(
              {
                ...(evidence.ocr ?? {}),
                source: evidence.ocr?.source === 'vision-ai' ? 'vision-ai' : 'manual',
              },
              val,
            );
            onUpdateOcr(merged);
          }}
          placeholder="Click 'Extract Text (Vision OCR)' above, or paste visible text from the photo (e.g. Father's Name, CNIC #, MIS ID #, Postal Address, Institution Name, Street Sign, Vessel Name)..."
          className="w-full px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600 resize-y leading-relaxed"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAnalyzeManualText}
              disabled={!manualDraft.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md whitespace-nowrap cursor-pointer"
            >
              <FileSearch className="w-3.5 h-3.5" aria-hidden="true" />
              Re-Mine Entities from Text
            </button>
            {effectiveOcr?.fullText && (
              <button
                type="button"
                onClick={() => handleCopy('full-ocr', effectiveOcr.fullText)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                {copiedKey === 'full-ocr' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    Copied Text
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Copy Full Transcript
                  </>
                )}
              </button>
            )}
            {effectiveOcr && effectiveOcr.entities.length > 0 && (
              <button
                type="button"
                onClick={() => handlePushAll(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                {pushedNotice ? '✓ Synced to Query Builder' : 'Sync to Query Builder'}
              </button>
            )}
          </div>

          {effectiveOcr && effectiveOcr.languages.length > 0 && (
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Languages: {effectiveOcr.languages.join(', ')}
            </span>
          )}
        </div>
      </div>

      {/* Visual Clues from Vision OCR (if present) */}
      {effectiveOcr && effectiveOcr.visualClues.length > 0 && (
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div className="font-semibold text-slate-800 dark:text-slate-200">
            Visual Scene &amp; Document Clues
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-xs">
            {effectiveOcr.visualClues.map((clue, idx) => (
              <li key={idx}>{clue}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Mined OSINT Entities & Instant Pivot Links */}
      {effectiveOcr && effectiveOcr.entities.length > 0 && (
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {ENTITY_FILTER_GROUPS.map((grp) => (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => setEntityFilter(grp.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    entityFilter === grp.id
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {grp.label}
                </button>
              ))}
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {filteredEntities.length} shown
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredEntities.map((entity, idx) => {
              const rowKey = `${entity.type}-${entity.value}-${idx}`;
              const quickPivots = buildEntityQuickPivots(entity);
              return (
                <div
                  key={rowKey}
                  className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span
                        className={`font-mono font-semibold uppercase tracking-wide text-[11px] ${TYPE_COLOR[entity.type]}`}
                      >
                        {TYPE_LABEL[entity.type]}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                        ·
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono break-all">
                        {entity.value}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {entity.context}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onApplyEntityToQueries(entity)}
                      className="px-2.5 py-1 text-[11px] font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded whitespace-nowrap cursor-pointer"
                    >
                      Use in Queries
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(rowKey, entity.value)}
                      aria-label={`Copy ${entity.value}`}
                      className="px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded whitespace-nowrap cursor-pointer"
                    >
                      {copiedKey === rowKey ? 'Copied' : 'Copy'}
                    </button>
                    {quickPivots.slice(0, 5).map((piv) => (
                      <a
                        key={`${rowKey}-${piv.platform}`}
                        href={piv.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded whitespace-nowrap"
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
        </div>
      )}
    </section>
  );
}
