import type {
  BuildingShadowEstimate,
  ShadowSolverResult,
  ShadowTimeCandidate,
  SolarCalculation,
  SolarDayPoint,
} from '../types/osint';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function degreesToCompass(deg: number): string {
  const normalized = ((deg % 360) + 360) % 360;
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const idx = Math.round(normalized / 22.5) % 16;
  return dirs[idx];
}

export function angularDifferenceDeg(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return Number(diff.toFixed(1));
}

export function formatUtcMinutes(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatDms(decimal: number, isLat: boolean): string {
  const abs = Math.abs(decimal);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = (minFloat - min) * 60;
  const hemi = isLat ? (decimal >= 0 ? 'N' : 'S') : decimal >= 0 ? 'E' : 'W';
  return `${deg}°${String(min).padStart(2, '0')}'${sec.toFixed(1).padStart(4, '0')}"${hemi}`;
}

/**
 * Encodes coordinates into a 9-character Geohash (useful for geospatial lookups & OSM indexing).
 */
export function encodeGeohash(lat: number, lon: number, precision = 9): string {
  const base32 = '0123456789bcdefghjkmnpqrstuvwxyz';
  let minLat = -90;
  let maxLat = 90;
  let minLon = -180;
  let maxLon = 180;
  let isLon = true;
  let bit = 0;
  let ch = 0;
  let hash = '';

  while (hash.length < precision) {
    if (isLon) {
      const mid = (minLon + maxLon) / 2;
      if (lon >= mid) {
        ch = (ch << 1) | 1;
        minLon = mid;
      } else {
        ch = ch << 1;
        maxLon = mid;
      }
    } else {
      const mid = (minLat + maxLat) / 2;
      if (lat >= mid) {
        ch = (ch << 1) | 1;
        minLat = mid;
      } else {
        ch = ch << 1;
        maxLat = mid;
      }
    }
    isLon = !isLon;
    bit++;
    if (bit === 5) {
      hash += base32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

/**
 * Encodes coordinates into a 6-character Maidenhead Grid Locator (widely used in RF/OSINT/geo).
 */
export function encodeMaidenhead(lat: number, lon: number): string {
  const adjLon = lon + 180;
  const adjLat = lat + 90;
  const A = 'A'.charCodeAt(0);
  const a = 'a'.charCodeAt(0);

  const f1 = String.fromCharCode(A + Math.floor(adjLon / 20));
  const f2 = String.fromCharCode(A + Math.floor(adjLat / 10));
  const s1 = Math.floor((adjLon % 20) / 2).toString();
  const s2 = Math.floor(adjLat % 10).toString();
  const sub1 = String.fromCharCode(a + Math.floor(((adjLon % 2) * 60) / 5));
  const sub2 = String.fromCharCode(a + Math.floor(((adjLat % 1) * 60) / 2.5));

  return `${f1}${f2}${s1}${s2}${sub1}${sub2}`;
}

/**
 * Computes solar elevation, solar azimuth, and cast shadow direction for chronolocation verification.
 * Uses NOAA simplified astronomical solar position equations.
 */
export function calculateSolarPosition(
  lat: number,
  lon: number,
  utcDate: Date,
): SolarCalculation {
  const julianDay = utcDate.getTime() / 86400000 + 2440587.5;
  const julianCentury = (julianDay - 2451545.0) / 36525.0;

  const geomMeanLongSun = (280.46646 + julianCentury * (36000.76983 + julianCentury * 0.0003032)) % 360;
  const geomMeanAnomSun = 357.52911 + julianCentury * (35999.05029 - 0.0001537 * julianCentury);
  const eccentEarthOrbit = 0.016708634 - julianCentury * (0.000042037 + 0.0000001267 * julianCentury);

  const sunEqOfCtr =
    Math.sin(geomMeanAnomSun * DEG2RAD) * (1.914602 - julianCentury * (0.004817 + 0.000014 * julianCentury)) +
    Math.sin(2 * geomMeanAnomSun * DEG2RAD) * (0.019993 - 0.000101 * julianCentury) +
    Math.sin(3 * geomMeanAnomSun * DEG2RAD) * 0.000289;

  const sunTrueLong = geomMeanLongSun + sunEqOfCtr;
  const sunAppLong = sunTrueLong - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * julianCentury) * DEG2RAD);

  const meanObliqEcliptic =
    23 + (26 + (21.448 - julianCentury * (46.815 + julianCentury * (0.00059 - julianCentury * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliqEcliptic + 0.00256 * Math.cos((125.04 - 1934.136 * julianCentury) * DEG2RAD);

  const sunDeclinRad = Math.asin(Math.sin(obliqCorr * DEG2RAD) * Math.sin(sunAppLong * DEG2RAD));

  const varY = Math.tan((obliqCorr / 2) * DEG2RAD) ** 2;
  const eqOfTimeMin =
    4 *
    RAD2DEG *
    (varY * Math.sin(2 * geomMeanLongSun * DEG2RAD) -
      2 * eccentEarthOrbit * Math.sin(geomMeanAnomSun * DEG2RAD) +
      4 * eccentEarthOrbit * varY * Math.sin(geomMeanAnomSun * DEG2RAD) * Math.cos(2 * geomMeanLongSun * DEG2RAD) -
      0.5 * varY * varY * Math.sin(4 * geomMeanLongSun * DEG2RAD) -
      1.25 * eccentEarthOrbit * eccentEarthOrbit * Math.sin(2 * geomMeanAnomSun * DEG2RAD));

  const utcMinutes =
    utcDate.getUTCHours() * 60 + utcDate.getUTCMinutes() + utcDate.getUTCSeconds() / 60;
  const trueSolarTimeMin = ((utcMinutes + eqOfTimeMin + 4 * lon) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 < 0 ? trueSolarTimeMin / 4 + 180 : trueSolarTimeMin / 4 - 180;

  const latRad = lat * DEG2RAD;
  const cosZenith = Math.max(
    -1,
    Math.min(
      1,
      Math.sin(latRad) * Math.sin(sunDeclinRad) +
        Math.cos(latRad) * Math.cos(sunDeclinRad) * Math.cos(hourAngleDeg * DEG2RAD),
    ),
  );
  const zenithRad = Math.acos(cosZenith);
  const elevationDeg = 90 - zenithRad * RAD2DEG;

  const sinZenith = Math.sin(zenithRad);
  let azimuthDeg = 0;
  if (Math.abs(sinZenith) > 1e-6) {
    const cosAz = Math.max(
      -1,
      Math.min(1, (Math.sin(latRad) * cosZenith - Math.sin(sunDeclinRad)) / (Math.cos(latRad) * sinZenith)),
    );
    const azBase = Math.acos(cosAz) * RAD2DEG;
    azimuthDeg = hourAngleDeg > 0 ? (azBase + 180) % 360 : (540 - azBase) % 360;
  }

  const shadowAzimuthDeg = (azimuthDeg + 180) % 360;
  const shadowLengthRatio =
    elevationDeg > 0.5 ? Number((1 / Math.tan(elevationDeg * DEG2RAD)).toFixed(2)) : null;

  let daylightState: SolarCalculation['daylightState'] = 'Night';
  if (elevationDeg >= 6) daylightState = 'Daylight';
  else if (elevationDeg >= 0) daylightState = 'Golden Hour';
  else if (elevationDeg >= -6) daylightState = 'Civil Twilight';

  return {
    elevationDeg: Number(elevationDeg.toFixed(2)),
    azimuthDeg: Number(azimuthDeg.toFixed(2)),
    shadowAzimuthDeg: Number(shadowAzimuthDeg.toFixed(2)),
    shadowLengthRatio,
    daylightState,
    compassLabel: degreesToCompass(azimuthDeg),
    shadowCompassLabel: degreesToCompass(shadowAzimuthDeg),
  };
}

/**
 * Forward calculator: Given vertical building/object height (m) and computed solar angles,
 * returns exact horizontal cast shadow length in meters and compass bearing.
 */
export function calculateBuildingShadow(
  objectHeightM: number,
  solar: SolarCalculation,
): BuildingShadowEstimate {
  const safeHeight = Math.max(0.01, Number.isFinite(objectHeightM) ? objectHeightM : 1);
  const shadowLengthM =
    solar.elevationDeg > 0.5
      ? Number((safeHeight / Math.tan(solar.elevationDeg * DEG2RAD)).toFixed(2))
      : null;

  return {
    objectHeightM: Number(safeHeight.toFixed(2)),
    shadowLengthM,
    elevationDeg: solar.elevationDeg,
    sunAzimuthDeg: solar.azimuthDeg,
    shadowAzimuthDeg: solar.shadowAzimuthDeg,
    sunCompass: solar.compassLabel,
    shadowCompass: solar.shadowCompassLabel,
    daylightState: solar.daylightState,
  };
}

function makeUtcDateAtMinutes(utcDateStr: string, utcMinutes: number): Date {
  const base = new Date(`${utcDateStr}T00:00:00Z`);
  return new Date(base.getTime() + utcMinutes * 60_000);
}

/**
 * Samples solar elevation & azimuth across a full 24-hour UTC day for plotting the solar arc.
 */
export function computeSolarDayCurve(
  lat: number,
  lon: number,
  utcDateStr: string,
  stepMinutes = 15,
): SolarDayPoint[] {
  const base = new Date(`${utcDateStr}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return [];
  const step = Math.max(2, Math.min(60, Math.round(stepMinutes)));
  const points: SolarDayPoint[] = [];
  for (let m = 0; m <= 1440; m += step) {
    const dt = new Date(base.getTime() + m * 60_000);
    const s = calculateSolarPosition(lat, lon, dt);
    points.push({
      utcMinutes: m,
      utcLabel: formatUtcMinutes(m),
      elevationDeg: s.elevationDeg,
      azimuthDeg: s.azimuthDeg,
      shadowAzimuthDeg: s.shadowAzimuthDeg,
    });
  }
  return points;
}

/**
 * Inverse Solar Chronolocation & Orientation Solver:
 * Given building/object height H, measured shadow length L, coordinates, and date,
 * computes implied solar elevation atan(H / L) and solves exact morning & afternoon
 * UTC/local times of day plus shadow bearing alignment & orientation hints.
 */
export function solveTimeFromShadow(options: {
  lat: number;
  lon: number;
  utcDateStr: string;
  objectHeightM: number;
  shadowLengthM: number;
  observedShadowBearingDeg?: number | null;
  utcOffsetMinutes?: number;
}): ShadowSolverResult {
  const { lat, lon, utcDateStr } = options;
  const safeHeight = Math.max(0.01, options.objectHeightM);
  const safeShadow = Math.max(0.01, options.shadowLengthM);
  const lengthToHeightRatio = Number((safeShadow / safeHeight).toFixed(3));
  const impliedElevationDeg = Number((Math.atan(safeHeight / safeShadow) * RAD2DEG).toFixed(2));
  const utcOffsetMin =
    typeof options.utcOffsetMinutes === 'number' && Number.isFinite(options.utcOffsetMinutes)
      ? options.utcOffsetMinutes
      : Math.round(lon / 15) * 60;

  const base = new Date(`${utcDateStr}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) {
    return {
      impliedElevationDeg,
      lengthToHeightRatio,
      maxDailyElevationDeg: 0,
      solarNoonUtc: '12:00',
      sunriseUtc: null,
      sunsetUtc: null,
      feasible: false,
      infeasibilityReason: 'Invalid reference date provided.',
      candidates: [],
      dayCurve: [],
    };
  }

  // Sweep 24h in 2-minute intervals to find solar noon, sunrise, sunset, and bracket crossings
  const samples: Array<{ m: number; elev: number }> = [];
  let peakIdx = 0;
  let maxElev = -90;
  let sunriseMin: number | null = null;
  let sunsetMin: number | null = null;

  for (let m = 0; m <= 1440; m += 2) {
    const s = calculateSolarPosition(lat, lon, makeUtcDateAtMinutes(utcDateStr, m));
    samples.push({ m, elev: s.elevationDeg });
    if (s.elevationDeg > maxElev) {
      maxElev = s.elevationDeg;
      peakIdx = samples.length - 1;
    }
    if (samples.length >= 2) {
      const prev = samples[samples.length - 2];
      if (prev.elev <= 0 && s.elevationDeg > 0 && sunriseMin === null) {
        sunriseMin = m;
      }
      if (prev.elev > 0 && s.elevationDeg <= 0) {
        sunsetMin = m;
      }
    }
  }

  const peakSample = samples[peakIdx];
  const dayCurve = computeSolarDayCurve(lat, lon, utcDateStr, 15);

  if (maxElev <= 0.5) {
    return {
      impliedElevationDeg,
      lengthToHeightRatio,
      maxDailyElevationDeg: Number(maxElev.toFixed(2)),
      solarNoonUtc: formatUtcMinutes(peakSample.m),
      sunriseUtc: null,
      sunsetUtc: null,
      feasible: false,
      infeasibilityReason: `Polar night at ${lat.toFixed(2)}° on ${utcDateStr} — the sun does not rise above the horizon.`,
      candidates: [],
      dayCurve,
    };
  }

  if (impliedElevationDeg > maxElev + 0.35) {
    return {
      impliedElevationDeg,
      lengthToHeightRatio,
      maxDailyElevationDeg: Number(maxElev.toFixed(2)),
      solarNoonUtc: formatUtcMinutes(peakSample.m),
      sunriseUtc: sunriseMin !== null ? formatUtcMinutes(sunriseMin) : null,
      sunsetUtc: sunsetMin !== null ? formatUtcMinutes(sunsetMin) : null,
      feasible: false,
      infeasibilityReason: `Implied sun angle (${impliedElevationDeg}°) exceeds the maximum solar noon elevation (${maxElev.toFixed(
        1,
      )}°) at ${lat.toFixed(2)}° on ${utcDateStr}. The photo was either taken closer to summer, at a lower latitude, or on sloped ground.`,
      candidates: [],
      dayCurve,
    };
  }

  // Helper to refine a crossing within [loM, hiM] using binary search
  const refineCrossing = (loM: number, hiM: number, ascending: boolean): number => {
    let lo = loM;
    let hi = hiM;
    for (let iter = 0; iter < 8; iter++) {
      const mid = (lo + hi) / 2;
      const elev = calculateSolarPosition(lat, lon, makeUtcDateAtMinutes(utcDateStr, mid)).elevationDeg;
      if (ascending ? elev < impliedElevationDeg : elev > impliedElevationDeg) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return (lo + hi) / 2;
  };

  const rawMatches: Array<{ period: 'Morning' | 'Afternoon'; utcMin: number }> = [];

  // Search ascending branch (morning) before solar noon
  for (let i = 1; i <= peakIdx; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (a.elev <= impliedElevationDeg && b.elev >= impliedElevationDeg) {
      rawMatches.push({
        period: 'Morning',
        utcMin: refineCrossing(a.m, b.m, true),
      });
      break;
    }
  }

  // Search descending branch (afternoon) after solar noon
  for (let i = peakIdx + 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (a.elev >= impliedElevationDeg && b.elev <= impliedElevationDeg) {
      rawMatches.push({
        period: 'Afternoon',
        utcMin: refineCrossing(a.m, b.m, false),
      });
      break;
    }
  }

  // If implied elevation is essentially at solar noon peak
  if (rawMatches.length === 0 && Math.abs(maxElev - impliedElevationDeg) <= 0.35) {
    rawMatches.push({ period: 'Afternoon', utcMin: peakSample.m });
  }

  const hasObservedBearing =
    typeof options.observedShadowBearingDeg === 'number' &&
    Number.isFinite(options.observedShadowBearingDeg);

  const candidates: ShadowTimeCandidate[] = rawMatches.map(({ period, utcMin }) => {
    const dt = makeUtcDateAtMinutes(utcDateStr, utcMin);
    const sol = calculateSolarPosition(lat, lon, dt);
    const predLen =
      sol.elevationDeg > 0.5
        ? Number((safeHeight / Math.tan(sol.elevationDeg * DEG2RAD)).toFixed(2))
        : safeShadow;
    const bearingDeltaDeg = hasObservedBearing
      ? angularDifferenceDeg(sol.shadowAzimuthDeg, options.observedShadowBearingDeg!)
      : null;

    let orientationHint: string;
    if (bearingDeltaDeg !== null) {
      if (bearingDeltaDeg <= 12) {
        orientationHint = `Strong bearing match (Δ ${bearingDeltaDeg}°) — observed shadow confirms ${period.toLowerCase()} capture with shadow pointing ${sol.shadowCompassLabel}.`;
      } else if (bearingDeltaDeg <= 35) {
        orientationHint = `Moderate bearing match (Δ ${bearingDeltaDeg}°) — verify map North alignment or slope distortion.`;
      } else {
        orientationHint = `Bearing mismatch (Δ ${bearingDeltaDeg}°) — sun casts shadow toward ${sol.shadowAzimuthDeg}° (${sol.shadowCompassLabel}), likely ruling out ${period.toLowerCase()} if compass bearing is accurate.`;
      }
    } else {
      const facadeFacingSun = Math.round(sol.azimuthDeg);
      orientationHint = `Sunlit facade faces ~${facadeFacingSun}° (${sol.compassLabel}); shadows fall toward ${Math.round(
        sol.shadowAzimuthDeg,
      )}° (${sol.shadowCompassLabel}).`;
    }

    return {
      period,
      utcTime: formatUtcMinutes(utcMin),
      localTime: formatUtcMinutes(utcMin + utcOffsetMin),
      utcMinutes: Math.round(utcMin),
      elevationDeg: sol.elevationDeg,
      targetElevationDeg: impliedElevationDeg,
      elevationErrorDeg: Number(Math.abs(sol.elevationDeg - impliedElevationDeg).toFixed(2)),
      predictedShadowLengthM: predLen,
      sunAzimuthDeg: sol.azimuthDeg,
      shadowAzimuthDeg: sol.shadowAzimuthDeg,
      shadowCompass: sol.shadowCompassLabel,
      bearingDeltaDeg,
      orientationHint,
    };
  });

  // Sort best bearing match first when analyst supplies observed shadow compass bearing
  if (hasObservedBearing) {
    candidates.sort(
      (a, b) => (a.bearingDeltaDeg ?? 999) - (b.bearingDeltaDeg ?? 999),
    );
  }

  return {
    impliedElevationDeg,
    lengthToHeightRatio,
    maxDailyElevationDeg: Number(maxElev.toFixed(2)),
    solarNoonUtc: formatUtcMinutes(peakSample.m),
    sunriseUtc: sunriseMin !== null ? formatUtcMinutes(sunriseMin) : null,
    sunsetUtc: sunsetMin !== null ? formatUtcMinutes(sunsetMin) : null,
    feasible: candidates.length > 0,
    candidates,
    dayCurve,
  };
}

