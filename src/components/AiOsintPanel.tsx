import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Camera,
  Car,
  Compass,
  ExternalLink,
  Globe,
  Hash,
  Loader2,
  MapPin,
  MessageSquare,
  RadioTower,
  Route,
  ScanSearch,
  Search,
  Send,
  ShieldCheck,
  Signpost,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
  ZoomIn,
} from 'lucide-react';
import type {
  AiChatMessage,
  AiGeolocationHypothesis,
  AiGroundedVerificationResult,
  AiGroundingSource,
  AiOsintAnalysisResult,
  DeblurPresetId,
  DeepOsintBlurTarget,
  DeepOsintCategoryKey,
  DeepOsintResult,
  EvidenceItem,
  RoiRect,
} from '../types/osint';
import { ForensicDeblurWorkbench } from './ForensicDeblurWorkbench';

interface AiOsintPanelProps {
  evidence: EvidenceItem;
  roi: RoiRect | null;
  onSaveAnalysis: (analysis: AiOsintAnalysisResult) => void;
  onSaveDeepOsint?: (result: DeepOsintResult) => void;
  onEncodeActiveImage: (useRoi: boolean) => Promise<{ base64: string; mimeType: string }>;
  evidenceSummary: string;
  onApplyHypothesisToMaps: (hyp: AiGeolocationHypothesis) => void;
  onApplyPivotQuery: (query: string, target: 'search' | 'maps' | 'social') => void;
}

type AiSubView = 'analyze' | 'deep' | 'deblur' | 'grounding' | 'chat';

const DEEP_CATEGORY_META: Array<{
  key: DeepOsintCategoryKey;
  label: string;
  shortLabel: string;
  icon: typeof Signpost;
}> = [
  { key: 'billboardsAndSignage', label: 'Billboards, Storefronts & Signage', shortLabel: 'Billboards & Signs', icon: Signpost },
  { key: 'vehiclesAndPlates', label: 'Vehicles, Transit & License Plates', shortLabel: 'Vehicles & Plates', icon: Car },
  { key: 'towersAndInfrastructure', label: 'Towers, Cranes & Infrastructure', shortLabel: 'Towers & Infra', icon: RadioTower },
  { key: 'camerasAndSurveillance', label: 'CCTV & Surveillance Cameras', shortLabel: 'Cameras & CCTV', icon: Camera },
  { key: 'roadsAndMarkings', label: 'Roads, Markings & Signals', shortLabel: 'Roads & Markings', icon: Route },
  { key: 'peopleAndFaces', label: 'People & Faces (Analytical Descriptors)', shortLabel: 'People & Faces', icon: Users },
  { key: 'areaAndEnvironment', label: 'Area, Architecture & Environment', shortLabel: 'Area & Terrain', icon: Building2 },
  { key: 'microTextsAndIdentifiers', label: 'Micro-Texts, Serials & Clocks', shortLabel: 'Micro-Texts & IDs', icon: Hash },
];

const WEB_PRESETS: Array<{ label: string; mode: 'web' | 'maps'; question: string }> = [
  {
    label: 'Verify Landmark & Address',
    mode: 'web',
    question:
      'Identify the exact landmark, building, or street visible in this image and verify its official name, city, and address via web sources.',
  },
  {
    label: 'Verify Transit / Vehicles / Agency',
    mode: 'web',
    question:
      'Identify any transit liveries, vehicles, aircraft, vessels, license plates, or municipal agencies visible in this photo and verify the operator.',
  },
  {
    label: 'Cross-Check Visible Text & Orgs',
    mode: 'web',
    question:
      'Cross-check any visible signage, institution names, logos, stamps, or identifiers against open web records.',
  },
  {
    label: 'Locate Nearby Places on Maps',
    mode: 'maps',
    question:
      'Locate the exact buildings, transit stations, plazas, and nearby reference landmarks visible in this photo on Google Maps.',
  },
];

const CHAT_PROMPTS = [
  'What country and city do the road signs, architecture, poles, and vehicles indicate?',
  'Estimate the season, weather, and approximate time of day from shadows and lighting.',
  'Translate and analyze all visible non-English signs, markings, or document fields.',
  'Screen this photo for subtle editing, compositing, or AI-generation artifacts.',
];

function RenderFormattedText({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).filter((b) => b.trim().length > 0);
  return (
    <div className="space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
      {blocks.map((block, idx) => {
        const trimmed = block.trim();
        if (/^[-_*]{3,}$/.test(trimmed)) {
          return <hr key={idx} className="border-slate-200 dark:border-slate-800 my-1.5" />;
        }
        const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
        if (headingMatch) {
          return (
            <h4
              key={idx}
              className="text-xs font-semibold text-slate-900 dark:text-slate-100 pt-1"
            >
              {headingMatch[1].replace(/\*\*/g, '')}
            </h4>
          );
        }
        const lines = trimmed.split('\n').filter((l) => l.trim().length > 0);
        const isList = lines.length > 1 && lines.every((l) => /^[-*•\d.]+\s+/.test(l.trim()));
        if (isList) {
          return (
            <ul key={idx} className="list-disc pl-4 space-y-1">
              {lines.map((line, li) => (
                <li key={li}>{line.replace(/^[-*•\d.]+\s+/, '').replace(/\*\*/g, '')}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-line">
            {trimmed.replace(/^#{1,4}\s+/gm, '').replace(/\*\*/g, '')}
          </p>
        );
      })}
    </div>
  );
}

function GroundingCitationsList({ sources }: { sources: AiGroundingSource[] }) {
  if (sources.length === 0) return null;
  return (
    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        Verified Grounding Sources ({sources.length})
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {sources.map((src, i) => (
          <a
            key={`${src.uri}-${i}`}
            href={src.uri}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-start justify-between gap-2 p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-sky-500 dark:hover:border-sky-500 rounded-md transition-colors group"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 group-hover:text-sky-700 dark:group-hover:text-sky-400">
                {src.type === 'maps' ? (
                  <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : (
                  <Globe className="w-3.5 h-3.5 text-sky-600 shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{src.title}</span>
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {src.uri}
              </div>
              {src.snippet && (
                <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                  {src.snippet}
                </p>
              )}
            </div>
            <ExternalLink
              className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-600 shrink-0 mt-0.5"
              aria-hidden="true"
            />
          </a>
        ))}
      </div>
    </div>
  );
}

export function AiOsintPanel({
  evidence,
  roi,
  onSaveAnalysis,
  onSaveDeepOsint,
  onEncodeActiveImage,
  evidenceSummary,
  onApplyHypothesisToMaps,
  onApplyPivotQuery,
}: AiOsintPanelProps) {
  const [subView, setSubView] = useState<AiSubView>('analyze');
  const [useRoiCrop, setUseRoiCrop] = useState<boolean>(false);

  // Deep Visual Analysis state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  // Ultra-Deep Micro-Clue OSINT Scan state
  const [isDeepScanning, setIsDeepScanning] = useState(false);
  const [deepScanError, setDeepScanError] = useState<string | null>(null);
  const [localDeepOsint, setLocalDeepOsint] = useState<DeepOsintResult | null>(null);
  const [activeDeepCat, setActiveDeepCat] = useState<'all' | DeepOsintCategoryKey>('all');

  // Forensic Deblur & Optical Clarity Lab state
  const [deblurRegion, setDeblurRegion] = useState<RoiRect | null>(roi);
  const [deblurRegionLabel, setDeblurRegionLabel] = useState<string | undefined>(undefined);
  const [deblurPresetReq, setDeblurPresetReq] = useState<{
    preset: Exclude<DeblurPresetId, 'custom'>;
    seq: number;
  } | null>(null);
  const [isReadingEnhanced, setIsReadingEnhanced] = useState(false);
  const [enhancedReadError, setEnhancedReadError] = useState<string | null>(null);
  const [enhancedReadResult, setEnhancedReadResult] = useState<{
    focusLabel: string;
    enhancementNote: string;
    result: DeepOsintResult;
  } | null>(null);

  // Web & Maps Grounding state
  const [groundingQuestion, setGroundingQuestion] = useState(WEB_PRESETS[0].question);
  const [isVerifying, setIsVerifying] = useState<'web' | 'maps' | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verificationResults, setVerificationResults] = useState<AiGroundedVerificationResult[]>([]);

  // Multi-turn Investigator Chat state
  const [chatInput, setChatInput] = useState('');
  const [chatUseWeb, setChatUseWeb] = useState(false);
  const [isChatting, setIsChatting] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<AiChatMessage[]>([]);

  // Reset per-image verification/chat/deblur history when active evidence switches
  useEffect(() => {
    setAnalyzeError(null);
    setDeepScanError(null);
    setEnhancedReadError(null);
    setEnhancedReadResult(null);
    setLocalDeepOsint(null);
    setActiveDeepCat('all');
    setDeblurRegion(roi);
    setDeblurRegionLabel(undefined);
    setVerifyError(null);
    setChatError(null);
    setVerificationResults([]);
    setChatMessages([]);
    setUseRoiCrop(Boolean(roi));
  }, [evidence.id]);

  // Sync ROI checkbox availability if user draws/clears ROI
  useEffect(() => {
    if (!roi) setUseRoiCrop(false);
    else setDeblurRegion(roi);
  }, [roi]);

  const analysis = evidence.aiAnalysis ?? null;
  const deepOsint = evidence.deepOsint ?? localDeepOsint;

  const handleRunUltraDeepScan = async () => {
    if (evidence.corsRestricted) {
      setDeepScanError(
        'Direct pixel access is blocked by CORS on this remote URL. Upload the image file locally to run Ultra-Deep Micro-Clue OSINT.',
      );
      return;
    }
    setIsDeepScanning(true);
    setDeepScanError(null);
    try {
      const applyRoi = Boolean(roi && useRoiCrop);
      const encoded = await onEncodeActiveImage(applyRoi);
      const res = await fetch('/api/ai-osint/deep-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: encoded.base64,
          mimeType: encoded.mimeType,
          mode: 'full',
          evidenceSummary,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: DeepOsintResult;
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || `Ultra-Deep OSINT scan failed (HTTP ${res.status}).`);
      }
      setLocalDeepOsint(data.result);
      onSaveDeepOsint?.(data.result);
    } catch (err) {
      setDeepScanError(
        err instanceof Error ? err.message : 'Ultra-Deep OSINT scan failed.',
      );
    } finally {
      setIsDeepScanning(false);
    }
  };

  const handleJumpBlurTargetToDeblur = (target: DeepOsintBlurTarget) => {
    setDeblurRegion(target.box);
    setDeblurRegionLabel(`${target.label} (${target.category})`);
    const preset: Exclude<DeblurPresetId, 'custom'> =
      target.recommendedPreset === 'custom' ? 'signage' : target.recommendedPreset;
    setDeblurPresetReq({ preset, seq: Date.now() });
    setSubView('deblur');
  };

  const handleReadEnhancedCropWithAi = async (payload: {
    base64: string;
    mimeType: string;
    focusLabel: string;
    enhancementNote: string;
  }) => {
    setIsReadingEnhanced(true);
    setEnhancedReadError(null);
    try {
      const res = await fetch('/api/ai-osint/deep-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: payload.base64,
          mimeType: payload.mimeType,
          mode: 'enhanced-crop',
          focusLabel: payload.focusLabel,
          enhancementNote: payload.enhancementNote,
          evidenceSummary,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: DeepOsintResult;
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || `Enhanced crop AI read failed (HTTP ${res.status}).`);
      }
      setEnhancedReadResult({
        focusLabel: payload.focusLabel,
        enhancementNote: payload.enhancementNote,
        result: data.result,
      });
    } catch (err) {
      setEnhancedReadError(
        err instanceof Error ? err.message : 'Enhanced crop reading failed.',
      );
    } finally {
      setIsReadingEnhanced(false);
    }
  };

  const handleRunDeepAnalysis = async () => {
    if (evidence.corsRestricted) {
      setAnalyzeError(
        'Direct pixel access is blocked by CORS on this remote URL. Download and upload the image file locally to run AI visual analysis.',
      );
      return;
    }
    setIsAnalyzing(true);
    setAnalyzeError(null);
    try {
      const applyRoi = Boolean(roi && useRoiCrop);
      const encoded = await onEncodeActiveImage(applyRoi);
      const res = await fetch('/api/ai-osint/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: encoded.base64,
          mimeType: encoded.mimeType,
          evidenceSummary,
          usedRoiCrop: applyRoi,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: AiOsintAnalysisResult;
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || `AI analysis failed (HTTP ${res.status}).`);
      }
      onSaveAnalysis(data.result);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'AI visual OSINT analysis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRunGroundedVerification = async (
    mode: 'web' | 'maps',
    overrideQuestion?: string,
  ) => {
    if (evidence.corsRestricted) {
      setVerifyError(
        'Direct pixel access is blocked by CORS on this remote URL. Upload the image file locally to run grounded verification.',
      );
      return;
    }
    const q = (overrideQuestion ?? groundingQuestion).trim();
    if (!q) return;

    setIsVerifying(mode);
    setVerifyError(null);
    try {
      const applyRoi = Boolean(roi && useRoiCrop);
      const encoded = await onEncodeActiveImage(applyRoi);

      // Seed Maps grounding with embedded GPS or top AI geolocation hypothesis if available
      const topHyp = analysis?.geolocationHypotheses[0];
      const lat =
        evidence.metadata.gps?.latitude ??
        (typeof topHyp?.latitude === 'number' ? topHyp.latitude : undefined);
      const lng =
        evidence.metadata.gps?.longitude ??
        (typeof topHyp?.longitude === 'number' ? topHyp.longitude : undefined);

      const endpoint =
        mode === 'maps' ? '/api/ai-osint/maps-verify' : '/api/ai-osint/web-verify';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: encoded.base64,
          mimeType: encoded.mimeType,
          question: q,
          evidenceSummary,
          ...(mode === 'maps' && lat !== undefined && lng !== undefined
            ? { latitude: lat, longitude: lng }
            : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: AiGroundedVerificationResult;
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || `Grounded verification failed (HTTP ${res.status}).`);
      }
      setVerificationResults((prev) => [data.result!, ...prev]);
    } catch (err) {
      setVerifyError(
        err instanceof Error ? err.message : 'Grounded verification request failed.',
      );
    } finally {
      setIsVerifying(null);
    }
  };

  const handleSendChat = async (overrideMsg?: string) => {
    const text = (overrideMsg ?? chatInput).trim();
    if (!text || isChatting) return;
    if (evidence.corsRestricted) {
      setChatError(
        'Direct pixel access is blocked by CORS on this remote URL. Upload the image file locally to chat about it.',
      );
      return;
    }

    const userMsg: AiChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };
    const priorHistory = chatMessages.map((m) => ({ role: m.role, text: m.text }));
    setChatMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setChatError(null);
    setIsChatting(true);

    try {
      const applyRoi = Boolean(roi && useRoiCrop);
      const encoded = await onEncodeActiveImage(applyRoi);
      const res = await fetch('/api/ai-osint/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: encoded.base64,
          mimeType: encoded.mimeType,
          message: text,
          history: priorHistory,
          evidenceSummary,
          useWebSearch: chatUseWeb,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        reply?: string;
        sources?: AiGroundingSource[];
        error?: string;
      };
      if (!res.ok || !data.reply) {
        throw new Error(data.error || `Chat request failed (HTTP ${res.status}).`);
      }
      setChatMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.reply!,
          sources: data.sources ?? [],
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'AI investigator chat failed.');
    } finally {
      setIsChatting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Mode Navigation */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              AI Visual OSINT Lab
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Server-side multimodal geolocation, infrastructure clue extraction, live Google Search &amp; Google Maps grounding, and forensic Q&amp;A.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start">
            {roi && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-md cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={useRoiCrop}
                  onChange={(e) => setUseRoiCrop(e.target.checked)}
                  className="accent-sky-600"
                />
                Analyze Active ROI Crop
              </label>
            )}
          </div>
        </div>

        {/* 5-Tab Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="AI OSINT investigation modes"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg"
          >
            {(
              [
                { id: 'analyze', label: 'Deep Visual Analysis', icon: Compass },
                { id: 'deep', label: 'Ultra-Deep Micro-Clues', icon: ScanSearch },
                { id: 'deblur', label: 'Deblur & Clarity Lab', icon: SlidersHorizontal },
                { id: 'grounding', label: 'Web & Maps Grounding', icon: Globe },
                { id: 'chat', label: 'Investigator Chat', icon: MessageSquare },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = subView === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  type="button"
                  onClick={() => setSubView(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Target: <strong className="text-slate-700 dark:text-slate-200">{evidence.name}</strong>
            {roi && useRoiCrop ? ' (ROI crop)' : ' (full frame)'}
          </span>
        </div>
      </section>

      {/* MODE 1: Deep Visual Geolocation, Clues & Manipulation Screening */}
      {subView === 'analyze' && (
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Structured Visual Geolocation &amp; Forensic Breakdown
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Combines visual pixels with extracted binary EXIF, GPS, and OCR text to rank location hypotheses, infrastructure indicators, chronolocation cues, and tampering anomalies.
              </p>
            </div>
            <button
              type="button"
              disabled={isAnalyzing || evidence.corsRestricted}
              onClick={handleRunDeepAnalysis}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Analyzing Evidence...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  {analysis ? 'Re-Run Deep Analysis' : 'Run Deep Visual OSINT Analysis'}
                </>
              )}
            </button>
          </div>

          {analyzeError && (
            <div
              role="alert"
              className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-md text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{analyzeError}</span>
            </div>
          )}

          {!analysis && !isAnalyzing && (
            <div className="py-8 border border-dashed border-slate-200 dark:border-slate-800 rounded-md text-center space-y-2 px-4">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                No AI visual analysis has been run on {evidence.name} yet.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
                Click <strong>Run Deep Visual OSINT Analysis</strong> above to extract ranked geolocation candidates, signage/transit/infrastructure clues, shadow chronolocation, tampering checks, and one-click pivot queries.
              </p>
            </div>
          )}

          {analysis && (
            <div className="space-y-6">
              {/* Executive Summary */}
              <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <span>EXECUTIVE ASSESSMENT</span>
                  <span>
                    {analysis.usedRoiCrop ? 'ROI Crop · ' : 'Full Frame · '}
                    {new Date(analysis.analyzedAt).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                  {analysis.executiveSummary}
                </p>
              </div>

              {/* Ranked Geolocation Hypotheses */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Ranked Geolocation Hypotheses ({analysis.geolocationHypotheses.length})
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                  {analysis.geolocationHypotheses.map((hyp) => {
                    const confColor =
                      hyp.confidence === 'High'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : hyp.confidence === 'Medium'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-600 dark:text-slate-400';
                    return (
                      <div
                        key={`${hyp.rank}-${hyp.placeName}`}
                        className="p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">
                              #{hyp.rank}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {hyp.placeName}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {[hyp.regionOrCity, hyp.country].filter(Boolean).join(', ')}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span className={`font-mono font-semibold ${confColor}`}>
                              {hyp.confidence} confidence
                            </span>
                          </div>
                          {typeof hyp.latitude === 'number' && typeof hyp.longitude === 'number' && (
                            <div className="text-[11px] font-mono text-sky-700 dark:text-sky-400">
                              Est. Coordinates: {hyp.latitude.toFixed(5)}, {hyp.longitude.toFixed(5)}
                            </div>
                          )}
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {hyp.evidence}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => onApplyHypothesisToMaps(hyp)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md whitespace-nowrap shrink-0 self-start cursor-pointer"
                        >
                          <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                          Apply to Maps &amp; Geo
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Categorized Visual OSINT Clues */}
              {analysis.visualClues.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Observable Visual OSINT Clues ({analysis.visualClues.length})
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-2 px-3 font-medium w-44">Category</th>
                          <th className="py-2 px-3 font-medium">Visual Observation</th>
                          <th className="py-2 px-3 font-medium">OSINT Significance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {analysis.visualClues.map((clue, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400 align-top whitespace-nowrap">
                              {clue.category}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100 align-top">
                              {clue.observation}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 align-top">
                              {clue.osintSignificance}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Chronolocation & Tampering Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    Chronolocation &amp; Lighting Cues
                  </h3>
                  <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                    {analysis.chronolocationEstimate}
                  </p>
                </div>

                <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Visual Manipulation &amp; AI Screening
                    </h3>
                    <span
                      className={`text-xs font-mono font-semibold ${
                        analysis.tamperingAssessment.riskLevel === 'Elevated'
                          ? 'text-rose-700 dark:text-rose-400'
                          : analysis.tamperingAssessment.riskLevel === 'Moderate'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      Risk: {analysis.tamperingAssessment.riskLevel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                    {analysis.tamperingAssessment.summary}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {analysis.tamperingAssessment.syntheticLikelihoodNote}
                  </p>
                  {analysis.tamperingAssessment.anomalies.length > 0 && (
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                      {analysis.tamperingAssessment.anomalies.map((a, idx) => (
                        <li key={idx}>{a}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Recommended Next-Step OSINT Pivots */}
              {analysis.recommendedPivots.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Recommended Next-Step Pivot Queries
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                    {analysis.recommendedPivots.map((piv, idx) => (
                      <div
                        key={idx}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                            {piv.label}{' '}
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              ({piv.target})
                            </span>
                          </div>
                          <div className="text-xs font-mono text-slate-600 dark:text-slate-300 break-words">
                            {piv.query}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onApplyPivotQuery(piv.query, piv.target)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
                        >
                          <Search className="w-3.5 h-3.5" aria-hidden="true" />
                          Send to {piv.target === 'maps' ? 'Maps' : 'Queries'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* MODE 1B: Ultra-Deep Micro-Clue OSINT Scanner (Billboards, Plates, Towers, CCTV, Roads, Faces, Micro-Texts + Blurry Targets) */}
      {subView === 'deep' && (
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <ScanSearch className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                Ultra-Deep Micro-Clue OSINT Audit
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Exhaustive 8-layer sweep extracting billboards, signage, vehicles &amp; license plates, towers &amp; cranes, CCTV cameras, road markings, analytical people/face descriptors, architecture, micro-serials, and blurry regions queued for deconvolution.
              </p>
            </div>
            <button
              type="button"
              disabled={isDeepScanning || evidence.corsRestricted}
              onClick={() => void handleRunUltraDeepScan()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isDeepScanning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Scanning All 8 OSINT Layers...
                </>
              ) : (
                <>
                  <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  {deepOsint ? 'Re-Run Ultra-Deep Scan' : 'Run Ultra-Deep Micro-Clue Scan'}
                </>
              )}
            </button>
          </div>

          {deepScanError && (
            <div
              role="alert"
              className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-md text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{deepScanError}</span>
            </div>
          )}

          {!deepOsint && !isDeepScanning && (
            <div className="py-8 border border-dashed border-slate-200 dark:border-slate-800 rounded-md text-center space-y-2.5 px-4">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                No Ultra-Deep Micro-Clue audit has been run on {evidence.name} yet.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl mx-auto">
                Click <strong>Run Ultra-Deep Micro-Clue Scan</strong> to sweep every billboard, vehicle/license plate, tower/crane plaque, CCTV camera, road marking, analytical crowd cue, and serial code — and automatically flag blurry regions for mathematical deblurring.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setSubView('deblur')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  Or Open Deblur &amp; Clarity Lab Directly
                </button>
              </div>
            </div>
          )}

          {deepOsint && (
            <div className="space-y-6">
              {/* Executive Micro-Clue Summary */}
              <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <span>ULTRA-DEEP MICRO-CLUE SYNTHESIS</span>
                  <span>
                    {Object.values(deepOsint.categories).reduce((acc, arr) => acc + arr.length, 0)} clues ·{' '}
                    {deepOsint.blurryRegionsToEnhance.length} blurry targets ·{' '}
                    {new Date(deepOsint.scannedAt).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                  {deepOsint.summary}
                </p>
              </div>

              {/* Blurry Regions Flagged for Mathematical Deblurring */}
              {deepOsint.blurryRegionsToEnhance.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <ZoomIn className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      Blurry / Distant Targets Queued for Optical Deblur ({deepOsint.blurryRegionsToEnhance.length})
                    </h3>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Click any target to auto-crop, apply Richardson-Lucy deconvolution, and re-read
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {deepOsint.blurryRegionsToEnhance.map((target) => (
                      <div
                        key={target.id}
                        className="p-3 bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/80 rounded-md flex flex-col justify-between gap-2.5"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {target.label}
                            </span>
                            <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300">
                              {target.category} · preset: {target.recommendedPreset}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {target.reason}
                          </p>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            Box: x={Math.round(target.box.x * 100)}%, y={Math.round(target.box.y * 100)}%,{' '}
                            {Math.round(target.box.width * 100)}%×{Math.round(target.box.height * 100)}%
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleJumpBlurTargetToDeblur(target)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md cursor-pointer self-start whitespace-nowrap"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                          Deblur &amp; Zoom This Region
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 8-Layer Category Filter Strip */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveDeepCat('all')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      activeDeepCat === 'all'
                        ? 'bg-slate-900 dark:bg-sky-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    All Layers (
                    {Object.values(deepOsint.categories).reduce((acc, arr) => acc + arr.length, 0)})
                  </button>
                  {DEEP_CATEGORY_META.map((cat) => {
                    const count = deepOsint.categories[cat.key]?.length ?? 0;
                    const isActive = activeDeepCat === cat.key;
                    return (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => setActiveDeepCat(cat.key)}
                        className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                          isActive
                            ? 'bg-slate-900 dark:bg-sky-700 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {cat.shortLabel} ({count})
                      </button>
                    );
                  })}
                </div>

                {/* Categorized Micro-Clue Tables */}
                <div className="space-y-4">
                  {DEEP_CATEGORY_META.filter(
                    (cat) => activeDeepCat === 'all' || activeDeepCat === cat.key,
                  ).map((cat) => {
                    const items = deepOsint.categories[cat.key] ?? [];
                    const Icon = cat.icon;
                    return (
                      <div
                        key={cat.key}
                        className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden"
                      >
                        <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                            <Icon className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                            {cat.label}
                          </h3>
                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {items.length} item{items.length === 1 ? '' : 's'}
                          </span>
                        </div>

                        {items.length === 0 ? (
                          <div className="px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400">
                            No distinct clues resolved in this layer.
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {items.map((item, idx) => (
                              <div
                                key={`${cat.key}-${idx}`}
                                className="p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                              >
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                                      {item.label}
                                    </span>
                                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                      ·
                                    </span>
                                    <span
                                      className={`font-mono text-[11px] font-medium ${
                                        item.legibility === 'clear'
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : item.legibility === 'partially_blurred'
                                            ? 'text-amber-700 dark:text-amber-400'
                                            : 'text-rose-700 dark:text-rose-400'
                                      }`}
                                    >
                                      {item.legibility.replace('_', ' ')}
                                    </span>
                                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                      ·
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                      {item.confidence} conf.
                                    </span>
                                    {item.regionHint && (
                                      <>
                                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                          ·
                                        </span>
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                          {item.regionHint}
                                        </span>
                                      </>
                                    )}
                                  </div>

                                  {item.extractedText && (
                                    <div className="text-xs font-mono text-sky-800 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/50 border border-sky-200/80 dark:border-sky-800/70 rounded px-2 py-1 inline-block break-all">
                                      {item.extractedText}
                                    </div>
                                  )}

                                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                                    {item.detail}
                                  </p>
                                </div>

                                {item.pivotQuery && (
                                  <button
                                    type="button"
                                    onClick={() => onApplyPivotQuery(item.pivotQuery!, 'search')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded cursor-pointer whitespace-nowrap shrink-0 self-start"
                                  >
                                    <Search className="w-3 h-3" aria-hidden="true" />
                                    Pivot Query
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Priority Micro-Clue Pivots */}
              {deepOsint.priorityPivots.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    High-Signal Micro-Clue OSINT Pivots
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                    {deepOsint.priorityPivots.map((piv, idx) => (
                      <div
                        key={idx}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                            {piv.label}{' '}
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              ({piv.target})
                            </span>
                          </div>
                          <div className="text-xs font-mono text-slate-600 dark:text-slate-300 break-words">
                            {piv.query}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onApplyPivotQuery(piv.query, piv.target)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
                        >
                          <Search className="w-3.5 h-3.5" aria-hidden="true" />
                          Send to {piv.target === 'maps' ? 'Maps' : 'Queries'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* MODE 1C: Forensic Deblur & Optical Clarity Lab + Enhanced Crop AI Reader */}
      {subView === 'deblur' && (
        <div className="space-y-5">
          <ForensicDeblurWorkbench
            evidence={evidence}
            region={deblurRegion}
            regionLabel={deblurRegionLabel}
            presetRequest={deblurPresetReq}
            onChangeRegion={(box, label) => {
              setDeblurRegion(box);
              setDeblurRegionLabel(label);
            }}
            onReadEnhancedCrop={handleReadEnhancedCropWithAi}
            isReadingEnhanced={isReadingEnhanced}
          />

          {enhancedReadError && (
            <div
              role="alert"
              className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-md text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{enhancedReadError}</span>
            </div>
          )}

          {enhancedReadResult && (
            <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Optical Recovery AI Reading — {enhancedReadResult.focusLabel}
                  </h3>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    {enhancedReadResult.enhancementNote}
                  </p>
                </div>
                <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                  ● Enhanced Crop Analyzed
                </span>
              </div>

              <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                {enhancedReadResult.result.summary}
              </p>

              <div className="space-y-2.5">
                {DEEP_CATEGORY_META.map((cat) => {
                  const items = enhancedReadResult.result.categories[cat.key] ?? [];
                  if (items.length === 0) return null;
                  return (
                    <div
                      key={cat.key}
                      className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-2"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {cat.label}
                      </div>
                      <div className="space-y-2">
                        {items.map((item, idx) => (
                          <div
                            key={idx}
                            className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {item.label}{' '}
                                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  ({item.legibility.replace('_', ' ')} · {item.confidence})
                                </span>
                              </div>
                              {item.extractedText && (
                                <div className="font-mono text-sky-800 dark:text-sky-300">
                                  Extracted: {item.extractedText}
                                </div>
                              )}
                              <p className="text-slate-600 dark:text-slate-400">{item.detail}</p>
                            </div>
                            {item.pivotQuery && (
                              <button
                                type="button"
                                onClick={() => onApplyPivotQuery(item.pivotQuery!, 'search')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded cursor-pointer whitespace-nowrap shrink-0 self-start"
                              >
                                <Search className="w-3 h-3" aria-hidden="true" />
                                Pivot
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* MODE 2: Live Web Search & Google Maps Grounded Verification */}
      {subView === 'grounding' && (
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Live Web &amp; Google Maps Grounded Verification
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cross-check landmarks, transit liveries, visible signage, and exact buildings against live Google Search and Google Maps citations.
            </p>
          </div>

          {/* Preset Investigation Buttons */}
          <div className="flex flex-wrap gap-1.5">
            {WEB_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={isVerifying !== null}
                onClick={() => {
                  setGroundingQuestion(preset.question);
                  void handleRunGroundedVerification(preset.mode, preset.question);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap cursor-pointer"
              >
                {preset.mode === 'maps' ? (
                  <MapPin className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Globe className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
                )}
                {preset.label}
              </button>
            ))}
          </div>

          {/* Custom Verification Prompt + Dual Grounding Actions */}
          <div className="space-y-2.5">
            <label
              htmlFor="ai-grounding-question"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Verification Question
            </label>
            <textarea
              id="ai-grounding-question"
              rows={2}
              value={groundingQuestion}
              onChange={(e) => setGroundingQuestion(e.target.value)}
              placeholder="Ask to verify a landmark, transit vehicle, street address, emblem, or organization visible in the photo..."
              className="w-full px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isVerifying !== null || !groundingQuestion.trim() || evidence.corsRestricted}
                onClick={() => void handleRunGroundedVerification('web')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isVerifying === 'web' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Verify with Google Search
              </button>
              <button
                type="button"
                disabled={isVerifying !== null || !groundingQuestion.trim() || evidence.corsRestricted}
                onClick={() => void handleRunGroundedVerification('maps')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isVerifying === 'maps' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Locate on Google Maps
              </button>
            </div>
          </div>

          {verifyError && (
            <div
              role="alert"
              className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-md text-xs text-rose-800 dark:text-rose-300 space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{verifyError}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={() => onApplyPivotQuery(groundingQuestion, 'search')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Search className="w-3 h-3" aria-hidden="true" />
                  Pivot in Queries Tab
                </button>
                <button
                  type="button"
                  onClick={() => onApplyPivotQuery(groundingQuestion, 'maps')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <MapPin className="w-3 h-3" aria-hidden="true" />
                  Pivot in Maps &amp; Geo
                </button>
              </div>
            </div>
          )}

          {/* Grounded Results Feed */}
          {verificationResults.length === 0 ? (
            <div className="py-6 border border-dashed border-slate-200 dark:border-slate-800 rounded-md text-center text-xs text-slate-500 dark:text-slate-400">
              Select a preset or enter a verification question above to pull live web or Google Maps citations for this photo.
            </div>
          ) : (
            <div className="space-y-4">
              {verificationResults.map((res, idx) => (
                <article
                  key={`${res.verifiedAt}-${idx}`}
                  className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {res.mode === 'maps' ? (
                        <MapPin className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Globe className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
                      )}
                      <span>
                        {res.mode === 'maps'
                          ? 'Google Maps Place Grounding'
                          : 'Google Search Web Grounding'}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {new Date(res.verifiedAt).toLocaleTimeString()} · {res.sources.length} citations
                    </span>
                  </div>

                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Query: {res.question}
                  </div>

                  <RenderFormattedText text={res.answer} />

                  {res.searchQueries.length > 0 && (
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Web searches run: {res.searchQueries.join(' · ')}
                    </div>
                  )}

                  <GroundingCitationsList sources={res.sources} />
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* MODE 3: Multi-Turn Visual OSINT Investigator Chat */}
      {subView === 'chat' && (
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Visual OSINT Investigator Chat
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Ask multi-turn forensic follow-up questions grounded in the image pixels, EXIF metadata, and optional live web search.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={chatUseWeb}
                  onChange={(e) => setChatUseWeb(e.target.checked)}
                  className="accent-sky-600"
                />
                Google Search Grounding
              </label>
              {chatMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setChatMessages([])}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-400 border border-slate-200 dark:border-slate-700 rounded cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Suggested Forensic Prompts */}
          <div className="flex flex-wrap gap-1.5">
            {CHAT_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isChatting}
                onClick={() => void handleSendChat(prompt)}
                className="px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md text-left cursor-pointer"
              >
                {prompt}
              </button>
            ))}
          </div>

          {/* Chat Thread */}
          <div className="min-h-[220px] max-h-[420px] overflow-y-auto space-y-3 p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
            {chatMessages.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                Ask any investigative question about <strong>{evidence.name}</strong> — e.g. signage translation, architectural region, vehicle livery, lighting direction, or metadata consistency.
              </div>
            ) : (
              chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`p-3 rounded-md space-y-2 ${
                    msg.role === 'user'
                      ? 'bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 ml-8'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 mr-4'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {msg.role === 'user' ? 'Analyst' : 'LensTrace AI Investigator'}
                    </span>
                    <span>{new Date(msg.timestamp).toLocaleTimeString()}</span>
                  </div>
                  <RenderFormattedText text={msg.text} />
                  {msg.sources && msg.sources.length > 0 && (
                    <GroundingCitationsList sources={msg.sources} />
                  )}
                </div>
              ))
            )}
            {isChatting && (
              <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md mr-4 inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" aria-hidden="true" />
                Inspecting image and cross-checking leads...
              </div>
            )}
          </div>

          {chatError && (
            <div
              role="alert"
              className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-md text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{chatError}</span>
            </div>
          )}

          {/* Chat Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendChat();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              aria-label="Ask AI OSINT investigator about this image"
              placeholder="Ask about landmarks, signage, vehicles, shadows, or tampering clues..."
              className="flex-1 min-w-0 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            />
            <button
              type="submit"
              disabled={isChatting || !chatInput.trim() || evidence.corsRestricted}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Ask
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
