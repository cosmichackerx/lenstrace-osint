import type {
  AnalyticsHistogramBin,
  BatchExifAnalytics,
  EvidenceItem,
  ExifDiffResult,
  ExifDiffRow,
  ExifDiffStatus,
  MetadataEntry,
} from '../types/osint';

const GROUP_ORDER: MetadataEntry['group'][] = [
  'File',
  'EXIF',
  'Camera',
  'GPS',
  'XMP',
  'IPTC',
  'PNG',
  'WebP',
  'Structure',
];

function findEntryValue(ev: EvidenceItem, tagPattern: RegExp): string | null {
  const hit = ev.metadata.entries.find((e) => tagPattern.test(e.tag));
  return hit ? hit.value : null;
}

/**
 * Parses numeric values out of EXIF formatted strings such as:
 * "35 mm", "f/8", "f/1.8", "ISO 200", "200", "1/500 s", "0.002 s".
 */
export function parseExifNumeric(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  // Fractional shutter speed e.g. "1/500 s" or "1/180"
  const fracMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return num / den;
    }
  }
  // Standard decimal number e.g. "f/1.8", "35 mm", "ISO 200"
  const numMatch = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (numMatch) {
    const val = Number(numMatch[1]);
    if (Number.isFinite(val)) return val;
  }
  return null;
}

/**
 * Extracts YYYY-MM-DD and integer hour (0..23) from EXIF timestamps or filename heuristics.
 */
export function extractCaptureDateAndHour(ev: EvidenceItem): {
  dateKey: string | null;
  hour: number | null;
} {
  const candidates = [
    ev.metadata.dateTimeOriginal,
    findEntryValue(ev, /^(DateTimeOriginal|CreateDate|DateTimeDigitized|DateTime)$/i),
    ev.filenameHeuristic.extractedDate,
  ];

  for (const raw of candidates) {
    if (!raw) continue;
    const fullMatch = raw.match(/(\d{4})[-:](\d{2})[-:](\d{2})(?:[T\s]+(\d{2}):(\d{2}))?/);
    if (fullMatch) {
      const dateKey = `${fullMatch[1]}-${fullMatch[2]}-${fullMatch[3]}`;
      const hour = fullMatch[4] !== undefined ? Number(fullMatch[4]) : null;
      return {
        dateKey,
        hour: hour !== null && hour >= 0 && hour <= 23 ? hour : null,
      };
    }
  }
  return { dateKey: null, hour: null };
}

/**
 * Builds a unified multi-photo side-by-side EXIF / XMP / IPTC / File diff table
 * comparing 2..N selected forensic photos row by row.
 */
export function buildSideBySideExifDiff(items: EvidenceItem[]): ExifDiffResult {
  if (items.length === 0) {
    return {
      items: [],
      rows: [],
      groups: [],
      summary: {
        totalTags: 0,
        identicalCount: 0,
        differentCount: 0,
        partialCount: 0,
      },
    };
  }

  // Seed core high-signal forensic rows first, then merge every parsed metadata tag
  const rowMap = new Map<
    string,
    {
      group: MetadataEntry['group'];
      tag: string;
      values: Array<string | null>;
      osintRelevance?: string;
    }
  >();

  const setCell = (
    group: MetadataEntry['group'],
    tag: string,
    index: number,
    value: string | null,
    osintRelevance?: string,
  ) => {
    const key = `${group}::${tag}`;
    let existing = rowMap.get(key);
    if (!existing) {
      existing = {
        group,
        tag,
        values: new Array<string | null>(items.length).fill(null),
        osintRelevance,
      };
      rowMap.set(key, existing);
    }
    if (value !== null && value.trim() !== '') {
      existing.values[index] = existing.values[index]
        ? existing.values[index] === value
          ? value
          : `${existing.values[index]} | ${value}`
        : value;
    }
    if (!existing.osintRelevance && osintRelevance) {
      existing.osintRelevance = osintRelevance;
    }
  };

  items.forEach((ev, idx) => {
    setCell('File', 'Format & MIME', idx, `${ev.metadata.structure.format} (${ev.mimeType})`, 'Container signature');
    setCell('File', 'Dimensions', idx, ev.width && ev.height ? `${ev.width} × ${ev.height} px` : null, 'Resolution / crop indicator');
    setCell('File', 'Byte Size', idx, `${ev.byteLength.toLocaleString()} bytes`, 'Recompression indicator');
    setCell('File', 'SHA-256 Hash', idx, ev.hashes.sha256, 'Exact cryptographic identity');
    setCell('File', 'MD5 Hash', idx, ev.hashes.md5, 'Legacy forensic lookup hash');
    setCell('File', 'Perceptual dHash', idx, ev.hashes.dHash ?? null, 'Visual similarity fingerprint');
    setCell('File', 'Filename Origin Heuristic', idx, ev.filenameHeuristic.likelyOrigin, 'Messaging / camera naming convention');
    setCell(
      'Structure',
      'Embedded EXIF Thumbnail',
      idx,
      ev.metadata.embeddedThumbnail
        ? `${ev.metadata.embeddedThumbnail.source} (${ev.metadata.embeddedThumbnail.byteLength.toLocaleString()} B)`
        : null,
      'Original camera preview vs main image crop check',
    );
    setCell(
      'GPS',
      'Decimal Coordinates',
      idx,
      ev.metadata.gps
        ? `${ev.metadata.gps.latitude.toFixed(5)}, ${ev.metadata.gps.longitude.toFixed(5)}`
        : null,
      'Embedded geolocation fix',
    );

    for (const entry of ev.metadata.entries) {
      setCell(entry.group, entry.tag, idx, entry.value, entry.osintRelevance);
    }
  });

  const rows: ExifDiffRow[] = [];
  let identicalCount = 0;
  let differentCount = 0;
  let partialCount = 0;
  const presentGroups = new Set<MetadataEntry['group']>();

  for (const [key, item] of rowMap.entries()) {
    const nonNull = item.values.filter((v): v is string => v !== null);
    if (nonNull.length === 0) continue;

    const uniqueNonNull = new Set(nonNull.map((v) => v.trim()));
    let status: ExifDiffStatus;

    if (nonNull.length < items.length) {
      status = 'partial';
      partialCount++;
    } else if (uniqueNonNull.size === 1) {
      status = 'identical';
      identicalCount++;
    } else {
      status = 'different';
      differentCount++;
    }

    presentGroups.add(item.group);
    rows.push({
      id: key,
      group: item.group,
      tag: item.tag,
      values: item.values,
      status,
      osintRelevance: item.osintRelevance,
    });
  }

  rows.sort((a, b) => {
    const gDiff = GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group);
    if (gDiff !== 0) return gDiff;
    return a.tag.localeCompare(b.tag);
  });

  const groups = GROUP_ORDER.filter((g) => presentGroups.has(g));

  return {
    items,
    rows,
    groups,
    summary: {
      totalTags: rows.length,
      identicalCount,
      differentCount,
      partialCount,
    },
  };
}

/**
 * Exports a side-by-side EXIF diff matrix to RFC 4180 CSV.
 */
export function exportExifDiffCsv(diff: ExifDiffResult): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const headers = ['Group', 'Tag', 'Status', ...diff.items.map((it) => it.name)];
  const lines = [headers.map(esc).join(',')];
  for (const row of diff.rows) {
    lines.push(
      [
        row.group,
        row.tag,
        row.status,
        ...row.values.map((v) => v ?? ''),
      ]
        .map(esc)
        .join(','),
    );
  }
  return lines.join('\n');
}

function makeFixedBins(labels: string[]): Map<string, AnalyticsHistogramBin> {
  const m = new Map<string, AnalyticsHistogramBin>();
  for (const label of labels) {
    m.set(label, { label, count: 0, files: [] });
  }
  return m;
}

function addToBin(map: Map<string, AnalyticsHistogramBin>, label: string, fileName: string) {
  let bin = map.get(label);
  if (!bin) {
    bin = { label, count: 0, files: [] };
    map.set(label, bin);
  }
  bin.count++;
  bin.files.push(fileName);
}

/**
 * Computes EXIF creation-time histograms and camera settings distributions
 * (ISO, Focal Length, Aperture, Shutter Speed, Camera Models) for Recharts visualization.
 */
export function computeBatchExifAnalytics(queue: EvidenceItem[]): BatchExifAnalytics {
  const hourLabels = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}h`);
  const hourMap = makeFixedBins(hourLabels);
  const dateMap = new Map<string, AnalyticsHistogramBin>();

  const isoMap = makeFixedBins(['≤100', '101–200', '201–400', '401–800', '801–1600', '>1600', 'No ISO']);
  const focalMap = makeFixedBins(['<24mm', '24–35mm', '36–55mm', '56–85mm', '>85mm', 'No Lens']);
  const apertureMap = makeFixedBins(['f/1.0–2.0', 'f/2.1–3.5', 'f/3.6–5.6', 'f/5.7–8.0', 'f/9+', 'No f-stop']);
  const shutterMap = makeFixedBins(['≥1/30s', '1/31–1/125s', '1/126–1/500s', '<1/500s', 'No Shutter']);
  const cameraMap = new Map<string, AnalyticsHistogramBin>();

  let datedCount = 0;
  const isoValues: number[] = [];
  const focalValues: number[] = [];
  let apertureCount = 0;
  let shutterCount = 0;

  for (const ev of queue) {
    // 1. Creation time (hour & date)
    const { dateKey, hour } = extractCaptureDateAndHour(ev);
    if (dateKey) {
      datedCount++;
      addToBin(dateMap, dateKey, ev.name);
    } else {
      addToBin(dateMap, 'Undated', ev.name);
    }
    if (hour !== null) {
      addToBin(hourMap, `${String(hour).padStart(2, '0')}h`, ev.name);
    }

    // 2. ISO sensitivity
    const isoRaw = findEntryValue(ev, /^(ISOSpeedRatings|ISO|PhotographicSensitivity)$/i);
    const iso = parseExifNumeric(isoRaw);
    if (iso !== null && iso > 0) {
      isoValues.push(iso);
      if (iso <= 100) addToBin(isoMap, '≤100', ev.name);
      else if (iso <= 200) addToBin(isoMap, '101–200', ev.name);
      else if (iso <= 400) addToBin(isoMap, '201–400', ev.name);
      else if (iso <= 800) addToBin(isoMap, '401–800', ev.name);
      else if (iso <= 1600) addToBin(isoMap, '801–1600', ev.name);
      else addToBin(isoMap, '>1600', ev.name);
    } else {
      addToBin(isoMap, 'No ISO', ev.name);
    }

    // 3. Focal length (mm)
    const focalRaw = findEntryValue(ev, /^(FocalLengthIn35mmFilm|FocalLength)$/i);
    const focal = parseExifNumeric(focalRaw);
    if (focal !== null && focal > 0) {
      focalValues.push(focal);
      if (focal < 24) addToBin(focalMap, '<24mm', ev.name);
      else if (focal <= 35) addToBin(focalMap, '24–35mm', ev.name);
      else if (focal <= 55) addToBin(focalMap, '36–55mm', ev.name);
      else if (focal <= 85) addToBin(focalMap, '56–85mm', ev.name);
      else addToBin(focalMap, '>85mm', ev.name);
    } else {
      addToBin(focalMap, 'No Lens', ev.name);
    }

    // 4. Aperture (f-stop)
    const fRaw = findEntryValue(ev, /^(FNumber|ApertureValue)$/i);
    const fNum = parseExifNumeric(fRaw);
    if (fNum !== null && fNum > 0) {
      apertureCount++;
      if (fNum <= 2.0) addToBin(apertureMap, 'f/1.0–2.0', ev.name);
      else if (fNum <= 3.5) addToBin(apertureMap, 'f/2.1–3.5', ev.name);
      else if (fNum <= 5.6) addToBin(apertureMap, 'f/3.6–5.6', ev.name);
      else if (fNum <= 8.0) addToBin(apertureMap, 'f/5.7–8.0', ev.name);
      else addToBin(apertureMap, 'f/9+', ev.name);
    } else {
      addToBin(apertureMap, 'No f-stop', ev.name);
    }

    // 5. Shutter speed (seconds)
    const expRaw = findEntryValue(ev, /^(ExposureTime|ShutterSpeedValue)$/i);
    const expSec = parseExifNumeric(expRaw);
    if (expSec !== null && expSec > 0) {
      shutterCount++;
      if (expSec >= 1 / 30) addToBin(shutterMap, '≥1/30s', ev.name);
      else if (expSec >= 1 / 125) addToBin(shutterMap, '1/31–1/125s', ev.name);
      else if (expSec >= 1 / 500) addToBin(shutterMap, '1/126–1/500s', ev.name);
      else addToBin(shutterMap, '<1/500s', ev.name);
    } else {
      addToBin(shutterMap, 'No Shutter', ev.name);
    }

    // 6. Camera make / model
    const camLabel =
      [ev.metadata.cameraMake, ev.metadata.cameraModel]
        .filter(Boolean)
        .join(' ')
        .trim() || 'Stripped / Unknown';
    addToBin(cameraMap, camLabel, ev.name);
  }

  const creationDates = Array.from(dateMap.values()).sort((a, b) => {
    if (a.label === 'Undated') return 1;
    if (b.label === 'Undated') return -1;
    return a.label.localeCompare(b.label);
  });

  const cameraModels = Array.from(cameraMap.values()).sort((a, b) => b.count - a.count);

  const avgIso =
    isoValues.length > 0
      ? Math.round(isoValues.reduce((sum, v) => sum + v, 0) / isoValues.length)
      : null;

  let medianFocalMm: number | null = null;
  if (focalValues.length > 0) {
    const sorted = [...focalValues].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    medianFocalMm =
      sorted.length % 2 === 1
        ? Number(sorted[mid].toFixed(1))
        : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
  }

  const realCameraCount = cameraModels.filter((c) => c.label !== 'Stripped / Unknown').length;

  return {
    creationHours: Array.from(hourMap.values()),
    creationDates,
    isoDistribution: Array.from(isoMap.values()),
    focalLengthDistribution: Array.from(focalMap.values()),
    apertureDistribution: Array.from(apertureMap.values()),
    shutterDistribution: Array.from(shutterMap.values()),
    cameraModels,
    summary: {
      totalPhotos: queue.length,
      datedCount,
      isoCount: isoValues.length,
      focalCount: focalValues.length,
      apertureCount,
      shutterCount,
      avgIso,
      medianFocalMm,
      uniqueCameras: realCameraCount,
    },
  };
}
