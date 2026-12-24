import { jsPDF } from 'jspdf';
import {
  BlobWriter,
  TextReader,
  Uint8ArrayReader,
  ZipWriter,
  configure,
} from '@zip.js/zip.js';
import type {
  EvidenceItem,
  GeneratedPivotQuery,
  PivotStatus,
  QueryBuilderParams,
  ReverseEngineEntry,
} from '../types/osint';
import {
  encodeGeohash,
  encodeMaidenhead,
  formatDms,
} from './solarMath';
import {
  buildHtmlLaunchpad,
  buildMarkdownReport,
} from './reportExporter';

// Ensure zip.js works reliably in both Vite browser bundles and Node test runners
configure({ useWebWorkers: false });

export interface EvidencePreviewImage {
  dataUrl: string;
  bytes: Uint8Array;
  format: 'JPEG' | 'PNG';
  width: number;
  height: number;
  fileName: string;
}

export interface CaseExportBundleInput {
  activeEvidence: EvidenceItem;
  items: EvidenceItem[];
  scope: 'active' | 'batch';
  params: QueryBuilderParams;
  reverseEngines: ReverseEngineEntry[];
  pivots: GeneratedPivotQuery[];
  pivotStatuses: Record<string, PivotStatus>;
  notes: string;
  exportedAt?: string;
  previewImages?: Record<string, EvidencePreviewImage>;
}

export interface StandardizedCoordinateRecord {
  evidenceName: string;
  source: 'exif-gps' | 'ai-hypothesis' | 'autopilot-verdict' | 'manual-query';
  label: string;
  latitude: number;
  longitude: number;
  dmsLat: string;
  dmsLon: string;
  geohash: string;
  maidenhead: string;
  altitudeM?: number;
  bearingDeg?: number;
  timestamp?: string;
  confidence?: string;
}

export interface CollectedCoordinatesResult {
  records: StandardizedCoordinateRecord[];
  geoJson: string;
  csv: string;
}

export interface StandardizedBundleFiles {
  caseSlug: string;
  exportedAt: string;
  coordinates: CollectedCoordinatesResult;
  textFiles: Record<string, string>;
}

/**
 * Strips path traversal segments, slashes, control characters, and unsafe symbols
 * so archive filenames and download filenames are strictly single-segment safe names.
 */
export function sanitizeArchiveFilename(name: string): string {
  const withoutNulls = name.replace(/\0/g, '').trim();
  const baseOnly = withoutNulls
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .pop() ?? 'evidence_case';
  const cleaned = baseOnly
    .replace(/^\.+/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return (cleaned || 'evidence_case').slice(0, 96);
}

function csvEscape(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  // Prevent CSV spreadsheet formula injection on exported cells
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return typeof btoa === 'function'
    ? btoa(binary)
    : Buffer.from(bytes).toString('base64');
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  const idx = dataUrl.indexOf(',');
  if (idx === -1) return null;
  const b64 = dataUrl.slice(idx + 1);
  try {
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  } catch {
    return null;
  }
}

function detectRawImageFormat(bytes: Uint8Array): 'JPEG' | 'PNG' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'JPEG';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'PNG';
  }
  return null;
}

/**
 * Generates aspect-ratio-preserving JPEG/PNG source preview artifacts for every evidence item
 * so PDF dossiers, HTML launchpads, Markdown reports, and encrypted ZIP archives all embed
 * visual source previews cleanly.
 */
export async function prepareEvidencePreviews(
  items: EvidenceItem[],
  maxDim = 960,
): Promise<Record<string, EvidencePreviewImage>> {
  const result: Record<string, EvidencePreviewImage> = {};

  for (const item of items) {
    const stem = sanitizeArchiveFilename(item.name.replace(/\.[^.]+$/, ''));

    // Browser path: decode via HTMLImageElement + offscreen canvas for consistent JPEG size & orientation
    if (
      typeof document !== 'undefined' &&
      typeof Image !== 'undefined' &&
      item.objectUrl &&
      !item.corsRestricted
    ) {
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.crossOrigin = 'anonymous';
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Preview image decode failed'));
          el.src = item.objectUrl;
        });
        const natW = img.naturalWidth || item.width || 1;
        const natH = img.naturalHeight || item.height || 1;
        const scale = Math.min(1, maxDim / Math.max(natW, natH, 1));
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
          const bytes = dataUrlToUint8Array(dataUrl);
          if (bytes && bytes.byteLength > 0) {
            result[item.id] = {
              dataUrl,
              bytes,
              format: 'JPEG',
              width: w,
              height: h,
              fileName: `${stem}_preview.jpg`,
            };
            continue;
          }
        }
      } catch {
        // Fall through to rawBytes preview fallback
      }
    }

    // Fallback (Node tests or raw binary): wrap original JPEG/PNG bytes directly
    if (item.rawBytes && item.rawBytes.byteLength > 0) {
      const fmt = detectRawImageFormat(item.rawBytes);
      if (fmt) {
        const mime = fmt === 'PNG' ? 'image/png' : 'image/jpeg';
        const ext = fmt === 'PNG' ? 'png' : 'jpg';
        const b64 = bytesToBase64(item.rawBytes);
        result[item.id] = {
          dataUrl: `data:${mime};base64,${b64}`,
          bytes: item.rawBytes,
          format: fmt,
          width: item.width || 640,
          height: item.height || 480,
          fileName: `${stem}_preview.${ext}`,
        };
      }
    }
  }

  return result;
}

function toPdfSafeText(input: string): string {
  return input
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2014/g, '--')
    .replace(/\u2013/g, '-')
    .replace(/\u00b7/g, '|')
    .replace(/\u00d7/g, 'x')
    .replace(/\u00b0/g, ' deg')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\n\r\t]/g, ' ');
}

function isValidLatLon(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * Aggregates map coordinates from EXIF GPS headers, AI geolocation hypotheses,
 * AutoPilot verdicts, and manual query parameters with standardized DMS, Geohash,
 * Maidenhead Grid, RFC 7946 GeoJSON, and CSV outputs.
 */
export function collectCaseCoordinates(
  items: EvidenceItem[],
  params: QueryBuilderParams,
): CollectedCoordinatesResult {
  const records: StandardizedCoordinateRecord[] = [];
  const seen = new Set<string>();

  const pushRecord = (rec: Omit<StandardizedCoordinateRecord, 'dmsLat' | 'dmsLon' | 'geohash' | 'maidenhead'>) => {
    if (!isValidLatLon(rec.latitude, rec.longitude)) return;
    const dedupeKey = `${rec.source}:${rec.evidenceName}:${rec.latitude.toFixed(5)}:${rec.longitude.toFixed(5)}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    records.push({
      ...rec,
      dmsLat: formatDms(rec.latitude, true),
      dmsLon: formatDms(rec.longitude, false),
      geohash: encodeGeohash(rec.latitude, rec.longitude, 9),
      maidenhead: encodeMaidenhead(rec.latitude, rec.longitude),
    });
  };

  for (const item of items) {
    if (item.metadata.gps) {
      pushRecord({
        evidenceName: item.name,
        source: 'exif-gps',
        label: [item.metadata.city, item.metadata.country].filter(Boolean).join(', ') || item.name,
        latitude: item.metadata.gps.latitude,
        longitude: item.metadata.gps.longitude,
        altitudeM: item.metadata.gps.altitude,
        bearingDeg: item.metadata.gps.imgDirection,
        timestamp: item.metadata.dateTimeOriginal || item.metadata.gps.datestamp,
        confidence: 'EXIF Hardware GPS',
      });
    }

    if (item.aiAnalysis?.geolocationHypotheses) {
      for (const hyp of item.aiAnalysis.geolocationHypotheses) {
        const lat = hyp.latitude;
        const lon = hyp.longitude;
        if (typeof lat === 'number' && typeof lon === 'number' && isValidLatLon(lat, lon)) {
          pushRecord({
            evidenceName: item.name,
            source: 'ai-hypothesis',
            label: `#${hyp.rank} ${hyp.placeName}${hyp.country ? `, ${hyp.country}` : ''}`,
            latitude: lat,
            longitude: lon,
            confidence: hyp.confidence,
          });
        }
      }
    }

    if (item.autopilotHandoff?.geolocationHypotheses) {
      for (const hyp of item.autopilotHandoff.geolocationHypotheses) {
        const lat = hyp.latitude;
        const lon = hyp.longitude;
        if (typeof lat === 'number' && typeof lon === 'number' && isValidLatLon(lat, lon)) {
          pushRecord({
            evidenceName: item.name,
            source: 'autopilot-verdict',
            label: `AutoPilot #${hyp.rank} ${hyp.placeName}${hyp.country ? `, ${hyp.country}` : ''}`,
            latitude: lat,
            longitude: lon,
            confidence: hyp.confidence,
          });
        }
      }
    }
  }

  const manualLat = Number.parseFloat(params.latitude);
  const manualLon = Number.parseFloat(params.longitude);
  if (params.latitude.trim() !== '' && params.longitude.trim() !== '' && isValidLatLon(manualLat, manualLon)) {
    pushRecord({
      evidenceName: items[0]?.name ?? 'workspace',
      source: 'manual-query',
      label: params.placeName || 'Manual Workspace Coordinates',
      latitude: manualLat,
      longitude: manualLon,
      confidence: 'Analyst Input',
    });
  }

  const featureCollection = {
    type: 'FeatureCollection',
    features: records.map((r) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates:
          typeof r.altitudeM === 'number'
            ? [r.longitude, r.latitude, r.altitudeM]
            : [r.longitude, r.latitude],
      },
      properties: {
        evidenceName: r.evidenceName,
        source: r.source,
        label: r.label,
        dms: `${r.dmsLat}, ${r.dmsLon}`,
        geohash: r.geohash,
        maidenhead: r.maidenhead,
        altitudeM: r.altitudeM ?? null,
        bearingDeg: r.bearingDeg ?? null,
        timestamp: r.timestamp ?? null,
        confidence: r.confidence ?? null,
      },
    })),
  };

  const csvHeader = [
    'evidence_name',
    'source',
    'label',
    'latitude',
    'longitude',
    'dms_lat',
    'dms_lon',
    'geohash',
    'maidenhead',
    'altitude_m',
    'bearing_deg',
    'timestamp',
    'confidence',
  ].join(',');

  const csvRows = records.map((r) =>
    [
      csvEscape(r.evidenceName),
      csvEscape(r.source),
      csvEscape(r.label),
      r.latitude.toFixed(6),
      r.longitude.toFixed(6),
      csvEscape(r.dmsLat),
      csvEscape(r.dmsLon),
      csvEscape(r.geohash),
      csvEscape(r.maidenhead),
      r.altitudeM ?? '',
      r.bearingDeg ?? '',
      csvEscape(r.timestamp ?? ''),
      csvEscape(r.confidence ?? ''),
    ].join(','),
  );

  return {
    records,
    geoJson: JSON.stringify(featureCollection, null, 2),
    csv: [csvHeader, ...csvRows].join('\n'),
  };
}

/**
 * Builds all standardized text, CSV, GeoJSON, Markdown, JSON, and HTML artifacts
 * for a single evidence item or the entire batch investigation queue.
 */
export function buildStandardizedCaseBundle(
  input: CaseExportBundleInput,
): StandardizedBundleFiles {
  const exportedAt = input.exportedAt ?? new Date().toISOString();
  const targetItems =
    input.scope === 'batch' && input.items.length > 0
      ? input.items
      : [input.activeEvidence];
  const stem = sanitizeArchiveFilename(
    input.activeEvidence.name.replace(/\.[^.]+$/, ''),
  );
  const caseSlug =
    input.scope === 'batch' && targetItems.length > 1
      ? `${stem}_batch_${targetItems.length}_photos`
      : stem;

  const coordinates = collectCaseCoordinates(targetItems, input.params);

  // 1. Investigation Notes
  const notesContent = [
    `LENSTRACE OSINT INVESTIGATION NOTES`,
    `Case: ${input.activeEvidence.name}`,
    `Scope: ${input.scope === 'batch' ? `Batch (${targetItems.length} photos)` : 'Active Photo'}`,
    `Exported UTC: ${exportedAt}`,
    `============================================================`,
    '',
    input.notes.trim() ? input.notes.trim() : '(No analyst investigation notes recorded.)',
    '',
  ].join('\n');

  // 2. Forensic Findings CSV
  const findingsCsvLines = [
    'evidence_name,severity,category,title,detail',
    ...targetItems.flatMap((item) =>
      item.findings.map((f) =>
        [
          csvEscape(item.name),
          csvEscape(f.severity),
          csvEscape(f.category),
          csvEscape(f.title),
          csvEscape(f.detail),
        ].join(','),
      ),
    ),
  ];

  // 3. OCR Extractions (Full Text + Entities CSV + Specialized Plate/Sign/Billboard/Logo CSV)
  const ocrTextBlocks: string[] = [
    'LENSTRACE OCR & SPECIALIZED TARGET EXTRACTIONS',
    `Exported UTC: ${exportedAt}`,
    '============================================================',
    '',
  ];
  const ocrEntityCsvLines = ['evidence_name,entity_type,value,context'];
  const specializedCsvLines = [
    'evidence_name,category,text,translated_text,region_or_brand_hint,confidence,legibility,notes',
  ];

  for (const item of targetItems) {
    ocrTextBlocks.push(`--- EVIDENCE: ${item.name} ---`);
    if (item.ocr?.fullText) {
      ocrTextBlocks.push(`Source: ${item.ocr.source} (${item.ocr.extractedAt})`);
      if (item.ocr.languages.length > 0) {
        ocrTextBlocks.push(`Languages: ${item.ocr.languages.join(', ')}`);
      }
      ocrTextBlocks.push(item.ocr.fullText.trim());
    } else {
      ocrTextBlocks.push('(No general OCR transcript extracted.)');
    }

    if (item.ocr?.entities?.length) {
      for (const ent of item.ocr.entities) {
        ocrEntityCsvLines.push(
          [
            csvEscape(item.name),
            csvEscape(ent.type),
            csvEscape(ent.value),
            csvEscape(ent.context),
          ].join(','),
        );
      }
    }

    if (item.specializedOcr?.items?.length) {
      ocrTextBlocks.push('');
      ocrTextBlocks.push('Specialized Targets (Plates / Signs / Billboards / Logos):');
      for (const spec of item.specializedOcr.items) {
        ocrTextBlocks.push(
          `  - [${spec.category.toUpperCase()} | ${spec.confidence}] ${spec.text}${
            spec.regionOrBrandHint ? ` (${spec.regionOrBrandHint})` : ''
          }`,
        );
        specializedCsvLines.push(
          [
            csvEscape(item.name),
            csvEscape(spec.category),
            csvEscape(spec.text),
            csvEscape(spec.translatedText ?? ''),
            csvEscape(spec.regionOrBrandHint),
            csvEscape(spec.confidence),
            csvEscape(spec.legibility),
            csvEscape(spec.notes),
          ].join(','),
        );
      }
    }
    ocrTextBlocks.push('');
  }

  // 4. Markdown Dossier + Structured JSON + HTML Launchpad (with Source Preview references/embeds)
  const activePreview = input.previewImages?.[input.activeEvidence.id];
  const activePreviewPath = activePreview
    ? `previews/${sanitizeArchiveFilename(activePreview.fileName)}`
    : undefined;

  const markdownReport = buildMarkdownReport(
    input.activeEvidence,
    input.params,
    input.reverseEngines,
    input.pivots,
    input.pivotStatuses,
    input.notes,
    { previewRelativePath: activePreviewPath },
  );
  const htmlLaunchpad = buildHtmlLaunchpad(
    input.activeEvidence,
    input.reverseEngines,
    input.pivots,
    activePreview?.dataUrl,
  );

  const structuredJson = JSON.stringify(
    {
      schemaVersion: '2.0',
      exportedAt,
      scope: input.scope,
      activeEvidenceName: input.activeEvidence.name,
      itemCount: targetItems.length,
      notes: input.notes,
      queryParams: input.params,
      pivotStatuses: input.pivotStatuses,
      coordinates: coordinates.records,
      evidenceItems: targetItems.map((item) => ({
        name: item.name,
        sourceType: item.sourceType,
        remoteUrl: item.remoteUrl,
        dimensions: { width: item.width, height: item.height },
        byteLength: item.byteLength,
        mimeType: item.mimeType,
        hashes: item.hashes,
        filenameHeuristic: item.filenameHeuristic,
        gps: item.metadata.gps,
        camera: {
          make: item.metadata.cameraMake ?? null,
          model: item.metadata.cameraModel ?? null,
          software: item.metadata.software ?? null,
          dateTimeOriginal: item.metadata.dateTimeOriginal ?? null,
          offsetTimeOriginal: item.metadata.offsetTimeOriginal ?? null,
        },
        findings: item.findings,
        ocr: item.ocr ?? null,
        specializedOcr: item.specializedOcr ?? null,
        aiAnalysis: item.aiAnalysis ?? null,
        deepOsint: item.deepOsint ?? null,
        autopilotHandoff: item.autopilotHandoff ?? null,
        metadataEntries: item.metadata.entries,
      })),
    },
    null,
    2,
  );

  return {
    caseSlug,
    exportedAt,
    coordinates,
    textFiles: {
      'dossier_report.md': markdownReport,
      'investigation_notes.txt': notesContent,
      'forensic_findings.csv': findingsCsvLines.join('\n'),
      'ocr_extractions.txt': ocrTextBlocks.join('\n'),
      'ocr_entities.csv': ocrEntityCsvLines.join('\n'),
      'specialized_targets.csv': specializedCsvLines.join('\n'),
      'map_coordinates.geojson': coordinates.geoJson,
      'map_coordinates.csv': coordinates.csv,
      'dossier_data.json': structuredJson,
      'launchpad.html': htmlLaunchpad,
    },
  };
}

/**
 * Generates a standardized, multi-page OSINT Case Dossier PDF containing case overview,
 * cryptographic & perceptual hashes, map coordinates & grid refs, forensic findings,
 * OCR & specialized plate/sign/billboard/logo extractions, AutoPilot AI verdict, and notes.
 */
export function generateStandardizedPdfBlob(input: CaseExportBundleInput): {
  blob: Blob;
  bytes: Uint8Array;
  pageCount: number;
  fileName: string;
} {
  const bundle = buildStandardizedCaseBundle(input);
  const targetItems =
    input.scope === 'batch' && input.items.length > 0
      ? input.items
      : [input.activeEvidence];
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  let y = 18;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 18) {
      doc.addPage();
      y = 18;
    }
  };

  const addSectionHeader = (title: string) => {
    ensureSpace(14);
    y += 3;
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y - 4.5, contentWidth, 7.5, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y + 3, margin + contentWidth, y + 3);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(toPdfSafeText(title), margin + 2, y + 0.5);
    y += 8;
  };

  const addKeyValue = (label: string, value: string) => {
    const safeVal = toPdfSafeText(value || '-');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const labelText = `${toPdfSafeText(label)}: `;
    const labelWidth = Math.min(46, doc.getTextWidth(labelText) + 2);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(safeVal, contentWidth - labelWidth);
    ensureSpace(wrapped.length * 4.2 + 1.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text(labelText, margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(wrapped, margin + labelWidth, y);
    y += wrapped.length * 4.2 + 1.2;
  };

  const addParagraph = (text: string, fontSize = 8.5, indent = 0) => {
    const safe = toPdfSafeText(text);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(30, 41, 59);
    const lines = doc.splitTextToSize(safe, contentWidth - indent);
    for (const line of lines) {
      ensureSpace(4.5);
      doc.text(line, margin + indent, y);
      y += 4.2;
    }
    y += 1.2;
  };

  // Top Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(255, 255, 255);
  doc.text('LENSTRACE OSINT CASE DOSSIER', margin, 11.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(186, 230, 253);
  doc.text(
    toPdfSafeText(
      `Standardized Forensic, OCR, Geospatial & AI Report | Exported ${bundle.exportedAt}`,
    ),
    margin,
    18,
  );
  doc.setTextColor(203, 213, 225);
  doc.text(
    toPdfSafeText(
      `Primary Evidence: ${input.activeEvidence.name} | Scope: ${
        input.scope === 'batch' ? `Batch (${targetItems.length} photos)` : 'Active Photo'
      }`,
    ),
    margin,
    22.8,
  );

  y = 32;

  // Section 1: Evidence Overview, Source Preview & Cryptographic Hashes
  const ev = input.activeEvidence;
  addSectionHeader('1. Source Evidence Preview & Cryptographic Fingerprints');

  // Embed actual Source Evidence Preview (and side-by-side EXIF IFD1 Camera Thumbnail if extracted)
  const primaryPreview = input.previewImages?.[ev.id];
  const exifThumbUrl = ev.metadata.embeddedThumbnail?.dataUrl;
  if (primaryPreview) {
    const hasThumb = Boolean(exifThumbUrl && exifThumbUrl.startsWith('data:image/'));
    const cardHeight = 56;
    ensureSpace(cardHeight + 6);

    const primaryBoxW = hasThumb ? contentWidth * 0.64 : contentWidth;
    const primaryBoxH = cardHeight;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, y, primaryBoxW, primaryBoxH, 1.5, 1.5, 'FD');

    const pad = 3;
    const captionH = 8;
    const availW = primaryBoxW - pad * 2;
    const availH = primaryBoxH - pad * 2 - captionH;
    const aspect = (primaryPreview.width || 4) / Math.max(1, primaryPreview.height || 3);
    let drawW = availW;
    let drawH = drawW / aspect;
    if (drawH > availH) {
      drawH = availH;
      drawW = drawH * aspect;
    }
    const drawX = margin + (primaryBoxW - drawW) / 2;
    const drawY = y + pad + (availH - drawH) / 2;

    try {
      doc.addImage(primaryPreview.dataUrl, primaryPreview.format, drawX, drawY, drawW, drawH);
    } catch {
      // Skip image draw if bytes cannot be decoded by jsPDF
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text(
      toPdfSafeText(`Source Preview: ${ev.name} (${ev.width}x${ev.height} px)`),
      margin + primaryBoxW / 2,
      y + primaryBoxH - 3,
      { align: 'center' },
    );

    if (hasThumb && exifThumbUrl) {
      const gap = 4;
      const thumbBoxX = margin + primaryBoxW + gap;
      const thumbBoxW = contentWidth - primaryBoxW - gap;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(thumbBoxX, y, thumbBoxW, primaryBoxH, 1.5, 1.5, 'FD');

      const tAvailW = thumbBoxW - pad * 2;
      const tAvailH = primaryBoxH - pad * 2 - captionH;
      const tW = ev.metadata.embeddedThumbnail?.width ?? 160;
      const tH = ev.metadata.embeddedThumbnail?.height ?? 120;
      const tAspect = tW / Math.max(1, tH);
      let tdW = tAvailW;
      let tdH = tdW / tAspect;
      if (tdH > tAvailH) {
        tdH = tAvailH;
        tdW = tdH * tAspect;
      }
      const tdX = thumbBoxX + (thumbBoxW - tdW) / 2;
      const tdY = y + pad + (tAvailH - tdH) / 2;
      try {
        doc.addImage(exifThumbUrl, 'JPEG', tdX, tdY, tdW, tdH);
      } catch {
        // Ignore malformed EXIF preview draw
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(51, 65, 85);
      doc.text(
        toPdfSafeText(`EXIF IFD1 Thumbnail (${tW}x${tH})`),
        thumbBoxX + thumbBoxW / 2,
        y + primaryBoxH - 3,
        { align: 'center' },
      );
    }

    y += cardHeight + 5;
  }

  addKeyValue('Filename', ev.name);
  addKeyValue(
    'Format & Size',
    `${ev.metadata.structure.format} | ${ev.width}x${ev.height} px | ${ev.byteLength.toLocaleString()} bytes`,
  );
  addKeyValue('Source Type', ev.remoteUrl ? `${ev.sourceType} (${ev.remoteUrl})` : ev.sourceType);
  addKeyValue(
    'Camera / Software',
    [ev.metadata.cameraMake, ev.metadata.cameraModel, ev.metadata.software]
      .filter(Boolean)
      .join(' | ') || 'Not present / stripped',
  );
  addKeyValue(
    'Capture Timestamp',
    [ev.metadata.dateTimeOriginal, ev.metadata.offsetTimeOriginal].filter(Boolean).join(' ') ||
      ev.filenameHeuristic.extractedDate ||
      'Undated',
  );
  addKeyValue(
    'Filename Heuristic',
    `${ev.filenameHeuristic.likelyOrigin} (${ev.filenameHeuristic.confidence}) - ${ev.filenameHeuristic.notes}`,
  );
  addKeyValue('SHA-256', ev.hashes.sha256);
  addKeyValue('SHA-1', ev.hashes.sha1);
  addKeyValue('MD5', ev.hashes.md5);
  if (ev.hashes.dHash || ev.hashes.aHash) {
    addKeyValue(
      'Perceptual Hashes',
      `dHash: ${ev.hashes.dHash ?? 'n/a'} | aHash: ${ev.hashes.aHash ?? 'n/a'}`,
    );
  }

  // Section 2: Map Coordinates & Geospatial Grid References
  addSectionHeader(`2. Map Coordinates & Grid References (${bundle.coordinates.records.length})`);
  if (bundle.coordinates.records.length === 0) {
    addParagraph('No EXIF GPS, AI geolocation coordinates, or manual coordinates recorded.');
  } else {
    for (const rec of bundle.coordinates.records) {
      addParagraph(
        `[${rec.source.toUpperCase()}] ${rec.evidenceName} - ${rec.label}\n` +
          `Decimal: ${rec.latitude.toFixed(6)}, ${rec.longitude.toFixed(6)} | DMS: ${rec.dmsLat}, ${rec.dmsLon}\n` +
          `Geohash: ${rec.geohash} | Maidenhead: ${rec.maidenhead}` +
          (typeof rec.altitudeM === 'number' ? ` | Alt: ${rec.altitudeM} m` : '') +
          (typeof rec.bearingDeg === 'number' ? ` | Bearing: ${rec.bearingDeg} deg` : ''),
        8.2,
        2,
      );
    }
  }

  // Section 3: Forensic Findings
  const allFindings = targetItems.flatMap((item) =>
    item.findings.map((f) => ({ itemName: item.name, ...f })),
  );
  addSectionHeader(`3. Forensic Findings (${allFindings.length})`);
  if (allFindings.length === 0) {
    addParagraph('No forensic findings flagged.');
  } else {
    for (const f of allFindings) {
      addParagraph(
        `[${f.severity.toUpperCase()} | ${f.category}] ${
          targetItems.length > 1 ? `(${f.itemName}) ` : ''
        }${f.title}: ${f.detail}`,
        8.2,
        2,
      );
    }
  }

  // Section 4: OCR Extractions & Specialized Targets (Plates / Signs / Billboards / Logos)
  addSectionHeader('4. OCR Transcripts & Specialized Plate / Sign / Billboard / Logo Leads');
  let hasAnyOcr = false;
  for (const item of targetItems) {
    if (item.ocr?.fullText || item.ocr?.entities.length || item.specializedOcr?.items.length) {
      hasAnyOcr = true;
      if (targetItems.length > 1) {
        addKeyValue('Photo', item.name);
      }
      if (item.ocr?.fullText) {
        addParagraph(`Transcript: ${item.ocr.fullText.slice(0, 1400)}`, 8.2, 2);
      }
      if (item.ocr?.entities?.length) {
        const entityLine = item.ocr.entities
          .slice(0, 20)
          .map((e) => `[${e.type}] ${e.value}`)
          .join(' | ');
        addParagraph(`Entities: ${entityLine}`, 8, 2);
      }
      if (item.specializedOcr?.items?.length) {
        for (const sp of item.specializedOcr.items.slice(0, 15)) {
          addParagraph(
            `- [${sp.category.toUpperCase()} | ${sp.confidence}] "${sp.text}" (${sp.regionOrBrandHint}) - ${sp.notes}`,
            8,
            3,
          );
        }
      }
    }
  }
  if (!hasAnyOcr) {
    addParagraph('No OCR or specialized plate/sign/logo extractions recorded yet.');
  }

  // Section 5: AutoPilot Final AI Verdict & Intelligence Synthesis
  if (ev.autopilotHandoff || ev.aiAnalysis) {
    addSectionHeader('5. AI Intelligence & AutoPilot Final Verdict');
    if (ev.autopilotHandoff) {
      const handoff = ev.autopilotHandoff;
      addKeyValue('Authenticity Risk', handoff.authenticityRisk);
      if (handoff.providerUsed) {
        addKeyValue(
          'AI Provider',
          handoff.providerUsed === 'groq-fallback'
            ? `Groq Fallback (${handoff.fallbackModel ?? 'llama-4-scout'})`
            : 'Gemini',
        );
      }
      addParagraph(`Executive Verdict: ${handoff.executiveVerdict}`);
      addParagraph(`Forensic Assessment: ${handoff.forensicAndAuthenticityVerdict}`);
      addParagraph(`Chronolocation & Batch: ${handoff.chronolocationAndBatchVerdict}`);
      if (handoff.plateSignLogoLeads.length > 0) {
        addParagraph(`Plate/Sign/Logo Leads: ${handoff.plateSignLogoLeads.join(' | ')}`);
      }
    } else if (ev.aiAnalysis) {
      addParagraph(`Summary: ${ev.aiAnalysis.executiveSummary}`);
      addParagraph(`Chronolocation: ${ev.aiAnalysis.chronolocationEstimate}`);
      addParagraph(
        `Tampering (${ev.aiAnalysis.tamperingAssessment.riskLevel}): ${ev.aiAnalysis.tamperingAssessment.summary}`,
      );
    }
  }

  // Section 6: Analyst Investigation Notes
  addSectionHeader('6. Analyst Investigation Notes');
  addParagraph(
    input.notes.trim() ? input.notes.trim() : 'No analyst investigation notes recorded.',
  );

  // Section 7: Batch Queue Summary & Key EXIF Tags
  if (targetItems.length > 1) {
    addSectionHeader(`7. Batch Queue Inventory & Source Previews (${targetItems.length} Photos)`);
    for (let i = 0; i < targetItems.length; i++) {
      const it = targetItems[i];
      const gpsLabel = it.metadata.gps
        ? `${it.metadata.gps.latitude.toFixed(4)}, ${it.metadata.gps.longitude.toFixed(4)}`
        : 'No GPS';
      const batchPrev = input.previewImages?.[it.id];
      if (batchPrev) {
        ensureSpace(26);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(margin, y, contentWidth, 23, 1.2, 1.2, 'FD');
        const thumbW = 28;
        const thumbH = 19;
        try {
          doc.addImage(batchPrev.dataUrl, batchPrev.format, margin + 2, y + 2, thumbW, thumbH);
        } catch {
          // skip
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(15, 23, 42);
        doc.text(toPdfSafeText(`${i + 1}. ${it.name}`), margin + 33, y + 7);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.6);
        doc.setTextColor(71, 85, 105);
        doc.text(
          toPdfSafeText(
            `${it.width}x${it.height} px | ${it.metadata.dateTimeOriginal || 'Undated'} | ${gpsLabel}`,
          ),
          margin + 33,
          y + 12.5,
        );
        doc.text(
          toPdfSafeText(`SHA-256: ${it.hashes.sha256}`),
          margin + 33,
          y + 18,
        );
        y += 26;
      } else {
        addParagraph(
          `${i + 1}. ${it.name} | ${it.width}x${it.height} | ${
            it.metadata.dateTimeOriginal || 'Undated'
          } | ${gpsLabel} | SHA256 ${it.hashes.sha256.slice(0, 16)}...`,
          8,
          2,
        );
      }
    }
  } else if (ev.metadata.entries.length > 0) {
    addSectionHeader(`7. Key Extracted Metadata Tags (Showing up to 30 of ${ev.metadata.entries.length})`);
    for (const entry of ev.metadata.entries.slice(0, 30)) {
      addParagraph(
        `[${entry.group}] ${entry.tag}: ${entry.value.slice(0, 140)}`,
        7.8,
        2,
      );
    }
  }

  // Standardized Footer on every page
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      toPdfSafeText(`LensTrace OSINT Workbench | ${ev.name} | SHA-256 ${ev.hashes.sha256.slice(0, 16)}`),
      margin,
      pageHeight - 7.5,
    );
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - margin, pageHeight - 7.5, {
      align: 'right',
    });
  }

  const arrayBuffer = doc.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const fileName = `${bundle.caseSlug}_osint_dossier.pdf`;
  return { blob, bytes, pageCount, fileName };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Packages the standardized PDF dossier, investigation notes, forensic findings CSV,
 * OCR extractions & specialized plate/sign/logo CSVs, GeoJSON & CSV map coordinates,
 * Markdown dossier, structured JSON, HTML launchpad, and SHA-256 manifest into a
 * real WinZip AES-256 password-protected (or standard) ZIP archive.
 */
export async function generateCaseZipBlob(
  input: CaseExportBundleInput,
  options: { password?: string; encryptAes256: boolean },
): Promise<{
  blob: Blob;
  fileCount: number;
  encrypted: boolean;
  fileName: string;
  fileNames: string[];
  byteLength: number;
}> {
  const password = options.password?.trim() ?? '';
  if (options.encryptAes256 && password.length < 6) {
    throw new Error('AES-256 archive encryption requires a passphrase of at least 6 characters.');
  }

  const targetItems =
    input.scope === 'batch' && input.items.length > 0
      ? input.items
      : [input.activeEvidence];
  const previewImages =
    input.previewImages && Object.keys(input.previewImages).length > 0
      ? input.previewImages
      : await prepareEvidencePreviews(targetItems);
  const enrichedInput: CaseExportBundleInput = {
    ...input,
    previewImages,
  };

  const bundle = buildStandardizedCaseBundle(enrichedInput);
  const pdf = generateStandardizedPdfBlob(enrichedInput);
  const encoder = new TextEncoder();

  const binaryFiles: Array<{ path: string; bytes: Uint8Array }> = [];
  const addedPaths = new Set<string>();
  const pushBinaryFile = (entryPath: string, bytes: Uint8Array) => {
    if (addedPaths.has(entryPath) || bytes.byteLength === 0) return;
    addedPaths.add(entryPath);
    binaryFiles.push({ path: entryPath, bytes });
  };

  for (const item of targetItems) {
    const safeName = sanitizeArchiveFilename(item.name);
    const stem = sanitizeArchiveFilename(item.name.replace(/\.[^.]+$/, ''));

    // 1. Source preview image (JPEG/PNG)
    const preview = previewImages[item.id];
    if (preview) {
      pushBinaryFile(
        `previews/${sanitizeArchiveFilename(preview.fileName)}`,
        preview.bytes,
      );
    }

    // 2. Extracted EXIF IFD1 camera thumbnail preview (if recovered)
    if (item.metadata.embeddedThumbnail?.dataUrl) {
      const thumbBytes = dataUrlToUint8Array(item.metadata.embeddedThumbnail.dataUrl);
      if (thumbBytes && thumbBytes.byteLength > 0) {
        pushBinaryFile(`previews/${stem}_exif_thumbnail.jpg`, thumbBytes);
      }
    }

    // 3. Original ingested binary evidence file (when rawBytes are available locally)
    if (item.rawBytes && item.rawBytes.byteLength > 0) {
      pushBinaryFile(`source_evidence/${safeName}`, item.rawBytes);
    }
  }

  const manifestEntries: Array<{ file: string; bytes: number; sha256: string }> = [];
  manifestEntries.push({
    file: 'dossier_report.pdf',
    bytes: pdf.bytes.byteLength,
    sha256: await sha256Hex(pdf.bytes),
  });

  const orderedTextNames = Object.keys(bundle.textFiles);
  for (const name of orderedTextNames) {
    const safeName = sanitizeArchiveFilename(name);
    const data = encoder.encode(bundle.textFiles[name]);
    manifestEntries.push({
      file: safeName,
      bytes: data.byteLength,
      sha256: await sha256Hex(data),
    });
  }

  for (const bin of binaryFiles) {
    manifestEntries.push({
      file: bin.path,
      bytes: bin.bytes.byteLength,
      sha256: await sha256Hex(bin.bytes),
    });
  }

  const manifestJson = JSON.stringify(
    {
      generator: 'LensTrace OSINT Workbench',
      exportedAt: bundle.exportedAt,
      scope: input.scope,
      encryption: options.encryptAes256 ? 'WinZip AES-256' : 'None (Standard ZIP)',
      pdfPageCount: pdf.pageCount,
      coordinateCount: bundle.coordinates.records.length,
      sourcePreviewCount: Object.keys(previewImages).length,
      files: manifestEntries,
    },
    null,
    2,
  );

  const blobWriter = new BlobWriter('application/zip');
  const zipWriter = new ZipWriter(
    blobWriter,
    options.encryptAes256
      ? { password, encryptionStrength: 3, bufferedWrite: true }
      : { bufferedWrite: true },
  );

  await zipWriter.add('dossier_report.pdf', new Uint8ArrayReader(pdf.bytes));
  for (const name of orderedTextNames) {
    const safeName = sanitizeArchiveFilename(name);
    await zipWriter.add(safeName, new TextReader(bundle.textFiles[name]));
  }
  for (const bin of binaryFiles) {
    await zipWriter.add(bin.path, new Uint8ArrayReader(bin.bytes));
  }
  await zipWriter.add('manifest.json', new TextReader(manifestJson));

  const blob = await zipWriter.close();
  const fileNames = [
    'dossier_report.pdf',
    ...orderedTextNames.map(sanitizeArchiveFilename),
    ...binaryFiles.map((b) => b.path),
    'manifest.json',
  ];
  const fileName = options.encryptAes256
    ? `${bundle.caseSlug}_encrypted_aes256_dossier.zip`
    : `${bundle.caseSlug}_osint_dossier.zip`;

  return {
    blob,
    fileCount: fileNames.length,
    encrypted: options.encryptAes256,
    fileName,
    fileNames,
    byteLength: blob.size,
  };
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeArchiveFilename(fileName);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
