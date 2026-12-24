import type {
  EvidenceItem,
  NormalizedTimelineEvent,
  TimelineOverride,
  TimezonePreset,
} from '../types/osint';
import { computeHaversineKm } from './batchCorrelation';

export const TIMEZONE_PRESETS: TimezonePreset[] = [
  { id: 'UTC', label: 'UTC (Z)', offsetMinutes: 0 },
  { id: 'America/Los_Angeles', label: 'US Pacific (UTC-08:00)', offsetMinutes: -480 },
  { id: 'America/New_York', label: 'US Eastern (UTC-05:00)', offsetMinutes: -300 },
  { id: 'Europe/London', label: 'London (UTC+00:00)', offsetMinutes: 0 },
  { id: 'Europe/Vienna', label: 'Central Europe (UTC+01:00)', offsetMinutes: 60 },
  { id: 'Europe/Kyiv', label: 'Eastern Europe (UTC+02:00)', offsetMinutes: 120 },
  { id: 'Europe/Moscow', label: 'Moscow / Istanbul (UTC+03:00)', offsetMinutes: 180 },
  { id: 'Asia/Karachi', label: 'Islamabad / Karachi (UTC+05:00)', offsetMinutes: 300 },
  { id: 'Asia/Kolkata', label: 'India IST (UTC+05:30)', offsetMinutes: 330 },
  { id: 'Asia/Taipei', label: 'Taipei / Beijing / Singapore (UTC+08:00)', offsetMinutes: 480 },
  { id: 'Asia/Tokyo', label: 'Tokyo / Seoul (UTC+09:00)', offsetMinutes: 540 },
];

export function parseOffsetStringToMinutes(offset?: string): number | null {
  if (!offset) return null;
  const trimmed = offset.trim().toUpperCase();
  if (trimmed === 'Z' || trimmed === 'UTC') return 0;
  const m = trimmed.match(/^([+-])(\d{1,2}):?(\d{2})$/);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

export function formatOffsetMinutes(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

export function formatUtcTimestampInOffset(
  utcMs: number,
  targetOffsetMinutes: number,
): string {
  const shifted = new Date(utcMs + targetOffsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const mo = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const h = String(shifted.getUTCHours()).padStart(2, '0');
  const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
  const s = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${y}-${mo}-${d} ${h}:${mi}:${s}`;
}

export function formatDurationDelta(ms: number): string {
  if (ms < 0) return '0s';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}m ${totalSec % 60}s`;
  const totalHr = Math.floor(totalMin / 60);
  if (totalHr < 24) return `${totalHr}h ${totalMin % 60}m`;
  const days = Math.floor(totalHr / 24);
  return `${days}d ${totalHr % 24}h`;
}

function parseRawTimestampToWallClockMs(raw: string): {
  wallMs: number;
  rawHourFloat: number;
} | null {
  const m = raw.match(
    /(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = Number(m[4] ?? '12');
  const mi = Number(m[5] ?? '0');
  const ss = Number(m[6] ?? '0');
  const dt = Date.UTC(y, mo - 1, d, hh, mi, ss);
  if (Number.isNaN(dt)) return null;
  return {
    wallMs: dt,
    rawHourFloat: hh + mi / 60 + ss / 3600,
  };
}

/**
 * Extracts raw timestamp provenance from an EvidenceItem in strict forensic priority order:
 * 1) Manual analyst override
 * 2) EXIF DateTimeOriginal
 * 3) EXIF DateTime / XMP:CreateDate / PNG:tIME
 * 4) Filename heuristic date
 */
function resolveEvidenceTimestamp(
  item: EvidenceItem,
  override?: TimelineOverride,
): {
  source: NormalizedTimelineEvent['timestampSource'];
  rawTimestamp: string;
  wallMs: number | null;
  rawHourFloat: number | null;
  sourceOffsetMinutes: number;
  offsetConfidence: NormalizedTimelineEvent['offsetConfidence'];
} {
  const exifOffset = parseOffsetStringToMinutes(item.metadata.offsetTimeOriginal);

  if (override?.manualIsoTimestamp?.trim()) {
    const parsed = parseRawTimestampToWallClockMs(override.manualIsoTimestamp.trim());
    if (parsed) {
      const off = override.assumedOffsetMinutes ?? exifOffset ?? 0;
      return {
        source: 'Manual Override',
        rawTimestamp: override.manualIsoTimestamp.trim(),
        wallMs: parsed.wallMs,
        rawHourFloat: parsed.rawHourFloat,
        sourceOffsetMinutes: off,
        offsetConfidence: 'Analyst Override',
      };
    }
  }

  if (item.metadata.dateTimeOriginal) {
    const parsed = parseRawTimestampToWallClockMs(item.metadata.dateTimeOriginal);
    if (parsed) {
      const off =
        override?.assumedOffsetMinutes !== undefined
          ? override.assumedOffsetMinutes
          : exifOffset ?? 0;
      return {
        source: 'EXIF DateTimeOriginal',
        rawTimestamp: item.metadata.dateTimeOriginal,
        wallMs: parsed.wallMs,
        rawHourFloat: parsed.rawHourFloat,
        sourceOffsetMinutes: off,
        offsetConfidence:
          override?.assumedOffsetMinutes !== undefined
            ? 'Analyst Override'
            : exifOffset !== null
              ? 'EXIF Offset'
              : 'Assumed UTC',
      };
    }
  }

  const secondaryTag = item.metadata.entries.find((e) =>
    ['DateTime', 'XMP:CreateDate', 'PNG:tIME'].includes(e.tag),
  );
  if (secondaryTag) {
    const parsed = parseRawTimestampToWallClockMs(secondaryTag.value);
    if (parsed) {
      const off =
        override?.assumedOffsetMinutes !== undefined
          ? override.assumedOffsetMinutes
          : exifOffset ?? 0;
      return {
        source: secondaryTag.tag,
        rawTimestamp: secondaryTag.value,
        wallMs: parsed.wallMs,
        rawHourFloat: parsed.rawHourFloat,
        sourceOffsetMinutes: off,
        offsetConfidence:
          override?.assumedOffsetMinutes !== undefined
            ? 'Analyst Override'
            : exifOffset !== null
              ? 'EXIF Offset'
              : 'Assumed UTC',
      };
    }
  }

  if (item.filenameHeuristic.extractedDate) {
    const parsed = parseRawTimestampToWallClockMs(item.filenameHeuristic.extractedDate);
    if (parsed) {
      const off = override?.assumedOffsetMinutes ?? 0;
      return {
        source: 'Filename Heuristic',
        rawTimestamp: item.filenameHeuristic.extractedDate,
        wallMs: parsed.wallMs,
        rawHourFloat: parsed.rawHourFloat,
        sourceOffsetMinutes: off,
        offsetConfidence:
          override?.assumedOffsetMinutes !== undefined
            ? 'Analyst Override'
            : 'Assumed UTC',
      };
    }
  }

  return {
    source: 'Undated',
    rawTimestamp: 'No embedded date',
    wallMs: null,
    rawHourFloat: null,
    sourceOffsetMinutes: override?.assumedOffsetMinutes ?? 0,
    offsetConfidence: 'Assumed UTC',
  };
}

/**
 * Builds the chronologically sorted, timezone-normalized event series across all ingested photos.
 */
export function buildNormalizedTimeline(
  items: EvidenceItem[],
  targetOffsetMinutes: number,
  overrides: Record<string, TimelineOverride> = {},
): NormalizedTimelineEvent[] {
  const events: NormalizedTimelineEvent[] = items.map((item) => {
    const override = overrides[item.id];
    const skewMinutes = override?.clockSkewMinutes ?? 0;
    const resolved = resolveEvidenceTimestamp(item, override);

    if (resolved.wallMs === null) {
      return {
        evidenceId: item.id,
        fileName: item.name,
        cameraLabel:
          [item.metadata.cameraMake, item.metadata.cameraModel].filter(Boolean).join(' ') ||
          item.filenameHeuristic.likelyOrigin,
        timestampSource: resolved.source,
        rawTimestamp: resolved.rawTimestamp,
        sourceOffsetMinutes: resolved.sourceOffsetMinutes,
        offsetConfidence: resolved.offsetConfidence,
        clockSkewMinutes: skewMinutes,
        normalizedUtcMs: null,
        normalizedUtcLabel: 'Undated (set manual override)',
        targetZoneLabel: 'Undated',
        rawHourFloat: null,
        targetHourFloat: null,
        deltaFromPrevMs: null,
        deltaFromPrevLabel: null,
        distanceFromPrevKm: null,
        impliedSpeedKmh: null,
        hasGps: Boolean(item.metadata.gps),
        gps: item.metadata.gps,
      };
    }

    // Convert camera wall-clock time to true UTC by subtracting source offset + applying clock skew
    const normalizedUtcMs =
      resolved.wallMs - resolved.sourceOffsetMinutes * 60_000 + skewMinutes * 60_000;
    const targetShifted = new Date(normalizedUtcMs + targetOffsetMinutes * 60_000);
    const targetHourFloat =
      targetShifted.getUTCHours() +
      targetShifted.getUTCMinutes() / 60 +
      targetShifted.getUTCSeconds() / 3600;

    return {
      evidenceId: item.id,
      fileName: item.name,
      cameraLabel:
        [item.metadata.cameraMake, item.metadata.cameraModel].filter(Boolean).join(' ') ||
        item.filenameHeuristic.likelyOrigin,
      timestampSource: resolved.source,
      rawTimestamp: resolved.rawTimestamp,
      sourceOffsetMinutes: resolved.sourceOffsetMinutes,
      offsetConfidence: resolved.offsetConfidence,
      clockSkewMinutes: skewMinutes,
      normalizedUtcMs,
      normalizedUtcLabel: `${formatUtcTimestampInOffset(normalizedUtcMs, 0)} UTC`,
      targetZoneLabel: `${formatUtcTimestampInOffset(normalizedUtcMs, targetOffsetMinutes)} (UTC${formatOffsetMinutes(targetOffsetMinutes)})`,
      rawHourFloat: resolved.rawHourFloat,
      targetHourFloat,
      deltaFromPrevMs: null,
      deltaFromPrevLabel: null,
      distanceFromPrevKm: null,
      impliedSpeedKmh: null,
      hasGps: Boolean(item.metadata.gps),
      gps: item.metadata.gps,
    };
  });

  // Sort dated events chronologically first, keeping undated items at the end
  events.sort((a, b) => {
    if (a.normalizedUtcMs !== null && b.normalizedUtcMs !== null) {
      return a.normalizedUtcMs - b.normalizedUtcMs;
    }
    if (a.normalizedUtcMs !== null) return -1;
    if (b.normalizedUtcMs !== null) return 1;
    return a.fileName.localeCompare(b.fileName);
  });

  // Compute consecutive time deltas & implied travel speeds between dated events
  let prevDated: NormalizedTimelineEvent | null = null;
  for (const ev of events) {
    if (ev.normalizedUtcMs !== null && prevDated && prevDated.normalizedUtcMs !== null) {
      const deltaMs = ev.normalizedUtcMs - prevDated.normalizedUtcMs;
      ev.deltaFromPrevMs = deltaMs;
      ev.deltaFromPrevLabel = formatDurationDelta(deltaMs);

      if (ev.gps && prevDated.gps) {
        const km = computeHaversineKm(
          prevDated.gps.latitude,
          prevDated.gps.longitude,
          ev.gps.latitude,
          ev.gps.longitude,
        );
        ev.distanceFromPrevKm = Number(km.toFixed(2));
        if (deltaMs > 1000) {
          ev.impliedSpeedKmh = Number((km / (deltaMs / 3_600_000)).toFixed(1));
        }
      }
    }
    if (ev.normalizedUtcMs !== null) {
      prevDated = ev;
    }
  }

  return events;
}

export function exportTimelineCsv(
  events: NormalizedTimelineEvent[],
  targetZoneName: string,
): string {
  const header = [
    'Sequence',
    'FileName',
    'CameraOrOrigin',
    'TimestampSource',
    'RawTimestamp',
    'AssumedOffset',
    'ClockSkewMin',
    'NormalizedUTC',
    `TargetZone(${targetZoneName})`,
    'DeltaFromPrevious',
    'DistanceKm',
    'ImpliedSpeedKmh',
  ];
  const esc = (v: string | number | null | undefined) =>
    `"${String(v ?? '').replace(/"/g, '""')}"`;

  const rows = events.map((ev, idx) =>
    [
      idx + 1,
      ev.fileName,
      ev.cameraLabel,
      ev.timestampSource,
      ev.rawTimestamp,
      formatOffsetMinutes(ev.sourceOffsetMinutes),
      ev.clockSkewMinutes,
      ev.normalizedUtcLabel,
      ev.targetZoneLabel,
      ev.deltaFromPrevLabel ?? '',
      ev.distanceFromPrevKm ?? '',
      ev.impliedSpeedKmh ?? '',
    ]
      .map(esc)
      .join(','),
  );
  return [header.join(','), ...rows].join('\n');
}
