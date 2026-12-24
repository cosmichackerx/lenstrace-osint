import { useEffect, useMemo, useState } from 'react';
import { Check, Compass, Copy, ExternalLink, Sun } from 'lucide-react';
import type { EvidenceItem, PivotStatus, QueryBuilderParams } from '../types/osint';
import {
  buildOverpassQuery,
  exifDateToWindow,
  generateAllPivotQueries,
} from '../utils/queryBuilder';
import {
  calculateBuildingShadow,
  calculateSolarPosition,
  degreesToCompass,
  encodeGeohash,
  encodeMaidenhead,
  formatDms,
  solveTimeFromShadow,
} from '../utils/solarMath';

interface MapsGeoPanelProps {
  evidence: EvidenceItem;
  params: QueryBuilderParams;
  onChangeParams: (next: QueryBuilderParams) => void;
  pivotStatuses: Record<string, PivotStatus>;
  onCycleStatus: (id: string) => void;
}

const OVERPASS_OPTIONS: Array<{
  id: QueryBuilderParams['overpassFeature'];
  label: string;
}> = [
  { id: 'all', label: 'All Notable Landmarks' },
  { id: 'railway', label: 'Railway Stations & Trams' },
  { id: 'harbour', label: 'Ports, Cranes & Piers' },
  { id: 'bridge', label: 'Bridges & Footways' },
  { id: 'church', label: 'Churches & Bell Towers' },
  { id: 'tower', label: 'Towers, Masts & Chimneys' },
  { id: 'signage', label: 'Signage & Street Lamps' },
];

export function MapsGeoPanel({
  evidence,
  params,
  onChangeParams,
  pivotStatuses,
  onCycleStatus,
}: MapsGeoPanelProps) {
  const initialWindow = exifDateToWindow(
    evidence.metadata.dateTimeOriginal,
    7,
    evidence.metadata.offsetTimeOriginal,
  );
  const [chronoDate, setChronoDate] = useState(
    initialWindow.utcDate || '2025-11-14',
  );
  const [chronoUtcTime, setChronoUtcTime] = useState(
    initialWindow.utcTime || '14:42',
  );
  const [shadowCalcMode, setShadowCalcMode] = useState<'inverse' | 'forward'>('inverse');
  const [objectHeightM, setObjectHeightM] = useState<string>('18');
  const [measuredShadowM, setMeasuredShadowM] = useState<string>('34');
  const [observedBearingDeg, setObservedBearingDeg] = useState<string>('');
  const [localUtcOffsetHrs, setLocalUtcOffsetHrs] = useState<string>('1');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const win = exifDateToWindow(
      evidence.metadata.dateTimeOriginal,
      7,
      evidence.metadata.offsetTimeOriginal,
    );
    if (win.utcDate) setChronoDate(win.utcDate);
    if (win.utcTime) setChronoUtcTime(win.utcTime);
    if (evidence.metadata.offsetTimeOriginal) {
      const m = evidence.metadata.offsetTimeOriginal.match(/^([+-])(\d{2}):?(\d{2})/);
      if (m) {
        const sign = m[1] === '-' ? -1 : 1;
        const hrs = sign * (parseInt(m[2], 10) + parseInt(m[3], 10) / 60);
        setLocalUtcOffsetHrs(String(hrs));
      }
    }
  }, [evidence.id, evidence.metadata.dateTimeOriginal, evidence.metadata.offsetTimeOriginal]);

  const lat = parseFloat(params.latitude);
  const lon = parseFloat(params.longitude);
  const hasCoords =
    !Number.isNaN(lat) &&
    !Number.isNaN(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180;

  const solar = useMemo(() => {
    if (!hasCoords) return null;
    const iso = `${chronoDate}T${chronoUtcTime}:00Z`;
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return null;
    return calculateSolarPosition(lat, lon, dt);
  }, [hasCoords, lat, lon, chronoDate, chronoUtcTime]);

  const parsedHeightM = Math.max(0.1, parseFloat(objectHeightM) || 18);
  const parsedShadowM = Math.max(0.1, parseFloat(measuredShadowM) || 34);
  const parsedBearing =
    observedBearingDeg.trim() !== '' && Number.isFinite(parseFloat(observedBearingDeg))
      ? ((parseFloat(observedBearingDeg) % 360) + 360) % 360
      : null;
  const parsedOffsetMin = Number.isFinite(parseFloat(localUtcOffsetHrs))
    ? Math.round(parseFloat(localUtcOffsetHrs) * 60)
    : Math.round((hasCoords ? lon : 0) / 15) * 60;

  const forwardShadow = useMemo(() => {
    if (!solar) return null;
    return calculateBuildingShadow(parsedHeightM, solar);
  }, [solar, parsedHeightM]);

  const shadowSolver = useMemo(() => {
    if (!hasCoords) return null;
    return solveTimeFromShadow({
      lat,
      lon,
      utcDateStr: chronoDate,
      objectHeightM: parsedHeightM,
      shadowLengthM: parsedShadowM,
      observedShadowBearingDeg: parsedBearing,
      utcOffsetMinutes: parsedOffsetMin,
    });
  }, [
    hasCoords,
    lat,
    lon,
    chronoDate,
    parsedHeightM,
    parsedShadowM,
    parsedBearing,
    parsedOffsetMin,
  ]);

  const mapPivots = useMemo(
    () => generateAllPivotQueries(params).filter((q) => q.group === 'maps'),
    [params],
  );

  const overpassQl = useMemo(() => {
    if (!hasCoords) return '';
    return buildOverpassQuery(lat, lon, params.radiusKm * 1000, params.overpassFeature);
  }, [hasCoords, lat, lon, params.radiusKm, params.overpassFeature]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  const applyPresetCoords = (presetLat: string, presetLon: string, place: string) => {
    onChangeParams({
      ...params,
      latitude: presetLat,
      longitude: presetLon,
      placeName: place,
    });
  };

  const degToSvgCoords = (deg: number, r: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return {
      x: 110 + r * Math.cos(rad),
      y: 110 + r * Math.sin(rad),
    };
  };

  const cameraBearing = evidence.metadata.gps?.imgDirection;
  const inputClass =
    'w-full px-2.5 py-1.5 font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600';

  return (
    <div className="space-y-6">
      {/* 1. Coordinate Anchor & Format Conversions */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Geolocation, Maps &amp; Solar Chronolocation
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Convert coordinates, verify cast shadow bearings via NOAA solar math, and launch satellite, street-level, and Overpass queries
            </p>
          </div>
          {evidence.metadata.gps ? (
            <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400 font-medium">
              ● Seeded from EXIF GPS
            </span>
          ) : (
            <span className="text-xs font-mono text-amber-700 dark:text-amber-400">
              ▲ Manual Coordinate Entry (no EXIF GPS)
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 text-xs">
          <div className="space-y-1">
            <label htmlFor="geo-lat" className="block font-medium text-slate-700 dark:text-slate-300">
              Latitude (Decimal)
            </label>
            <input
              id="geo-lat"
              type="text"
              value={params.latitude}
              onChange={(e) => onChangeParams({ ...params, latitude: e.target.value })}
              placeholder="47.26331"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="geo-lon" className="block font-medium text-slate-700 dark:text-slate-300">
              Longitude (Decimal)
            </label>
            <input
              id="geo-lon"
              type="text"
              value={params.longitude}
              onChange={(e) => onChangeParams({ ...params, longitude: e.target.value })}
              placeholder="11.40098"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="geo-radius" className="block font-medium text-slate-700 dark:text-slate-300">
              Search Radius (km)
            </label>
            <input
              id="geo-radius"
              type="number"
              min={1}
              max={50}
              value={params.radiusKm}
              onChange={(e) =>
                onChangeParams({
                  ...params,
                  radiusKm: Math.max(1, Math.min(50, Number(e.target.value) || 5)),
                })
              }
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="geo-overpass-feature"
              className="block font-medium text-slate-700 dark:text-slate-300"
            >
              Overpass OSM Feature
            </label>
            <select
              id="geo-overpass-feature"
              value={params.overpassFeature}
              onChange={(e) =>
                onChangeParams({
                  ...params,
                  overpassFeature: e.target.value as QueryBuilderParams['overpassFeature'],
                })
              }
              className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-600"
            >
              {OVERPASS_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!hasCoords && (
          <div className="pt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>Quick coordinate hypotheses:</span>
            <button
              type="button"
              onClick={() => applyPresetCoords('33.74380', '73.17530', 'Bhara Kahu, Islamabad, Pakistan')}
              className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Islamabad (33.744, 73.175)
            </button>
            <button
              type="button"
              onClick={() => applyPresetCoords('53.52400', '9.93200', 'Port of Hamburg, Germany')}
              className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Hamburg Port (53.524, 9.932)
            </button>
            <button
              type="button"
              onClick={() => applyPresetCoords('25.04780', '121.51700', 'Taipei Main Station, Taiwan')}
              className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Taipei Center (25.048, 121.517)
            </button>
            <button
              type="button"
              onClick={() => applyPresetCoords('47.26331', '11.40098', 'Innsbruck Hauptbahnhof, Austria')}
              className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Innsbruck HBF (47.263, 11.401)
            </button>
          </div>
        )}

        {hasCoords && (
          <dl className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Degrees Minutes Seconds</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {formatDms(lat, true)} {formatDms(lon, false)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Geohash (Precision 9)</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {encodeGeohash(lat, lon, 9)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Maidenhead Grid</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {encodeMaidenhead(lat, lon)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Camera Heading / Altitude</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {cameraBearing !== undefined
                  ? `${cameraBearing}° (${degreesToCompass(cameraBearing)})`
                  : 'Not recorded'}
                {evidence.metadata.gps?.altitude !== undefined
                  ? ` · ${evidence.metadata.gps.altitude} m`
                  : ''}
              </dd>
            </div>
          </dl>
        )}
      </section>

      {/* 2. Solar Chronolocation & Compass Plotter + Overpass QL */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-baseline justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Solar Shadow Chronolocation
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              UTC Solar Math
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <label htmlFor="chrono-date" className="block font-medium text-slate-700 dark:text-slate-300">
                Date (UTC)
              </label>
              <input
                id="chrono-date"
                type="date"
                value={chronoDate}
                onChange={(e) => setChronoDate(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="chrono-time" className="block font-medium text-slate-700 dark:text-slate-300">
                Time (UTC)
              </label>
              <input
                id="chrono-time"
                type="time"
                value={chronoUtcTime}
                onChange={(e) => setChronoUtcTime(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          {solar ? (
            <div className="space-y-3 pt-1">
              <div className="flex flex-col sm:flex-row items-center gap-5">
                <svg
                  viewBox="0 0 220 220"
                  className="w-44 h-44 shrink-0"
                  role="img"
                  aria-label={`Compass rose showing sun azimuth ${solar.azimuthDeg} degrees and shadow direction ${solar.shadowAzimuthDeg} degrees`}
                >
                  <circle
                    cx="110"
                    cy="110"
                    r="92"
                    className="fill-slate-50 dark:fill-slate-950 stroke-slate-300 dark:stroke-slate-700"
                    strokeWidth="1.5"
                  />
                  <circle
                    cx="110"
                    cy="110"
                    r="60"
                    fill="none"
                    className="stroke-slate-200 dark:stroke-slate-800"
                    strokeDasharray="3 3"
                  />
                  <line x1="110" y1="18" x2="110" y2="202" className="stroke-slate-200 dark:stroke-slate-800" strokeWidth="1" />
                  <line x1="18" y1="110" x2="202" y2="110" className="stroke-slate-200 dark:stroke-slate-800" strokeWidth="1" />
                  <text x="110" y="13" textAnchor="middle" className="fill-slate-600 dark:fill-slate-300 text-[10px] font-mono font-semibold">N</text>
                  <text x="110" y="216" textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono">S</text>
                  <text x="210" y="113" textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono">E</text>
                  <text x="10" y="113" textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono">W</text>

                  {cameraBearing !== undefined && (() => {
                    const pt = degToSvgCoords(cameraBearing, 78);
                    return (
                      <line
                        x1="110"
                        y1="110"
                        x2={pt.x}
                        y2={pt.y}
                        stroke="#0284c7"
                        strokeWidth="2.5"
                        strokeDasharray="4 2"
                      />
                    );
                  })()}

                  {(() => {
                    const pt = degToSvgCoords(solar.shadowAzimuthDeg, 82);
                    return (
                      <line
                        x1="110"
                        y1="110"
                        x2={pt.x}
                        y2={pt.y}
                        className="stroke-slate-700 dark:stroke-slate-300"
                        strokeWidth="3"
                      />
                    );
                  })()}

                  {(() => {
                    const pt = degToSvgCoords(solar.azimuthDeg, 82);
                    return (
                      <>
                        <line
                          x1="110"
                          y1="110"
                          x2={pt.x}
                          y2={pt.y}
                          stroke="#d97706"
                          strokeWidth="2.5"
                        />
                        <circle cx={pt.x} cy={pt.y} r="6" fill="#f59e0b" stroke="#b45309" strokeWidth="1.5" />
                      </>
                    );
                  })()}

                  <circle cx="110" cy="110" r="4" className="fill-slate-900 dark:fill-slate-100" />
                </svg>

                <dl className="flex-1 grid grid-cols-2 gap-3 text-xs w-full">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Solar Elevation</dt>
                    <dd className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {solar.elevationDeg}°
                    </dd>
                    <dd className="text-[11px] text-slate-500 dark:text-slate-400">{solar.daylightState}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Sun Azimuth (Amber)</dt>
                    <dd className="text-base font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                      {solar.azimuthDeg}°
                    </dd>
                    <dd className="text-[11px] text-slate-500 dark:text-slate-400">{solar.compassLabel}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Shadow Bearing</dt>
                    <dd className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {solar.shadowAzimuthDeg}°
                    </dd>
                    <dd className="text-[11px] text-slate-500 dark:text-slate-400">
                      {solar.shadowCompassLabel}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Shadow Length Ratio</dt>
                    <dd className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {solar.shadowLengthRatio !== null ? `${solar.shadowLengthRatio}×` : 'N/A'}
                    </dd>
                    <dd className="text-[11px] text-slate-500 dark:text-slate-400">
                      {solar.shadowLengthRatio !== null ? 'per 1m vertical object' : 'Sun below horizon'}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                Amber: Sun azimuth · Slate: Cast shadow
                {cameraBearing !== undefined ? ' · Dashed blue: EXIF camera bearing' : ''}
              </div>
            </div>
          ) : (
            <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Enter latitude and longitude above to plot sun azimuth and cast shadow bearings.
            </p>
          )}
        </section>

        {/* Overpass Turbo Live Script */}
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Overpass Turbo Query (OSM Features)
              </h2>
              <div className="flex items-center gap-2 shrink-0">
                {hasCoords && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleCopy('overpass', overpassQl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedId === 'overpass' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                          Copy QL
                        </>
                      )}
                    </button>
                    <a
                      href={`https://overpass-turbo.eu/?Q=${encodeURIComponent(overpassQl)}&R`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded whitespace-nowrap shrink-0"
                    >
                      Run Overpass
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  </>
                )}
              </div>
            </div>

            <pre className="p-3.5 bg-slate-950 text-slate-100 text-xs font-mono rounded-md overflow-x-auto whitespace-pre-wrap break-all leading-relaxed min-h-[140px]">
              {hasCoords
                ? overpassQl
                : '// Provide coordinates above to build a live Overpass QL query\n// for stations, cranes, bridges, bell towers, or street furniture.'}
            </pre>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Overpass Turbo queries raw OpenStreetMap feature tags within {params.radiusKm} km of your target coordinates — ideal for pinpointing exact intersections where a tram stop, clock tower, or gantry crane co-occur.
          </p>
        </section>
      </div>

      {/* 2b. Solar Angle & Building Shadow Length Calculator (Forward + Inverse Time-of-Day Solver) */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Sun className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              Solar Angle &amp; Building Shadow Length Calculator
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Estimate capture time of day &amp; camera/building orientation from measured shadow lengths (inverse solver), or predict exact cast shadow length from building height.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Solar shadow calculator mode"
            className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={shadowCalcMode === 'inverse'}
              onClick={() => setShadowCalcMode('inverse')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                shadowCalcMode === 'inverse'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Shadow → Time &amp; Orientation
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={shadowCalcMode === 'forward'}
              onClick={() => setShadowCalcMode('forward')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                shadowCalcMode === 'forward'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Time → Shadow Length
            </button>
          </div>
        </div>

        {/* Inputs Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 text-xs">
          <div className="space-y-1">
            <label htmlFor="shadow-obj-height" className="block font-medium text-slate-700 dark:text-slate-300">
              Building / Object Height (m)
            </label>
            <input
              id="shadow-obj-height"
              type="number"
              min={0.1}
              step={0.5}
              value={objectHeightM}
              onChange={(e) => setObjectHeightM(e.target.value)}
              className={inputClass}
            />
            <div className="flex flex-wrap gap-1 pt-0.5">
              {[
                { label: '1.8m Person', val: '1.8' },
                { label: '6m Pole', val: '6' },
                { label: '18m Bldg', val: '18' },
                { label: '45m Tower', val: '45' },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setObjectHeightM(p.val)}
                  className="px-1.5 py-0.5 text-[10px] font-mono text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {shadowCalcMode === 'inverse' && (
            <div className="space-y-1">
              <label htmlFor="shadow-measured-len" className="block font-medium text-slate-700 dark:text-slate-300">
                Measured Shadow Length (m)
              </label>
              <input
                id="shadow-measured-len"
                type="number"
                min={0.1}
                step={0.5}
                value={measuredShadowM}
                onChange={(e) => setMeasuredShadowM(e.target.value)}
                className={inputClass}
              />
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Any consistent unit (meters or pixels) gives identical L/H ratio
              </div>
            </div>
          )}

          {shadowCalcMode === 'inverse' && (
            <div className="space-y-1">
              <label htmlFor="shadow-obs-bearing" className="block font-medium text-slate-700 dark:text-slate-300">
                Observed Shadow Bearing (°, optional)
              </label>
              <input
                id="shadow-obs-bearing"
                type="number"
                min={0}
                max={359}
                step={1}
                value={observedBearingDeg}
                onChange={(e) => setObservedBearingDeg(e.target.value)}
                placeholder="e.g. 315 (NW) to disambiguate AM/PM"
                className={inputClass}
              />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {[
                  { label: 'NW 315°', val: '315' },
                  { label: 'N 0°', val: '0' },
                  { label: 'NE 45°', val: '45' },
                  { label: 'Clear', val: '' },
                ].map((b) => (
                  <button
                    key={b.label}
                    type="button"
                    onClick={() => setObservedBearingDeg(b.val)}
                    className="px-1.5 py-0.5 text-[10px] font-mono text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded cursor-pointer"
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="shadow-tz-offset" className="block font-medium text-slate-700 dark:text-slate-300">
              Local Timezone Offset (UTC hrs)
            </label>
            <input
              id="shadow-tz-offset"
              type="number"
              min={-12}
              max={14}
              step={0.5}
              value={localUtcOffsetHrs}
              onChange={(e) => setLocalUtcOffsetHrs(e.target.value)}
              className={inputClass}
            />
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Reference date: {chronoDate}
            </div>
          </div>
        </div>

        {!hasCoords ? (
          <div className="py-6 border border-dashed border-slate-200 dark:border-slate-800 rounded-md text-center text-xs text-slate-500 dark:text-slate-400">
            Enter latitude and longitude above (or pick a quick coordinate preset) to solve solar angles and building shadow lengths.
          </div>
        ) : shadowCalcMode === 'forward' && forwardShadow ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
            {/* Forward Side-Profile Elevation Triangle SVG */}
            <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Shadow Geometry Side Profile
                </span>
                <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {chronoDate} {chronoUtcTime} UTC
                </span>
              </div>
              {(() => {
                const elev = Math.max(0, forwardShadow.elevationDeg);
                const shadowLen = forwardShadow.shadowLengthM;
                const clampedRatio =
                  shadowLen !== null ? Math.max(0.25, Math.min(3.2, shadowLen / forwardShadow.objectHeightM)) : 2.8;
                const bldgH = 74;
                const groundY = 126;
                const bldgX = 64;
                const shadowPx = Math.min(210, bldgH * clampedRatio);
                const tipX = bldgX + shadowPx;
                return (
                  <svg
                    viewBox="0 0 320 155"
                    className="w-full h-40"
                    role="img"
                    aria-label={`Building height ${forwardShadow.objectHeightM}m casts ${
                      shadowLen !== null ? `${shadowLen}m` : 'no'
                    } shadow at solar elevation ${forwardShadow.elevationDeg} degrees`}
                  >
                    {/* Ground line */}
                    <line x1="20" y1={groundY} x2="300" y2={groundY} className="stroke-slate-300 dark:stroke-slate-700" strokeWidth="1.5" />
                    {/* Building silhouette */}
                    <rect
                      x={bldgX - 24}
                      y={groundY - bldgH}
                      width="24"
                      height={bldgH}
                      className="fill-slate-700 dark:fill-slate-600"
                    />
                    <text
                      x={bldgX - 30}
                      y={groundY - bldgH / 2}
                      textAnchor="end"
                      className="fill-slate-700 dark:fill-slate-300 text-[10px] font-mono font-semibold"
                    >
                      H={forwardShadow.objectHeightM}m
                    </text>

                    {shadowLen !== null && elev > 0.5 ? (
                      <>
                        {/* Cast Shadow */}
                        <line x1={bldgX} y1={groundY} x2={tipX} y2={groundY} stroke="#0f172a" className="dark:stroke-slate-200" strokeWidth="5" />
                        {/* Sun Ray */}
                        <line
                          x1={bldgX - 38}
                          y1={Math.max(14, groundY - bldgH - (38 * bldgH) / shadowPx)}
                          x2={tipX}
                          y2={groundY}
                          stroke="#d97706"
                          strokeWidth="2"
                          strokeDasharray="4 3"
                        />
                        <circle
                          cx={bldgX - 38}
                          cy={Math.max(14, groundY - bldgH - (38 * bldgH) / shadowPx)}
                          r="6"
                          fill="#f59e0b"
                          stroke="#b45309"
                          strokeWidth="1.5"
                        />
                        {/* Angle Label */}
                        <text
                          x={tipX - 6}
                          y={groundY - 10}
                          textAnchor="end"
                          className="fill-amber-700 dark:fill-amber-400 text-[10px] font-mono font-semibold"
                        >
                          α={forwardShadow.elevationDeg}°
                        </text>
                        <text
                          x={(bldgX + tipX) / 2}
                          y={groundY + 18}
                          textAnchor="middle"
                          className="fill-slate-900 dark:fill-slate-100 text-[10px] font-mono font-semibold"
                        >
                          Shadow L = {shadowLen}m ({forwardShadow.shadowCompass})
                        </text>
                      </>
                    ) : (
                      <text
                        x="170"
                        y={groundY - 24}
                        textAnchor="middle"
                        className="fill-amber-700 dark:fill-amber-400 text-[11px] font-mono"
                      >
                        Sun below horizon ({forwardShadow.elevationDeg}°) — no direct shadow
                      </text>
                    )}
                  </svg>
                );
              })()}
            </div>

            {/* Forward Numeric Output */}
            <dl className="grid grid-cols-2 gap-3.5 text-xs content-start p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Predicted Shadow Length</dt>
                <dd className="text-lg font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {forwardShadow.shadowLengthM !== null ? `${forwardShadow.shadowLengthM} m` : 'No Shadow'}
                </dd>
                <dd className="text-[11px] text-slate-500 dark:text-slate-400">
                  For {forwardShadow.objectHeightM} m vertical height
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Solar Elevation (α)</dt>
                <dd className="text-lg font-mono font-semibold text-amber-700 dark:text-amber-400 mt-0.5 tabular-nums">
                  {forwardShadow.elevationDeg}°
                </dd>
                <dd className="text-[11px] text-slate-500 dark:text-slate-400">
                  {forwardShadow.daylightState}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Cast Shadow Bearing</dt>
                <dd className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {forwardShadow.shadowAzimuthDeg}° ({forwardShadow.shadowCompass})
                </dd>
                <dd className="text-[11px] text-slate-500 dark:text-slate-400">
                  Formula: L = H / tan(α)
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Sunlit Facade Orientation</dt>
                <dd className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {forwardShadow.sunAzimuthDeg}° ({forwardShadow.sunCompass})
                </dd>
                <dd className="text-[11px] text-slate-500 dark:text-slate-400">
                  Walls facing {forwardShadow.sunCompass} receive direct sun
                </dd>
              </div>
            </dl>
          </div>
        ) : shadowSolver ? (
          <div className="space-y-4 pt-2">
            {/* Summary Metrics Strip */}
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Implied Sun Angle (arctan H/L)</dt>
                <dd className="text-base font-mono font-semibold text-amber-700 dark:text-amber-400 mt-0.5 tabular-nums">
                  {shadowSolver.impliedElevationDeg}°
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Shadow / Height Ratio (L/H)</dt>
                <dd className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {shadowSolver.lengthToHeightRatio}×
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Max Solar Noon Elevation</dt>
                <dd className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {shadowSolver.maxDailyElevationDeg}° (@ {shadowSolver.solarNoonUtc} UTC)
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Daylight Window (UTC)</dt>
                <dd className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {shadowSolver.sunriseUtc ?? '—'} → {shadowSolver.sunsetUtc ?? '—'}
                </dd>
              </div>
            </dl>

            {/* 24-Hour Solar Elevation Curve + Candidate Intersection Markers */}
            {shadowSolver.dayCurve.length > 0 && (
              <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    24-Hour Solar Elevation Curve &amp; Shadow Angle Intersections
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Dashed Amber: Implied {shadowSolver.impliedElevationDeg}° · Dots: Solved AM/PM Times
                  </span>
                </div>
                {(() => {
                  const W = 640;
                  const H = 148;
                  const padL = 36;
                  const padR = 14;
                  const padT = 14;
                  const padB = 24;
                  const plotW = W - padL - padR;
                  const plotH = H - padT - padB;
                  const maxY = Math.max(45, Math.ceil((shadowSolver.maxDailyElevationDeg + 10) / 15) * 15);
                  const xForMin = (m: number) => padL + (m / 1440) * plotW;
                  const yForElev = (e: number) =>
                    padT + plotH - (Math.max(0, Math.min(maxY, e)) / maxY) * plotH;

                  const positivePoints = shadowSolver.dayCurve
                    .map((p) => `${xForMin(p.utcMinutes).toFixed(1)},${yForElev(p.elevationDeg).toFixed(1)}`)
                    .join(' ');
                  const targetY = yForElev(shadowSolver.impliedElevationDeg);

                  return (
                    <svg
                      viewBox={`0 0 ${W} ${H}`}
                      className="w-full h-36"
                      role="img"
                      aria-label={`24-hour solar elevation curve with target angle ${shadowSolver.impliedElevationDeg} degrees`}
                    >
                      {/* Horizontal grid */}
                      {[0, Math.round(maxY / 2), maxY].map((deg) => (
                        <g key={deg}>
                          <line
                            x1={padL}
                            y1={yForElev(deg)}
                            x2={W - padR}
                            y2={yForElev(deg)}
                            className="stroke-slate-200 dark:stroke-slate-800"
                            strokeWidth="1"
                          />
                          <text
                            x={padL - 5}
                            y={yForElev(deg) + 3}
                            textAnchor="end"
                            className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
                          >
                            {deg}°
                          </text>
                        </g>
                      ))}
                      {/* X axis hours */}
                      {[0, 360, 720, 1080, 1440].map((m) => (
                        <text
                          key={m}
                          x={xForMin(m)}
                          y={H - 6}
                          textAnchor="middle"
                          className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
                        >
                          {String(m / 60).padStart(2, '0')}:00
                        </text>
                      ))}
                      {/* Solar curve */}
                      <polyline
                        fill="none"
                        stroke="#0284c7"
                        strokeWidth="2"
                        points={positivePoints}
                      />
                      {/* Target Implied Elevation Horizontal Line */}
                      {shadowSolver.impliedElevationDeg <= maxY && (
                        <line
                          x1={padL}
                          y1={targetY}
                          x2={W - padR}
                          y2={targetY}
                          stroke="#d97706"
                          strokeWidth="1.5"
                          strokeDasharray="5 4"
                        />
                      )}
                      {/* Candidate intersection markers */}
                      {shadowSolver.candidates.map((cand) => {
                        const cx = xForMin(cand.utcMinutes);
                        const cy = yForElev(cand.elevationDeg);
                        return (
                          <g key={cand.period}>
                            <line
                              x1={cx}
                              y1={cy}
                              x2={cx}
                              y2={padT + plotH}
                              stroke="#059669"
                              strokeWidth="1"
                              strokeDasharray="2 2"
                            />
                            <circle cx={cx} cy={cy} r="5" fill="#10b981" stroke="#065f46" strokeWidth="1.5" />
                            <text
                              x={cx}
                              y={Math.max(11, cy - 8)}
                              textAnchor="middle"
                              className="fill-emerald-800 dark:fill-emerald-300 text-[9px] font-mono font-semibold"
                            >
                              {cand.utcTime}Z
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>
            )}

            {/* Solved Morning & Afternoon Candidates */}
            {!shadowSolver.feasible ? (
              <div
                role="alert"
                className="p-3.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-md text-xs text-amber-900 dark:text-amber-300"
              >
                <strong>Date / Latitude Falsification Signal:</strong> {shadowSolver.infeasibilityReason}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                {shadowSolver.candidates.map((cand) => (
                  <div
                    key={cand.period}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {cand.period} Candidate
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-mono font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
                          {cand.utcTime} UTC
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                          {cand.localTime} Local (UTC{Number(localUtcOffsetHrs) >= 0 ? '+' : ''}
                          {localUtcOffsetHrs})
                        </span>
                        {cand.bearingDeltaDeg !== null && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span
                              className={`font-mono font-semibold tabular-nums ${
                                cand.bearingDeltaDeg <= 12
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : cand.bearingDeltaDeg <= 35
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              Bearing Δ {cand.bearingDeltaDeg}°
                            </span>
                          </>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        Sun Azimuth {cand.sunAzimuthDeg}° · Shadow Bearing {cand.shadowAzimuthDeg}° ({cand.shadowCompass}) · Elevation {cand.elevationDeg}° (err ±{cand.elevationErrorDeg}°)
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {cand.orientationHint}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setChronoUtcTime(cand.utcTime)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-md whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
                    >
                      <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                      Apply {cand.utcTime} UTC to Compass
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* 3. Complete Map, Satellite, Street-Level & Skyline Pivots */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
        <div className="flex items-baseline justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Map, Satellite &amp; Street-Level Platform Pivots
          </h2>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {mapPivots.length} platforms
          </span>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {mapPivots.map((pivot) => {
            const status = pivotStatuses[pivot.id] ?? 'pending';
            return (
              <div
                key={pivot.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {pivot.platform}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span className="text-slate-600 dark:text-slate-300">{pivot.label}</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {pivot.queryText.replace(/\n/g, ' ')}
                  </div>
                  {pivot.fallbackNote && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {pivot.fallbackNote}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onCycleStatus(pivot.id)}
                    aria-label={`Set status for ${pivot.platform}, currently ${status}`}
                    className={`px-2.5 py-1 text-xs font-mono border rounded-md whitespace-nowrap cursor-pointer ${
                      status === 'lead'
                        ? 'text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40'
                        : status === 'checked'
                          ? 'text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/40'
                          : 'text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {status === 'lead'
                      ? '● Lead Found'
                      : status === 'checked'
                        ? '✓ Checked'
                        : '○ Pending'}
                  </button>
                  <a
                    href={pivot.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md whitespace-nowrap"
                  >
                    Open Map
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  {pivot.fallbackUrl && (
                    <a
                      href={pivot.fallbackUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                    >
                      Fallback
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
