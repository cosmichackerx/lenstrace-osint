import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CloudSun,
  Compass,
  Crosshair,
  ExternalLink,
  Globe,
  MapPin,
  RotateCcw,
  Ruler,
  Sun,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { EvidenceItem } from '../types/osint';
import {
  calculateSolarPosition,
  degreesToCompass,
  encodeGeohash,
  encodeMaidenhead,
  formatDms,
  solveTimeFromShadow,
} from '../utils/solarMath';
import {
  buildHistoricalGeoPivotLinks,
  computeShadowVectorMetrics,
  type ProtractorPoint,
} from '../utils/shadowProtractor';
import {
  buildSyncedSunCalcUrl,
  buildWeatherCrossCheckLinks,
} from '../utils/socialGraph';
import { RadarSweepBadge, WorkspaceHeaderRadarBar } from './RadarSweepBadge';

interface GeoSolarLabPanelProps {
  evidence: EvidenceItem | null;
  queue: EvidenceItem[];
  onOpenClusterMap: () => void;
  onSelectEvidence: (id: string) => void;
  isTelemetryActive?: boolean;
}

type DragHandle = 'base' | 'top' | 'tip' | null;

function extractDateFromExif(dateTimeOriginal?: string): string {
  if (!dateTimeOriginal) return '2025-11-14';
  const m = dateTimeOriginal.match(/(\d{4})[:-](\d{2})[:-](\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return '2025-11-14';
}

function extractOffsetMinutes(offsetStr?: string, lon = 11.4): number {
  if (offsetStr) {
    const m = offsetStr.match(/([+-])(\d{2}):?(\d{2})/);
    if (m) {
      const sign = m[1] === '-' ? -1 : 1;
      return sign * (Number(m[2]) * 60 + Number(m[3]));
    }
  }
  return Math.round(lon / 15) * 60;
}

export function GeoSolarLabPanel({
  evidence,
  queue,
  onOpenClusterMap,
  onSelectEvidence,
  isTelemetryActive = false,
}: GeoSolarLabPanelProps) {
  const stageRef = useRef<HTMLDivElement>(null);

  const defaultLat = evidence?.metadata.gps?.latitude ?? 47.263311;
  const defaultLon = evidence?.metadata.gps?.longitude ?? 11.400981;
  const defaultDate = extractDateFromExif(evidence?.metadata.dateTimeOriginal);
  const defaultHeading = evidence?.metadata.gps?.imgDirection ?? 78.5;

  const [latInput, setLatInput] = useState(defaultLat.toFixed(6));
  const [lonInput, setLonInput] = useState(defaultLon.toFixed(6));
  const [dateInput, setDateInput] = useState(defaultDate);
  const [northUpDeg, setNorthUpDeg] = useState(Math.round(defaultHeading));
  const [objectHeightM, setObjectHeightM] = useState(12);

  // Dedicated SunCalc Pole Height & Shadow Length Calculator state
  const [poleHeightM, setPoleHeightM] = useState<string>('10');
  const [measuredShadowLengthM, setMeasuredShadowLengthM] = useState<string>('28.5');
  const [observedShadowAzimuth, setObservedShadowAzimuth] = useState<string>('48');

  // Interactive protractor handles on normalized 0..1 image canvas (default ~16° low-angle sun)
  const [basePt, setBasePt] = useState<ProtractorPoint>({ x: 0.34, y: 0.72 });
  const [topPt, setTopPt] = useState<ProtractorPoint>({ x: 0.34, y: 0.56 });
  const [tipPt, setTipPt] = useState<ProtractorPoint>({ x: 0.74, y: 0.67 });
  const [dragging, setDragging] = useState<DragHandle>(null);

  useEffect(() => {
    if (!evidence) return;
    if (evidence.metadata.gps) {
      setLatInput(evidence.metadata.gps.latitude.toFixed(6));
      setLonInput(evidence.metadata.gps.longitude.toFixed(6));
      if (typeof evidence.metadata.gps.imgDirection === 'number') {
        setNorthUpDeg(Math.round(evidence.metadata.gps.imgDirection));
      }
    }
    setDateInput(extractDateFromExif(evidence.metadata.dateTimeOriginal));
  }, [evidence?.id]);

  const parsedLat = Number(latInput);
  const parsedLon = Number(lonInput);
  const coordsValid =
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLon) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLon >= -180 &&
    parsedLon <= 180;

  const aspect =
    evidence && evidence.width > 0 && evidence.height > 0
      ? evidence.width / evidence.height
      : 4 / 3;

  const vectorMetrics = useMemo(
    () =>
      computeShadowVectorMetrics({
        basePt,
        topPt,
        tipPt,
        northUpBearingDeg: northUpDeg,
        imageAspect: aspect,
      }),
    [basePt, topPt, tipPt, northUpDeg, aspect],
  );

  const impliedShadowLengthM = Number(
    (objectHeightM * vectorMetrics.lengthToHeightRatio).toFixed(2),
  );

  const utcOffsetMin = useMemo(
    () =>
      extractOffsetMinutes(
        evidence?.metadata.offsetTimeOriginal,
        coordsValid ? parsedLon : 11.4,
      ),
    [evidence?.metadata.offsetTimeOriginal, coordsValid, parsedLon],
  );

  const solverResult = useMemo(() => {
    if (!coordsValid) return null;
    return solveTimeFromShadow({
      lat: parsedLat,
      lon: parsedLon,
      utcDateStr: dateInput,
      objectHeightM,
      shadowLengthM: impliedShadowLengthM,
      observedShadowBearingDeg: vectorMetrics.trueShadowBearingDeg,
      utcOffsetMinutes: utcOffsetMin,
    });
  }, [
    coordsValid,
    parsedLat,
    parsedLon,
    dateInput,
    objectHeightM,
    impliedShadowLengthM,
    vectorMetrics.trueShadowBearingDeg,
    utcOffsetMin,
  ]);

  const exifSolarCheck = useMemo(() => {
    if (!coordsValid || !evidence?.metadata.dateTimeOriginal) return null;
    const m = evidence.metadata.dateTimeOriginal.match(
      /(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/,
    );
    if (!m) return null;
    const localMs = Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6] || 0),
    );
    const utcDate = new Date(localMs - utcOffsetMin * 60_000);
    return calculateSolarPosition(parsedLat, parsedLon, utcDate);
  }, [coordsValid, evidence?.metadata.dateTimeOriginal, parsedLat, parsedLon, utcOffsetMin]);

  const geoPivots = useMemo(() => {
    if (!coordsValid) return [];
    return buildHistoricalGeoPivotLinks(
      parsedLat,
      parsedLon,
      dateInput,
      evidence?.metadata.city || evidence?.name,
    );
  }, [coordsValid, parsedLat, parsedLon, dateInput, evidence?.metadata.city, evidence?.name]);

  const parsedPoleHeight = Math.max(0.05, Number(poleHeightM) || 0);
  const parsedShadowLen = Math.max(0.05, Number(measuredShadowLengthM) || 0);
  const parsedObservedAz = observedShadowAzimuth.trim() === '' ? null : Number(observedShadowAzimuth);
  const validObservedAz =
    parsedObservedAz !== null && Number.isFinite(parsedObservedAz)
      ? ((parsedObservedAz % 360) + 360) % 360
      : null;

  const poleCalcSolver = useMemo(() => {
    if (!coordsValid || parsedPoleHeight <= 0 || parsedShadowLen <= 0) return null;
    return solveTimeFromShadow({
      lat: parsedLat,
      lon: parsedLon,
      utcDateStr: dateInput,
      objectHeightM: parsedPoleHeight,
      shadowLengthM: parsedShadowLen,
      observedShadowBearingDeg: validObservedAz,
      utcOffsetMinutes: utcOffsetMin,
    });
  }, [
    coordsValid,
    parsedLat,
    parsedLon,
    dateInput,
    parsedPoleHeight,
    parsedShadowLen,
    validObservedAz,
    utcOffsetMin,
  ]);

  const poleImpliedSunAz = validObservedAz !== null ? (validObservedAz + 180) % 360 : null;
  const bestPoleCandidate = poleCalcSolver?.candidates[0] ?? null;

  const syncedSunCalcUrl = useMemo(() => {
    if (!coordsValid) return 'https://www.suncalc.org/';
    return buildSyncedSunCalcUrl({
      lat: parsedLat,
      lon: parsedLon,
      utcDateStr: dateInput,
      timeHHMM: bestPoleCandidate?.localTime ?? '12:00',
      poleHeightM: parsedPoleHeight || 10,
    });
  }, [coordsValid, parsedLat, parsedLon, dateInput, bestPoleCandidate?.localTime, parsedPoleHeight]);

  const weatherLinks = useMemo(() => {
    if (!coordsValid) return [];
    return buildWeatherCrossCheckLinks(parsedLat, parsedLon, dateInput);
  }, [coordsValid, parsedLat, parsedLon, dateInput]);

  const possibleLocations = useMemo(() => {
    const list: Array<{
      id: string;
      label: string;
      source: string;
      confidence: string;
      lat: number | null;
      lon: number | null;
      detail: string;
    }> = [];
    if (evidence?.metadata.gps) {
      list.push({
        id: 'loc-exif',
        label: [evidence.metadata.city, evidence.metadata.country].filter(Boolean).join(', ') || 'EXIF Embedded GPS',
        source: 'EXIF GPS',
        confidence: 'High',
        lat: evidence.metadata.gps.latitude,
        lon: evidence.metadata.gps.longitude,
        detail: `Embedded camera coordinates (${evidence.metadata.gps.latitude.toFixed(5)}, ${evidence.metadata.gps.longitude.toFixed(5)})${
          typeof evidence.metadata.gps.imgDirection === 'number'
            ? ` · Heading ${evidence.metadata.gps.imgDirection.toFixed(1)}°`
            : ''
        }`,
      });
    }
    const aiHyps = [
      ...(evidence?.autopilotHandoff?.geolocationHypotheses ?? []),
      ...(evidence?.aiAnalysis?.geolocationHypotheses ?? []),
    ];
    const seen = new Set<string>();
    for (const h of aiHyps) {
      const key = `${h.placeName.toLowerCase()}-${h.country.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        id: `loc-ai-${list.length}`,
        label: `${h.placeName}, ${h.country}`,
        source: 'Vision AI',
        confidence: h.confidence,
        lat: typeof h.latitude === 'number' ? h.latitude : null,
        lon: typeof h.longitude === 'number' ? h.longitude : null,
        detail: h.evidence,
      });
    }
    return list;
  }, [evidence]);

  const geotaggedCount = queue.filter((q) => Boolean(q.metadata.gps)).length;

  const updatePointFromEvent = (e: React.PointerEvent<HTMLDivElement>, handle: DragHandle) => {
    if (!handle || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0.03, Math.min(0.97, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0.03, Math.min(0.97, (e.clientY - rect.top) / rect.height));
    if (handle === 'base') setBasePt({ x, y });
    else if (handle === 'top') setTopPt({ x, y });
    else if (handle === 'tip') setTipPt({ x, y });
  };

  const resetVectors = () => {
    setBasePt({ x: 0.34, y: 0.72 });
    setTopPt({ x: 0.34, y: 0.56 });
    setTipPt({ x: 0.74, y: 0.67 });
  };

  const applySampleVectorPreset = (preset: 'low-sun' | 'midday' | 'golden-west') => {
    if (preset === 'low-sun') {
      setBasePt({ x: 0.34, y: 0.72 });
      setTopPt({ x: 0.34, y: 0.56 });
      setTipPt({ x: 0.82, y: 0.68 });
    } else if (preset === 'midday') {
      setBasePt({ x: 0.5, y: 0.7 });
      setTopPt({ x: 0.5, y: 0.34 });
      setTipPt({ x: 0.55, y: 0.54 });
    } else {
      setBasePt({ x: 0.25, y: 0.72 });
      setTopPt({ x: 0.25, y: 0.48 });
      setTipPt({ x: 0.74, y: 0.62 });
    }
  };

  return (
    <div data-testid="geo-solar-lab-panel" className="space-y-6">
      {/* Workspace Header with Pulsing Radar Sweep */}
      <section className="surface-card relative overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <WorkspaceHeaderRadarBar active={isTelemetryActive || dragging !== null} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <RadarSweepBadge
              size="md"
              active={isTelemetryActive || dragging !== null}
              label="Geo and Solar Lab active radar"
            />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Visual Geolocation &amp; SunCalc Solar Lab
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Pole Height &amp; Shadow Length SunCalc azimuth/elevation calculator, interactive Shadow Vector Protractor, possible location confidence tracker, and historical weather &amp; satellite pivots.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="geo-lab-open-cluster-map"
              onClick={onOpenClusterMap}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              Open Cluster Map ({geotaggedCount} GPS)
            </button>
          </div>
        </div>

        {/* Coordinate & Date Sync Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <label htmlFor="geo-lat-input" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Latitude
            </label>
            <input
              id="geo-lat-input"
              type="text"
              value={latInput}
              onChange={(e) => setLatInput(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="geo-lon-input" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Longitude
            </label>
            <input
              id="geo-lon-input"
              type="text"
              value={lonInput}
              onChange={(e) => setLonInput(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="geo-date-input" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Reference Date (UTC)
            </label>
            <input
              id="geo-date-input"
              type="date"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="geo-height-input" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Ref Object Height (m)
            </label>
            <input
              id="geo-height-input"
              type="number"
              min={0.5}
              max={500}
              step={0.5}
              value={objectHeightM}
              onChange={(e) => setObjectHeightM(Math.max(0.5, Number(e.target.value) || 1))}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="geo-north-slider" className="font-medium text-slate-600 dark:text-slate-400">
                Scene Up-Axis Bearing
              </label>
              <span className="font-mono font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
                {northUpDeg}°
              </span>
            </div>
            <input
              id="geo-north-slider"
              type="range"
              min={0}
              max={359}
              step={1}
              value={northUpDeg}
              onChange={(e) => setNorthUpDeg(Number(e.target.value))}
              className="w-full accent-sky-700 mt-1.5"
            />
          </div>
        </div>

        {coordsValid && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
            <span>DMS: {formatDms(parsedLat, true)} {formatDms(parsedLon, false)}</span>
            <span>·</span>
            <span>Geohash: {encodeGeohash(parsedLat, parsedLon)}</span>
            <span>·</span>
            <span>Maidenhead: {encodeMaidenhead(parsedLat, parsedLon)}</span>
            {exifSolarCheck && (
              <>
                <span>·</span>
                <span className={exifSolarCheck.elevationDeg < 0 ? 'text-rose-700 dark:text-rose-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400'}>
                  EXIF Solar Check: {exifSolarCheck.elevationDeg}° elev ({exifSolarCheck.daylightState})
                </span>
              </>
            )}
          </div>
        )}
      </section>

      {/* Dedicated SunCalc Pole Height & Shadow Length Azimuth / Elevation Calculator */}
      <section
        data-testid="suncalc-pole-calculator"
        className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Ruler className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              SunCalc Solar Azimuth &amp; Elevation Calculator (Pole Height &amp; Shadow Length)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Enter any known pole, lamppost, or building height alongside its measured shadow length to solve solar elevation <span className="font-mono">atan(H/L)</span>, sun azimuth, and exact morning/afternoon capture times.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="suncalc-sync-protractor-btn"
              onClick={() => {
                setPoleHeightM(String(objectHeightM));
                setMeasuredShadowLengthM(String(impliedShadowLengthM));
                setObservedShadowAzimuth(String(Math.round(vectorMetrics.trueShadowBearingDeg)));
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
            >
              Sync from Protractor
            </button>
            <a
              href={syncedSunCalcUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="suncalc-deep-link"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md transition-colors whitespace-nowrap"
            >
              Open in SunCalc.org
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Inputs */}
          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="suncalc-pole-height" className="font-medium text-slate-700 dark:text-slate-300">
                  Pole / Object Height (m)
                </label>
                <span className="font-mono text-slate-500">H</span>
              </div>
              <input
                id="suncalc-pole-height"
                data-testid="suncalc-pole-height-input"
                type="number"
                min={0.1}
                max={1000}
                step={0.1}
                value={poleHeightM}
                onChange={(e) => setPoleHeightM(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="suncalc-shadow-len" className="font-medium text-slate-700 dark:text-slate-300">
                  Measured Shadow Length (m)
                </label>
                <span className="font-mono text-slate-500">L</span>
              </div>
              <input
                id="suncalc-shadow-len"
                data-testid="suncalc-shadow-length-input"
                type="number"
                min={0.1}
                max={5000}
                step={0.1}
                value={measuredShadowLengthM}
                onChange={(e) => setMeasuredShadowLengthM(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="suncalc-shadow-az" className="font-medium text-slate-700 dark:text-slate-300">
                  Observed Shadow Azimuth (° optional)
                </label>
                <span className="font-mono text-slate-500">0–359°</span>
              </div>
              <input
                id="suncalc-shadow-az"
                data-testid="suncalc-shadow-azimuth-input"
                type="number"
                min={0}
                max={359}
                step={1}
                value={observedShadowAzimuth}
                onChange={(e) => setObservedShadowAzimuth(e.target.value)}
                placeholder="e.g. 48 (NE)"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Live Computed Solar Angles & Capture Time Solutions */}
          <div className="lg:col-span-7 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
                <div className="text-[10px] font-mono uppercase text-slate-500">Solar Elevation</div>
                <div
                  data-testid="suncalc-elevation-readout"
                  className="text-base font-mono font-bold text-sky-700 dark:text-sky-400 tabular-nums mt-0.5"
                >
                  {poleCalcSolver ? `${poleCalcSolver.impliedElevationDeg}°` : '--'}
                </div>
              </div>
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
                <div className="text-[10px] font-mono uppercase text-slate-500">Ratio (L / H)</div>
                <div className="text-base font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {poleCalcSolver ? `${poleCalcSolver.lengthToHeightRatio}×` : '--'}
                </div>
              </div>
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
                <div className="text-[10px] font-mono uppercase text-slate-500">Sun Azimuth</div>
                <div
                  data-testid="suncalc-azimuth-readout"
                  className="text-base font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5"
                >
                  {bestPoleCandidate
                    ? `${bestPoleCandidate.sunAzimuthDeg}° ${degreesToCompass(bestPoleCandidate.sunAzimuthDeg)}`
                    : poleImpliedSunAz !== null
                      ? `${poleImpliedSunAz}° ${degreesToCompass(poleImpliedSunAz)}`
                      : '--'}
                </div>
              </div>
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
                <div className="text-[10px] font-mono uppercase text-slate-500">Best Capture</div>
                <div className="text-base font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {bestPoleCandidate ? `${bestPoleCandidate.localTime} Loc` : 'Out of Range'}
                </div>
              </div>
            </div>

            {poleCalcSolver ? (
              poleCalcSolver.feasible ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {poleCalcSolver.candidates.map((cand) => (
                    <div
                      key={`pole-${cand.period}`}
                      data-testid={`pole-candidate-${cand.period.toLowerCase()}`}
                      className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {cand.period} Solution
                        </span>
                        <span className="font-mono font-semibold text-sky-700 dark:text-sky-300 tabular-nums">
                          {cand.localTime} Loc ({cand.utcTime} UTC)
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                        Sun Az {cand.sunAzimuthDeg}° · Shadow {cand.shadowAzimuthDeg}° ({cand.shadowCompass})
                        {cand.bearingDeltaDeg !== null && ` · Δ ${cand.bearingDeltaDeg}°`}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  data-testid="pole-calc-infeasible"
                  className="p-3 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200"
                >
                  {poleCalcSolver.infeasibilityReason}
                </div>
              )
            ) : null}

            {/* Historical Weather Cross-Check Strip */}
            {weatherLinks.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  <CloudSun className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  Historical Weather Cross-Check ({dateInput} · Confirm Clear-Sky Shadows vs. Overcast)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {weatherLinks.map((wl) => (
                    <a
                      key={wl.id}
                      href={wl.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={wl.role}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-sky-400 text-slate-700 dark:text-slate-200 rounded transition-colors"
                    >
                      {wl.name}
                      <ExternalLink className="w-2.5 h-2.5 text-slate-400" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Possible Locations & Confidence Tracker */}
      {possibleLocations.length > 0 && (
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Possible Locations &amp; Geolocation Confidence ({possibleLocations.length})
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any candidate to sync coordinates into the Solar &amp; Satellite lab
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {possibleLocations.map((loc) => (
              <div
                key={loc.id}
                className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {loc.label}
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 shrink-0">
                      {loc.source} · {loc.confidence}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                    {loc.detail}
                  </p>
                </div>
                {loc.lat !== null && loc.lon !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setLatInput(loc.lat!.toFixed(6));
                      setLonInput(loc.lon!.toFixed(6));
                    }}
                    className="self-start text-[11px] font-mono font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    Sync {loc.lat.toFixed(5)}, {loc.lon.toFixed(5)} →
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Interactive Shadow Vector Protractor + Live Solar Solution */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Crosshair className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                Shadow Vector Protractor Canvas
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Drag <strong className="text-sky-600 dark:text-sky-400">Top</strong>,{' '}
                <strong className="text-emerald-600 dark:text-emerald-400">Base</strong>, and{' '}
                <strong className="text-amber-600 dark:text-amber-400">Shadow Tip</strong> handles onto a building, lamppost, or pedestrian.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => applySampleVectorPreset('low-sun')}
                className="px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded cursor-pointer"
              >
                Low Sun Preset
              </button>
              <button
                type="button"
                onClick={() => applySampleVectorPreset('midday')}
                className="px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded cursor-pointer"
              >
                Midday Preset
              </button>
              <button
                type="button"
                onClick={resetVectors}
                aria-label="Reset protractor handles"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Reset
              </button>
            </div>
          </div>

          <div
            ref={stageRef}
            data-testid="shadow-protractor-stage"
            onPointerMove={(e) => {
              if (dragging) updatePointFromEvent(e, dragging);
            }}
            onPointerUp={() => setDragging(null)}
            onPointerLeave={() => setDragging(null)}
            className="relative w-full aspect-[4/3] rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950 select-none touch-none"
          >
            {evidence?.objectUrl ? (
              <img
                src={evidence.objectUrl}
                alt={`Shadow vector protractor for ${evidence.name}`}
                draggable={false}
                className="w-full h-full object-contain block opacity-90"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                Load an evidence photo to plot shadow vectors.
              </div>
            )}

            {/* SVG Vector Overlay */}
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              {/* Object Vertical Line (Base -> Top) */}
              <line
                x1={basePt.x * 100}
                y1={basePt.y * 100}
                x2={topPt.x * 100}
                y2={topPt.y * 100}
                stroke="#38bdf8"
                strokeWidth="0.9"
                strokeDasharray="2 1"
              />
              {/* Cast Shadow Vector (Base -> Tip) */}
              <line
                x1={basePt.x * 100}
                y1={basePt.y * 100}
                x2={tipPt.x * 100}
                y2={tipPt.y * 100}
                stroke="#f59e0b"
                strokeWidth="1.15"
              />
              {/* Solar Ray Hypotenuse (Top -> Tip) */}
              <line
                x1={topPt.x * 100}
                y1={topPt.y * 100}
                x2={tipPt.x * 100}
                y2={tipPt.y * 100}
                stroke="#fde047"
                strokeWidth="0.65"
                strokeDasharray="1.5 1.5"
                opacity="0.85"
              />
            </svg>

            {/* Draggable Control Handles */}
            {(
              [
                { key: 'top', pt: topPt, label: 'TOP', color: 'bg-sky-500 border-white' },
                { key: 'base', pt: basePt, label: 'BASE', color: 'bg-emerald-500 border-white' },
                { key: 'tip', pt: tipPt, label: 'TIP', color: 'bg-amber-500 border-white' },
              ] as const
            ).map((h) => (
              <button
                key={h.key}
                type="button"
                aria-label={`Drag shadow protractor ${h.label} handle`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDragging(h.key);
                }}
                style={{
                  left: `${h.pt.x * 100}%`,
                  top: `${h.pt.y * 100}%`,
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 shadow-md cursor-grab active:cursor-grabbing flex items-center justify-center ${h.color}`}
              >
                <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 px-1 py-0.5 rounded bg-slate-950/85 text-[9px] font-mono font-semibold text-white whitespace-nowrap">
                  {h.label}
                </span>
              </button>
            ))}

            {/* Live HUD Readout Strip */}
            <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-slate-950/85 border border-slate-700/80 text-[11px] font-mono text-slate-100 tabular-nums">
              <span>Elev: <strong className="text-sky-400">{vectorMetrics.impliedElevationDeg}°</strong></span>
              <span>Ratio L/H: <strong className="text-amber-400">{vectorMetrics.lengthToHeightRatio}×</strong></span>
              <span>Shadow: <strong className="text-emerald-400">{vectorMetrics.trueShadowBearingDeg}° {vectorMetrics.trueShadowCompass}</strong></span>
              <span>Sun Az: <strong className="text-yellow-300">{vectorMetrics.impliedSunAzimuthDeg}° {vectorMetrics.impliedSunCompass}</strong></span>
            </div>
          </div>

          {queue.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Switch photo:</span>
              {queue.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onSelectEvidence(q.id)}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer ${
                    q.id === evidence?.id
                      ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-400 text-sky-900 dark:text-sky-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {q.name}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Computed Time-of-Day Candidates & 24h Solar Curve */}
        <section className="xl:col-span-5 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Sun className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              NOAA Solar Sync &amp; Capture Time Solver
            </h2>
            {solverResult && (
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                Noon {solverResult.solarNoonUtc} UTC · Peak {solverResult.maxDailyElevationDeg}°
              </span>
            )}
          </div>

          {solverResult ? (
            <>
              {solverResult.feasible ? (
                <div className="space-y-2.5">
                  {solverResult.candidates.map((cand) => (
                    <div
                      key={cand.period}
                      data-testid={`solar-candidate-${cand.period.toLowerCase()}`}
                      className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {cand.period} Capture Match
                        </span>
                        <span className="font-mono text-xs font-semibold text-sky-800 dark:text-sky-300 tabular-nums">
                          {cand.localTime} Local ({cand.utcTime} UTC)
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                        <span>Sun Az: {cand.sunAzimuthDeg}°</span>
                        <span>Shadow: {cand.shadowAzimuthDeg}° ({cand.shadowCompass})</span>
                        {cand.bearingDeltaDeg !== null && (
                          <span
                            className={
                              cand.bearingDeltaDeg <= 15
                                ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                : 'text-amber-700 dark:text-amber-400'
                            }
                          >
                            Δ {cand.bearingDeltaDeg}°
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                        {cand.orientationHint}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-3 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
                  {solverResult.infeasibilityReason || 'Shadow elevation exceeds daily solar peak for this date/latitude.'}
                </div>
              )}

              {/* 24-Hour Solar Elevation Arc Chart */}
              <div className="space-y-1.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="whitespace-nowrap">Solar Arc ({dateInput})</span>
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    Sunrise {solverResult.sunriseUtc ?? '--'} · Sunset {solverResult.sunsetUtc ?? '--'} UTC
                  </span>
                </div>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={solverResult.dayCurve} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} />
                      <XAxis
                        dataKey="utcLabel"
                        tick={{ fontSize: 10, fill: '#64748b' }}
                        interval={15}
                      />
                      <YAxis tick={{ fontSize: 10, fill: '#64748b' }} unit="°" />
                      <Tooltip
                        contentStyle={{
                          fontSize: '11px',
                          borderRadius: '6px',
                          backgroundColor: '#0f172a',
                          border: '1px solid #334155',
                          color: '#f1f5f9',
                        }}
                      />
                      <ReferenceLine y={0} stroke="#64748b" strokeDasharray="3 3" />
                      <ReferenceLine
                        y={vectorMetrics.impliedElevationDeg}
                        stroke="#f59e0b"
                        strokeDasharray="4 2"
                        label={{
                          value: `Protractor ${vectorMetrics.impliedElevationDeg}°`,
                          fill: '#f59e0b',
                          fontSize: 10,
                          position: 'insideTopRight',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="elevationDeg"
                        stroke="#0284c7"
                        fill="#0284c7"
                        fillOpacity={0.22}
                        name="Solar Elevation (°)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-rose-700 dark:text-rose-400">
              Enter valid latitude (-90..90) and longitude (-180..180) to compute solar arcs.
            </p>
          )}
        </section>
      </div>

      {/* 1-Click Historical Satellite, Street Imagery & Infrastructure Pivots */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Historical Satellite, Street-Level &amp; Transit Verification Pivots
            </h2>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Synced to {coordsValid ? `${parsedLat.toFixed(5)}, ${parsedLon.toFixed(5)}` : 'invalid coords'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {geoPivots.map((pivot) => (
            <a
              key={pivot.id}
              href={pivot.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 hover:border-sky-400 dark:hover:border-sky-600 transition-colors flex flex-col justify-between gap-2"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10px] font-mono uppercase tracking-wide text-sky-700 dark:text-sky-400">
                    {pivot.category}
                  </span>
                  <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-sky-600" aria-hidden="true" />
                </div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                  {pivot.name}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                  {pivot.description}
                </p>
              </div>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
