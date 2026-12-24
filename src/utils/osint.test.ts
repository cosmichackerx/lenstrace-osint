import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGroqChatMessages,
  extractJsonFromModelText,
  isApiKeyConfigured,
  parseGroqSseDataLine,
  selectGroqChatModelsFromCatalog,
  shouldTriggerGroqFallback,
} from './aiProvider';
import {
  buildCodeOsintPivots,
  classifyDecodedPayload,
  extractHiddenMicrotextCandidates,
  mergeCodeScanItems,
  normalizeDeepCodeScanResult,
} from './codeScanner';
import {
  buildBatchPivotGraph,
  buildHandleLookupLinks,
  extractInvestigativeHandles,
} from './pivotGraph';
import {
  buildArchiveSnapshotLinks,
  buildFirstSeenTimelineTemplate,
  evaluateFirstSeenContradiction,
  extractDiscoverableUrls,
  generateAutoDorksFromEvidence,
} from './dorkArchive';
import {
  buildHistoricalGeoPivotLinks,
  computeShadowVectorMetrics,
} from './shadowProtractor';
import {
  buildCryptoHashMatrix,
  exportHashMatrixCsv,
} from './hashMatrix';
import {
  buildFaceOsintPivots,
  normalizeFaceObjectIntelResult,
  validateLicensePlateFormat,
} from './plateAndIntel';
import {
  buildSocialReversePlatforms,
  buildSyncedSunCalcUrl,
  buildWeatherCrossCheckLinks,
  extractPossibleSourceAccounts,
} from './socialGraph';
import {
  buildStandardizedCaseBundle,
  collectCaseCoordinates,
  generateCaseZipBlob,
  generateStandardizedPdfBlob,
  prepareEvidencePreviews,
  sanitizeArchiveFilename,
} from './archiveExporter';
import {
  buildDiagnosticsWsUrl,
  computeLatencyStats,
  formatUptime,
  parseServerWsMessage,
  pushRingBuffer,
} from './wsTelemetry';
import {
  computeMd5,
  computeAHashFromLuma8x8,
  computeDHashFromLuma9x8,
  computeMirroredDHashFromLuma9x8,
  computeHexHammingDistance,
} from './hashing';
import {
  detectBatchDuplicates,
  exportDuplicateReportCsv,
} from './duplicateDetector';
import {
  clusterGeoPointsByZoom,
  computeBatchGeoSummary,
  destinationPointFromBearing,
  exportBatchGeoJson,
  extractBatchGeoPoints,
} from './batchGeoMap';
import {
  extractBinarySignatures,
  injectSampleMetadataIntoJpeg,
  parseImageMetadata,
  searchBinaryPattern,
} from './metadataParser';
import {
  analyzeFilenameOrigin,
  applyBilateralDenoisePixels,
  applyForensicEnhancementPixels,
  applyMotionDeblurPixels,
  applyRichardsonLucyDeblur,
  buildGaussianKernel1D,
  buildForensicFindings,
  computeEdgeSharpnessMetric,
  computeElaPixels,
  computeElaQuantitativeStats,
  computeElaTamperMaskPixels,
  computeHistogramFromImageData,
  convolveSeparableChannel,
  DEBLUR_PRESETS,
  enhanceImagePixels,
  FORENSIC_ENHANCEMENT_PRESETS,
} from './forensics';
import {
  computeLocalPixelMetrics,
  evaluateLocalAiDetection,
  normalizeDeepAiDetectorResult,
} from './aiImageDetector';
import {
  buildSpecializedLookupPivots,
  extractSpecializedTargetsDeterministic,
  normalizeSpecializedOcrResult,
} from './specializedOcr';
import {
  buildCompletePipelineHandoffPayload,
  normalizeAutopilotHandoffResult,
  parseSseEventBlock,
} from './autopilotHandoff';
import {
  buildSideBySideExifDiff,
  computeBatchExifAnalytics,
  exportExifDiffCsv,
  parseExifNumeric,
} from './batchAnalytics';
import {
  calculateBuildingShadow,
  calculateSolarPosition,
  computeSolarDayCurve,
  encodeGeohash,
  encodeMaidenhead,
  formatDms,
  solveTimeFromShadow,
} from './solarMath';
import {
  buildReverseSearchMatrix,
  DEFAULT_REVERSE_OPTIONS,
} from './reverseSearch';
import {
  buildDefaultQueryParams,
  buildOverpassQuery,
  exifDateToWindow,
  generateAllPivotQueries,
} from './queryBuilder';
import { SAMPLE_CASES } from './sampleCases';
import {
  buildEntityQuickPivots,
  extractDeterministicEntities,
  mergeOcrWithDeterministic,
} from './textOsint';
import {
  buildNormalizedTimeline,
  exportTimelineCsv,
  parseOffsetStringToMinutes,
} from './timeline';
import {
  computeBatchCorrelation,
  computeHaversineKm,
} from './batchCorrelation';
import {
  buildAiEvidenceSummary,
  extractGroundingSources,
  normalizeAiAnalysisResult,
  normalizeDeepOsintResult,
} from './aiOsint';
import {
  buildBatchRawExifMetadataCsv,
  buildExifDictionaryFilename,
  buildRawExifMetadataCsv,
} from './reportExporter';
import type { EvidenceItem } from '../types/osint';

test('MD5 matches RFC 1321 standard test vectors', () => {
  const enc = new TextEncoder();
  assert.equal(computeMd5(enc.encode('')), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(computeMd5(enc.encode('abc')), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(computeMd5(enc.encode('message digest')), 'f96b697d7cb7938d525a2f31aaf161d0');
});

test('perceptual aHash, dHash, and Hamming distance behave deterministically', () => {
  const gradient64 = Array.from({ length: 64 }, (_, i) => i * 4);
  const aHash = computeAHashFromLuma8x8(gradient64);
  assert.equal(aHash.length, 16);
  assert.equal(computeHexHammingDistance(aHash, aHash), 0);

  const luma72 = Array.from({ length: 72 }, (_, i) => (i % 9) * 20);
  const dHash = computeDHashFromLuma9x8(luma72);
  assert.equal(dHash, '0000000000000000');
  assert.equal(computeHexHammingDistance('0000000000000000', '000000000000000f'), 4);
});

test('JPEG binary EXIF/GPS/XMP/IPTC injection and roundtrip parsing succeeds', () => {
  // Minimal valid JPEG skeleton: SOI + EOI
  const minimalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
  const sample = SAMPLE_CASES[0];
  const enriched = injectSampleMetadataIntoJpeg(minimalJpeg, sample.metadataProfile);
  const parsed = parseImageMetadata(enriched, sample.fileName, 'image/jpeg');

  assert.equal(parsed.structure.format, 'JPEG');
  assert.equal(parsed.structure.hasExif, true);
  assert.equal(parsed.structure.hasXmp, true);
  assert.equal(parsed.structure.hasIptc, true);
  assert.equal(parsed.cameraMake, 'NIKON CORPORATION');
  assert.equal(parsed.cameraModel, 'NIKON Z 7_2');
  assert.equal(parsed.dateTimeOriginal, '2025:11:14 15:42:18');
  assert.equal(parsed.offsetTimeOriginal, '+01:00');
  assert.equal(parsed.headline, 'Innsbruck Central Station Forecourt');
  assert.equal(parsed.city, 'Innsbruck');
  assert.ok(parsed.gps, 'GPS data should be parsed');
  assert.ok(Math.abs(parsed.gps.latitude - 47.26331) < 0.001);
  assert.ok(Math.abs(parsed.gps.longitude - 11.40098) < 0.001);
  assert.ok(Math.abs((parsed.gps.imgDirection ?? 0) - 78.5) < 0.2);
});

test('filename heuristics and forensic findings detect WhatsApp stripped EXIF and Nikon DSLR', () => {
  const heuristic = analyzeFilenameOrigin('IMG-20251018-WA0014.jpg');
  assert.equal(heuristic.likelyOrigin, 'WhatsApp Messenger');
  assert.equal(heuristic.extractedDate, '2025-10-18');

  const nikon = analyzeFilenameOrigin('DSC_4821_innsbruck_hbf.jpg');
  assert.equal(nikon.confidence, 'High');
  assert.ok(nikon.likelyOrigin.includes('DSLR'));

  const minimalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
  const parsed = parseImageMetadata(minimalJpeg, 'IMG-20251018-WA0014.jpg', 'image/jpeg');
  const findings = buildForensicFindings(parsed, heuristic);
  assert.ok(findings.some((f) => f.id === 'exif-stripped'));
  assert.ok(findings.some((f) => f.id === 'filename-origin'));
});

test('ELA diff kernel and RGB histogram compute accurate values', () => {
  const a = new Uint8ClampedArray([100, 100, 100, 255, 200, 50, 10, 255]);
  const b = new Uint8ClampedArray([105, 100, 90, 255, 200, 50, 10, 255]);
  const ela = computeElaPixels(a, b, 10);
  assert.equal(ela[0], 50);
  assert.equal(ela[1], 0);
  assert.equal(ela[2], 100);
  assert.equal(ela[4], 0);

  const hist = computeHistogramFromImageData(a);
  assert.equal(hist.r.length, 64);
  assert.ok(hist.maxVal >= 1);
});

test('solar math, DMS, Geohash, and Maidenhead grid encode Innsbruck accurately', () => {
  assert.equal(formatDms(47.26331, true), `47°15'47.9"N`);
  assert.equal(encodeGeohash(47.26331, 11.40098, 7), 'u22hgkj');
  assert.equal(encodeMaidenhead(47.26331, 11.40098), 'JN57qg');

  // Noon UTC in mid-June at 47.26N, 11.40E: Sun is high in the South (~180-200 deg)
  const summerNoon = calculateSolarPosition(47.26331, 11.40098, new Date('2025-06-21T11:15:00Z'));
  assert.ok(summerNoon.elevationDeg > 55, `Expected high summer sun, got ${summerNoon.elevationDeg}`);
  assert.equal(summerNoon.daylightState, 'Daylight');
  assert.ok(summerNoon.shadowLengthRatio !== null && summerNoon.shadowLengthRatio < 1);
});

test('reverse search matrix respects URL mode vs upload fallback and engine options', () => {
  const localMatrix = buildReverseSearchMatrix('', 'abcdef123456', DEFAULT_REVERSE_OPTIONS);
  const googleLocal = localMatrix.find((e) => e.id === 'google-lens');
  assert.ok(googleLocal);
  assert.equal(googleLocal.directUrl, null);
  assert.ok(googleLocal.uploadFallbackUrl.includes('lens.google.com'));

  const vt = localMatrix.find((e) => e.id === 'virustotal-hash');
  assert.ok(vt?.directUrl?.includes('abcdef123456'));

  const remoteMatrix = buildReverseSearchMatrix(
    'https://example.com/photo.jpg',
    'abcdef123456',
    {
      ...DEFAULT_REVERSE_OPTIONS,
      tinEyeSort: 'size',
      tinEyeOrder: 'desc',
      yandexMirror: 'yandex.ru',
      googleLang: 'de',
      googleRegion: 'at',
    },
  );
  const tineye = remoteMatrix.find((e) => e.id === 'tineye');
  const yandex = remoteMatrix.find((e) => e.id === 'yandex-images');
  const lens = remoteMatrix.find((e) => e.id === 'google-lens');
  assert.ok(tineye?.directUrl?.includes('sort=size&order=desc'));
  assert.ok(yandex?.directUrl?.startsWith('https://yandex.ru/images/search'));
  assert.ok(lens?.directUrl?.includes('hl=de&gl=at'));
});

test('query builder generates search engine, map/Overpass, and social media pivots', () => {
  const win = exifDateToWindow('2025:11:14 15:42:18', 7, '+01:00');
  assert.equal(win.exactDate, '2025-11-14');
  assert.equal(win.utcDate, '2025-11-14');
  assert.equal(win.utcTime, '14:42');
  assert.equal(win.after, '2025-11-07');
  assert.equal(win.before, '2025-11-21');

  const params = buildDefaultQueryParams({
    keywords: 'Innsbruck HBF clock tower',
    fileName: 'DSC_4821.jpg',
    latitude: '47.26331',
    longitude: '11.40098',
    dateAfter: win.after,
    dateBefore: win.before,
    overpassFeature: 'railway',
    radiusKm: 2,
  });

  const pivots = generateAllPivotQueries(params);
  const google = pivots.find((p) => p.id === 'se-google-web');
  const overpass = pivots.find((p) => p.id === 'map-overpass');
  const xPivot = pivots.find((p) => p.id === 'soc-x-advanced');
  const igPivot = pivots.find((p) => p.id === 'soc-instagram');

  assert.ok(google?.queryText.includes('after:2025-11-07'));
  assert.ok(google?.queryText.includes('-site:shutterstock.com'));
  assert.ok(overpass?.queryText.includes('around:2000,47.26331,11.40098'));
  assert.ok(xPivot?.queryText.includes('geocode:47.26331,11.40098,2km'));
  assert.ok(igPivot?.url.includes('site%3Ainstagram.com'));

  const ql = buildOverpassQuery(47.26331, 11.40098, 1500, 'harbour');
  assert.ok(ql.includes('around:1500,47.26331,11.40098'));
});

test('deterministic text OSINT mines ID card fields, CNICs, addresses, orgs, and quick pivots', () => {
  const sampleCardText = `
    Spring-2025/2029
    Father's Name: Hamid Khan
    CNIC #: 15101-4223390-3
    MIS ID # 43528
    Postal Address: H# 560, St# 50, Bhara Kahu, Islamabad
    Expiry Date: 31-12-2029
    Federal Urdu University of Arts, Science & Technology, Islamabad
  `;
  const entities = extractDeterministicEntities(sampleCardText);
  assert.ok(entities.some((e) => e.type === 'identifier' && e.value === '15101-4223390-3'));
  assert.equal(
    entities.filter((e) => e.value.includes('15101-4223390-3')).length,
    1,
    'CNIC should not be duplicated as both raw and labeled',
  );
  assert.ok(entities.some((e) => e.type === 'identifier' && e.value.includes('43528')));
  assert.ok(entities.some((e) => e.type === 'person' && e.value === 'Hamid Khan'));
  assert.ok(entities.some((e) => e.type === 'address' && e.value.includes('Bhara Kahu')));
  assert.ok(entities.some((e) => e.type === 'organization' && e.value.includes('University')));
  assert.ok(entities.some((e) => e.type === 'date' && e.value === '31-12-2029'));

  const merged = mergeOcrWithDeterministic({ source: 'manual' }, sampleCardText);
  assert.ok(merged.suggestedPlace.includes('Bhara Kahu'));
  assert.ok(merged.suggestedExactPhrases.length >= 3);

  const addrEntity = entities.find((e) => e.type === 'address')!;
  const pivots = buildEntityQuickPivots(addrEntity);
  assert.ok(pivots.some((p) => p.platform === 'Google Maps'));
  assert.ok(pivots.some((p) => p.platform === 'Yandex'));
});

function makeSyntheticEvidence(
  id: string,
  name: string,
  opts: {
    dateTimeOriginal?: string;
    offsetTimeOriginal?: string;
    cameraMake?: string;
    cameraModel?: string;
    software?: string;
    gps?: { latitude: number; longitude: number } | null;
    sha256?: string;
    dHash?: string;
    ocrText?: string;
  },
): EvidenceItem {
  const minimalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
  const parsed = parseImageMetadata(minimalJpeg, name, 'image/jpeg');
  parsed.dateTimeOriginal = opts.dateTimeOriginal;
  parsed.offsetTimeOriginal = opts.offsetTimeOriginal;
  parsed.cameraMake = opts.cameraMake;
  parsed.cameraModel = opts.cameraModel;
  parsed.software = opts.software;
  parsed.gps = opts.gps ?? null;
  if (opts.dateTimeOriginal || opts.cameraModel) parsed.structure.hasExif = true;

  return {
    id,
    name,
    sourceType: 'sample',
    remoteUrl: '',
    objectUrl: '',
    width: 1200,
    height: 800,
    byteLength: 1024,
    mimeType: 'image/jpeg',
    loadedAt: '2026-01-01T00:00:00Z',
    metadata: parsed,
    hashes: {
      sha256: opts.sha256 ?? `sha-${id}`,
      sha1: `sha1-${id}`,
      md5: `md5-${id}`,
      aHash: '0000000000000000',
      dHash: opts.dHash ?? '0000000000000000',
    },
    filenameHeuristic: analyzeFilenameOrigin(name),
    findings: [],
    ocr: opts.ocrText ? mergeOcrWithDeterministic({ source: 'manual' }, opts.ocrText) : undefined,
  };
}

test('timeline normalizer sorts mixed timezones, applies clock skew, computes deltas & exports CSV', () => {
  assert.equal(parseOffsetStringToMinutes('+05:30'), 330);
  assert.equal(parseOffsetStringToMinutes('-08:00'), -480);

  const itemA = makeSyntheticEvidence('a', 'innsbruck.jpg', {
    dateTimeOriginal: '2025:11:14 15:42:00',
    offsetTimeOriginal: '+01:00', // 14:42 UTC
    gps: { latitude: 47.26331, longitude: 11.40098 },
  });
  const itemB = makeSyntheticEvidence('b', 'taipei.jpg', {
    dateTimeOriginal: '2025:11:14 21:42:00',
    offsetTimeOriginal: '+08:00', // 13:42 UTC (1 hour BEFORE itemA!)
    gps: { latitude: 25.033, longitude: 121.5654 },
  });
  const itemC = makeSyntheticEvidence('c', 'IMG-20251018-WA0014.jpg', {}); // Filename heuristic 2025-10-18

  const events = buildNormalizedTimeline([itemA, itemB, itemC], 300, {
    a: { clockSkewMinutes: 15 }, // shifts itemA from 14:42 UTC to 14:57 UTC
  });

  // Chronological order: itemC (Oct 18) -> itemB (Nov 14 13:42 UTC) -> itemA (Nov 14 14:57 UTC)
  assert.equal(events[0].evidenceId, 'c');
  assert.equal(events[1].evidenceId, 'b');
  assert.equal(events[2].evidenceId, 'a');
  assert.equal(events[2].deltaFromPrevLabel, '1h 15m');
  assert.ok(events[2].distanceFromPrevKm !== null && events[2].distanceFromPrevKm > 8000);
  assert.ok(events[2].targetZoneLabel.includes('19:57:00 (UTC+05:00)'));

  const csv = exportTimelineCsv(events, 'Asia/Karachi');
  assert.ok(csv.includes('TargetZone(Asia/Karachi)'));
  assert.ok(csv.includes('innsbruck.jpg'));
});

test('batch correlation detects exact duplicates, perceptual dHash pairs, camera clusters, and shared OCR text', () => {
  assert.ok(Math.abs(computeHaversineKm(47.26331, 11.40098, 47.26331, 11.40098)) < 0.001);

  const p1 = makeSyntheticEvidence('1', 'card_front.jpg', {
    cameraMake: 'Apple',
    cameraModel: 'iPhone 15 Pro',
    sha256: 'hash-same',
    dHash: '0f0f0f0f0f0f0f0f',
    ocrText: 'Federal Urdu University Islamabad Hamid Khan 15101-4223390-3',
  });
  const p2 = makeSyntheticEvidence('2', 'card_copy.jpg', {
    cameraMake: 'Apple',
    cameraModel: 'iPhone 15 Pro',
    sha256: 'hash-same',
    dHash: '0f0f0f0f0f0f0f0f',
    ocrText: 'Federal Urdu University Islamabad Bhara Kahu',
  });
  const p3 = makeSyntheticEvidence('3', 'card_recompressed.jpg', {
    cameraMake: 'Nikon',
    cameraModel: 'Z7',
    sha256: 'hash-different',
    dHash: '0f0f0f0f0f0f0f0e', // Hamming distance 1 from p1/p2
  });

  const report = computeBatchCorrelation([p1, p2, p3]);
  assert.equal(report.totalItems, 3);
  assert.ok(report.clusters.some((c) => c.dimension === 'Camera Model' && c.label === 'Apple iPhone 15 Pro'));
  assert.ok(report.links.some((l) => l.type === 'exact-duplicate'));
  assert.ok(report.links.some((l) => l.type === 'visual-similarity'));
  assert.ok(report.links.some((l) => l.type === 'shared-text'));
});

test('embedded EXIF IFD1 thumbnail extraction, binary segment map, and hex/ASCII search work end-to-end', () => {
  // Build a minimal valid 160x120 JPEG thumbnail (SOI + SOF0(160x120) + padding + EOI)
  const thumbBytes = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, 0x00, 0x11, 0x08, // SOF0, len=17, 8-bit precision
    0x00, 0x78, // height = 120
    0x00, 0xa0, // width = 160
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xfe, 0x00, 0x12, // COM segment (16 bytes text)
    0x43, 0x41, 0x4d, 0x45, 0x52, 0x41, 0x5f, 0x54, 0x48, 0x55, 0x4d, 0x42, 0x4e, 0x41, 0x49, 0x4c,
    0xff, 0xd9, // EOI
  ]);

  // Main JPEG skeleton with SOF0 1600x800 (aspect ratio 2.0 vs thumbnail 1.333 -> triggers tampering alert!)
  const mainJpeg = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08,
    0x03, 0x20, // height = 800
    0x06, 0x40, // width = 1600
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ]).buffer;

  const sample = SAMPLE_CASES[0];
  const enriched = injectSampleMetadataIntoJpeg(mainJpeg, sample.metadataProfile, thumbBytes);
  const bytes = new Uint8Array(enriched);
  const parsed = parseImageMetadata(enriched, sample.fileName, 'image/jpeg');

  assert.ok(parsed.embeddedThumbnail, 'EXIF IFD1 thumbnail should be extracted');
  assert.equal(parsed.embeddedThumbnail.source, 'EXIF IFD1');
  assert.equal(parsed.embeddedThumbnail.byteLength, thumbBytes.length);
  assert.equal(parsed.embeddedThumbnail.width, 160);
  assert.equal(parsed.embeddedThumbnail.height, 120);
  assert.ok(parsed.embeddedThumbnail.dataUrl.startsWith('data:image/jpeg;base64,'));
  assert.equal(parsed.embeddedThumbnail.md5, computeMd5(thumbBytes));
  // Verify exact byte offset points to FF D8 SOI of the embedded thumbnail
  assert.equal(bytes[parsed.embeddedThumbnail.byteOffset], 0xff);
  assert.equal(bytes[parsed.embeddedThumbnail.byteOffset + 1], 0xd8);

  // Verify binarySegments contains all major markers and IFD directories
  const segNames = parsed.binarySegments.map((s) => s.name);
  assert.ok(segNames.some((n) => n.includes('SOI')));
  assert.ok(segNames.some((n) => n.includes('APP1 (EXIF')));
  assert.ok(segNames.some((n) => n.includes('IFD0')));
  assert.ok(segNames.some((n) => n.includes('ExifIFD')));
  assert.ok(segNames.some((n) => n.includes('IFD1')));
  assert.ok(segNames.some((n) => n.includes('Embedded Thumbnail')));
  assert.ok(segNames.some((n) => n.includes('APP1 (XMP')));
  assert.ok(segNames.some((n) => n.includes('APP13 (IPTC')));
  assert.ok(segNames.some((n) => n.includes('EOI')));

  // Verify searchBinaryPattern for both ASCII and Hex
  const asciiMatches = searchBinaryPattern(bytes, 'Innsbruck', 'ascii');
  assert.ok(asciiMatches.length >= 1, 'ASCII search should locate Innsbruck in IPTC/XMP');
  const app13Matches = searchBinaryPattern(bytes, 'FF ED', 'hex');
  assert.ok(app13Matches.length >= 1, 'Hex search should locate APP13 marker FF ED');

  // Verify aspect-ratio mismatch finding elevates severity to high
  const findings = buildForensicFindings(parsed, analyzeFilenameOrigin(sample.fileName));
  const thumbFinding = findings.find((f) => f.id === 'embedded-thumbnail');
  assert.ok(thumbFinding, 'Should emit embedded-thumbnail forensic finding');
  assert.equal(thumbFinding.severity, 'high');
});

test('AI OSINT helpers extract web/maps grounding sources, normalize analysis, and build evidence summary', () => {
  const sources = extractGroundingSources([
    { web: { uri: 'https://en.wikipedia.org/wiki/Innsbruck_Hauptbahnhof', title: 'Innsbruck Hauptbahnhof' } },
    { web: { uri: 'https://en.wikipedia.org/wiki/Innsbruck_Hauptbahnhof', title: 'Duplicate URL' } },
    {
      maps: {
        uri: 'https://maps.google.com/?cid=12345',
        title: 'Innsbruck Hbf',
        placeAnswerSources: {
          reviewSnippets: [
            {
              uri: 'https://maps.google.com/review/99',
              title: 'Station Forecourt Review',
              content: 'Red trams stop directly outside the main clock tower facade.',
            },
          ],
        },
      },
    },
  ]);

  assert.equal(sources.length, 3, 'Should deduplicate duplicate URIs and include maps + review snippets');
  assert.equal(sources[0].type, 'web');
  assert.equal(sources[1].type, 'maps');
  assert.equal(sources[2].type, 'maps');
  assert.ok(sources[2].snippet?.includes('clock tower'));

  const normalized = normalizeAiAnalysisResult(
    {
      executiveSummary: 'Central European railway plaza with alpine peaks.',
      geolocationHypotheses: [
        {
          rank: 1,
          placeName: 'Innsbruck Hauptbahnhof',
          country: 'Austria',
          regionOrCity: 'Innsbruck, Tyrol',
          confidence: 'HIGH',
          latitude: 47.26331,
          longitude: 11.40098,
          evidence: 'IVB red tram livery and Nordkette alpine ridge.',
        },
        {
          rank: 2,
          placeName: 'Invalid Coord Test',
          country: 'Austria',
          regionOrCity: 'Salzburg',
          confidence: 'low',
          latitude: 999,
          longitude: -500,
          evidence: 'Fallback check.',
        },
      ],
      visualClues: [
        {
          category: 'Transit & Vehicles',
          observation: 'Red articulated tram',
          osintSignificance: 'Matches IVB Innsbruck network',
        },
        {
          category: 'UnknownCategory',
          observation: 'Paving pattern',
          osintSignificance: 'European transit plaza',
        },
      ],
      tamperingAssessment: {
        riskLevel: 'low',
        summary: 'Consistent shadows.',
        anomalies: [],
        syntheticLikelihoodNote: 'Optical lens characteristics match DSLR.',
      },
      recommendedPivots: [
        { label: 'IVB Tram Route', query: '"Innsbruck Hauptbahnhof" tram forecourt', target: 'maps' },
      ],
    },
    true,
  );

  assert.equal(normalized.usedRoiCrop, true);
  assert.equal(normalized.geolocationHypotheses[0].confidence, 'High');
  assert.equal(normalized.geolocationHypotheses[0].latitude, 47.26331);
  assert.equal(normalized.geolocationHypotheses[1].latitude, null, 'Out-of-range latitude must be null');
  assert.equal(normalized.visualClues[1].category, 'Other');
  assert.equal(normalized.recommendedPivots[0].target, 'maps');

  const ev = makeSyntheticEvidence('ai-1', 'DSC_4821_innsbruck_hbf.jpg', {
    cameraMake: 'NIKON CORPORATION',
    cameraModel: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 15:42:18',
    offsetTimeOriginal: '+01:00',
    gps: { latitude: 47.26331, longitude: 11.40098 },
    ocrText: 'Innsbruck Hauptbahnhof',
  });
  const summary = buildAiEvidenceSummary(ev);
  assert.ok(summary.includes('NIKON Z 7_2'));
  assert.ok(summary.includes('47.263310, 11.400980'));
  assert.ok(summary.includes('Innsbruck Hauptbahnhof'));
});

test('side-by-side EXIF diff compares multiple photos across identical, differing, and stripped tags + exports CSV', () => {
  const a = makeSyntheticEvidence('diff-a', 'DSC_4821_innsbruck_hbf.jpg', {
    cameraMake: 'NIKON CORPORATION',
    cameraModel: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 15:42:18',
    offsetTimeOriginal: '+01:00',
    gps: { latitude: 47.26331, longitude: 11.40098 },
    sha256: 'aaaaaaaaaaaaaaaa',
    dHash: '0123456789abcdef',
  });
  a.metadata.entries.push(
    { group: 'Camera', tag: 'ISOSpeedRatings', value: '200' },
    { group: 'Camera', tag: 'FocalLength', value: '35 mm' },
    { group: 'Camera', tag: 'FNumber', value: 'f/8' },
    { group: 'Camera', tag: 'ExposureTime', value: '1/500 s' },
  );

  const b = makeSyntheticEvidence('diff-b', 'IMG_7392.jpg', {
    cameraMake: 'Apple',
    cameraModel: 'iPhone 15 Pro',
    dateTimeOriginal: '2025:10:04 17:18:05',
    offsetTimeOriginal: '+08:00',
    sha256: 'bbbbbbbbbbbbbbbb',
    dHash: 'fedcba9876543210',
  });
  b.metadata.entries.push(
    { group: 'Camera', tag: 'ISOSpeedRatings', value: '125' },
    { group: 'Camera', tag: 'FocalLength', value: '6.8 mm' },
    { group: 'Camera', tag: 'FNumber', value: 'f/1.8' },
    { group: 'Camera', tag: 'ExposureTime', value: '1/180 s' },
  );

  const c = makeSyntheticEvidence('diff-c', 'IMG-20251018-WA0014.jpg', {
    sha256: 'cccccccccccccccc',
    dHash: '1111222233334444',
  });

  const diff = buildSideBySideExifDiff([a, b, c]);
  assert.equal(diff.items.length, 3);
  assert.ok(diff.summary.identicalCount >= 1, 'Format & MIME should match across all 3 JPEGs');
  assert.ok(diff.summary.differentCount >= 1, 'SHA-256 and Filename Origin should differ');
  assert.ok(diff.summary.partialCount >= 2, 'EXIF camera/GPS tags stripped in WhatsApp photo should be marked partial');

  const isoRow = diff.rows.find((r) => r.tag === 'ISOSpeedRatings');
  assert.ok(isoRow);
  assert.equal(isoRow.status, 'partial');
  assert.deepEqual(isoRow.values, ['200', '125', null]);

  const csv = exportExifDiffCsv(diff);
  assert.ok(csv.includes('ISOSpeedRatings'));
  assert.ok(csv.includes('DSC_4821_innsbruck_hbf.jpg'));
  assert.ok(csv.includes('IMG-20251018-WA0014.jpg'));
});

test('Recharts batch EXIF analytics histograms and ELA quantitative stats compute accurate distributions', () => {
  assert.equal(parseExifNumeric('1/500 s'), 0.002);
  assert.equal(parseExifNumeric('f/1.8'), 1.8);
  assert.equal(parseExifNumeric('35 mm'), 35);
  assert.equal(parseExifNumeric('ISO 400'), 400);

  const a = makeSyntheticEvidence('an-a', 'DSC_4821.jpg', {
    cameraMake: 'NIKON CORPORATION',
    cameraModel: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 15:42:18',
  });
  a.metadata.entries.push(
    { group: 'Camera', tag: 'ISOSpeedRatings', value: '200' },
    { group: 'Camera', tag: 'FocalLength', value: '35 mm' },
    { group: 'Camera', tag: 'FNumber', value: 'f/8' },
    { group: 'Camera', tag: 'ExposureTime', value: '1/500 s' },
  );

  const b = makeSyntheticEvidence('an-b', 'IMG_7392.jpg', {
    cameraMake: 'Apple',
    cameraModel: 'iPhone 15 Pro',
    dateTimeOriginal: '2025:10:04 17:18:05',
  });
  b.metadata.entries.push(
    { group: 'Camera', tag: 'ISOSpeedRatings', value: '100' },
    { group: 'Camera', tag: 'FocalLength', value: '6.8 mm' },
    { group: 'Camera', tag: 'FNumber', value: 'f/1.8' },
    { group: 'Camera', tag: 'ExposureTime', value: '1/180 s' },
  );

  const analytics = computeBatchExifAnalytics([a, b]);
  assert.equal(analytics.summary.totalPhotos, 2);
  assert.equal(analytics.summary.datedCount, 2);
  assert.equal(analytics.summary.avgIso, 150);
  assert.equal(analytics.summary.uniqueCameras, 2);
  assert.equal(analytics.creationHours.find((h) => h.label === '15h')?.count, 1);
  assert.equal(analytics.creationHours.find((h) => h.label === '17h')?.count, 1);
  assert.equal(analytics.isoDistribution.find((x) => x.label === '≤100')?.count, 1);
  assert.equal(analytics.isoDistribution.find((x) => x.label === '101–200')?.count, 1);
  assert.equal(analytics.focalLengthDistribution.find((x) => x.label === '24–35mm')?.count, 1);
  assert.equal(analytics.focalLengthDistribution.find((x) => x.label === '<24mm')?.count, 1);

  // ELA quantitative stats check
  const orig = new Uint8ClampedArray([100, 100, 100, 255, 200, 200, 200, 255]);
  const recomp = new Uint8ClampedArray([100, 100, 100, 255, 140, 140, 140, 255]);
  const elaStats = computeElaQuantitativeStats(orig, recomp);
  assert.equal(elaStats.meanDiff, 30);
  assert.equal(elaStats.peakDiff, 60);
  assert.equal(elaStats.hotspotRatio, 50);
  assert.ok(elaStats.assessment.includes('Elevated'));
});

test('cryptographic & perceptual duplicate detector flags exact copies, near-duplicates, crops, and mirrored flips', () => {
  // Verify mirrored dHash reverses horizontal gradient cleanly
  const leftToRight = Array.from({ length: 72 }, (_, i) => (i % 9) * 25); // always increasing -> dHash 0x0000...
  assert.equal(computeDHashFromLuma9x8(leftToRight), '0000000000000000');
  assert.equal(computeMirroredDHashFromLuma9x8(leftToRight), 'ffffffffffffffff');

  const orig = makeSyntheticEvidence('orig', 'DSC_4821_original.jpg', {
    cameraMake: 'NIKON',
    cameraModel: 'Z 7_2',
    sha256: '11112222333344445555666677778888',
    dHash: '0123456789abcdef',
  });
  orig.hashes.mirrorDHash = 'fedcba9876543210';
  orig.hashes.cropHashes = [
    {
      regionId: 'center-65',
      label: 'Center 65%',
      x: 0.175,
      y: 0.175,
      w: 0.65,
      h: 0.65,
      dHash: 'aaaa5555aaaa5555',
    },
  ];

  // Exact cryptographic duplicate (same SHA-256)
  const exactCopy = makeSyntheticEvidence('copy', 'DSC_4821_reupload.jpg', {
    sha256: '11112222333344445555666677778888',
    dHash: '0123456789abcdef',
  });

  // Perceptual near-duplicate (EXIF stripped, 2-bit dHash distance)
  const recompressed = makeSyntheticEvidence('recomp', 'IMG-WA-reencoded.jpg', {
    sha256: '99998888777766665555444433332222',
    dHash: '0123456789abcdec', // 2 bits different from orig
  });

  // Cropped derivative (full dHash far from orig, but matches orig's Center 65% sub-crop within 1 bit)
  const cropped = makeSyntheticEvidence('crop', 'DSC_4821_crop.jpg', {
    sha256: 'abcdefabcdefabcdefabcdefabcdefab',
    dHash: 'aaaa5555aaaa5554', // 1 bit from orig center-65 cropHash
  });

  // Horizontally flipped evasion copy (matches orig.mirrorDHash within 0 bits)
  const flipped = makeSyntheticEvidence('flip', 'DSC_4821_flipped.jpg', {
    sha256: '77776666555544443333222211110000',
    dHash: 'fedcba9876543210',
  });

  // Unrelated photo
  const distinct = makeSyntheticEvidence('other', 'harbor.jpg', {
    sha256: '00001111222233334444555566667777',
    dHash: '0f0f0f0f0f0f0f0f',
  });

  const report = detectBatchDuplicates([orig, exactCopy, recompressed, cropped, flipped, distinct]);
  assert.equal(report.totalScanned, 6);
  assert.ok(report.counts.exactCrypto >= 1, 'Should detect exact SHA-256 copy');
  assert.ok(report.counts.nearDuplicate >= 1, 'Should detect perceptual near-duplicate');
  assert.ok(report.counts.cropped >= 1, 'Should detect cropped derivative via sub-region cropHashes');
  assert.ok(report.counts.mirrored >= 1, 'Should detect horizontally flipped match');
  assert.ok(!report.flaggedPhotoIds.includes('other'), 'Unrelated photo must not be flagged');
  assert.equal(report.clusters.length, 1, 'All 5 related copies/derivatives should merge into 1 connected cluster');
  assert.equal(report.clusters[0].primaryId, 'orig', 'EXIF-bearing original should be ranked primary candidate');

  const cropPair = report.pairs.find((p) => p.kind === 'cropped-match');
  assert.ok(cropPair?.matchedRegionLabel?.includes('Center 65%'));
  assert.equal(cropPair?.likelyParentId, 'orig');

  const csv = exportDuplicateReportCsv(report);
  assert.ok(csv.includes('exact-crypto'));
  assert.ok(csv.includes('cropped-match'));
  assert.ok(csv.includes('DSC_4821_crop.jpg'));
});

test('batch GPS spatial clustering, geodesic bearing cones, summary stats, and GeoJSON export work accurately', () => {
  const p1 = makeSyntheticEvidence('g1', 'innsbruck_hbf.jpg', {
    dateTimeOriginal: '2025:11:14 15:42:00',
    offsetTimeOriginal: '+01:00',
    gps: { latitude: 47.26331, longitude: 11.40098 },
  });
  const p2 = makeSyntheticEvidence('g2', 'suedtiroler_platz.jpg', {
    dateTimeOriginal: '2025:11:14 15:49:00',
    offsetTimeOriginal: '+01:00',
    gps: { latitude: 47.26389, longitude: 11.40014 },
  });
  const p3 = makeSyntheticEvidence('g3', 'hall_in_tirol.jpg', {
    dateTimeOriginal: '2025:11:14 17:05:00',
    offsetTimeOriginal: '+01:00',
    gps: { latitude: 47.27912, longitude: 11.50741 },
  });
  const p4 = makeSyntheticEvidence('g4', 'stripped_whatsapp.jpg', {});

  const points = extractBatchGeoPoints([p1, p2, p3, p4], true, {
    g4: { latitude: 47.26625, longitude: 11.39418, label: 'Manual pin' },
  });
  assert.equal(points.length, 4);
  assert.equal(points.filter((p) => p.source === 'exif').length, 3);
  assert.equal(points.filter((p) => p.source === 'manual').length, 1);

  // At low zoom (z=7), all Tyrol points merge into a single cluster
  const lowZoomClusters = clusterGeoPointsByZoom(points, 7, 56);
  assert.equal(lowZoomClusters.length, 1);
  assert.equal(lowZoomClusters[0].count, 4);

  // At high zoom (z=16), points separate into distinct markers
  const highZoomClusters = clusterGeoPointsByZoom(points, 16, 56);
  assert.ok(highZoomClusters.length >= 3, `Expected >=3 separated clusters at z=16, got ${highZoomClusters.length}`);

  const summary = computeBatchGeoSummary(points);
  assert.equal(summary.totalPoints, 4);
  assert.ok(summary.totalTrackDistanceKm > 7 && summary.totalTrackDistanceKm < 15);
  assert.ok(summary.centroid !== null);

  // Geodesic destination 1000m due East (90 deg) should increase longitude and keep latitude nearly constant
  const [eastLat, eastLon] = destinationPointFromBearing(47.26331, 11.40098, 90, 1000);
  assert.ok(Math.abs(eastLat - 47.26331) < 0.001);
  assert.ok(eastLon > 11.41);

  const geojson = JSON.parse(exportBatchGeoJson(points)) as {
    type: string;
    features: Array<{ geometry: { coordinates: number[] } }>;
  };
  assert.equal(geojson.type, 'FeatureCollection');
  assert.equal(geojson.features.length, 4);
});

test('solar building shadow forward calculator & inverse shadow-length/bearing time-of-day solver recover exact capture time', () => {
  const lat = 47.26331;
  const lon = 11.40098;
  const dateStr = '2025-06-21';
  const trueSolar = calculateSolarPosition(lat, lon, new Date(`${dateStr}T14:30:00Z`));
  const forward = calculateBuildingShadow(18, trueSolar);
  assert.ok(forward.shadowLengthM !== null && forward.shadowLengthM > 5);

  const solved = solveTimeFromShadow({
    lat,
    lon,
    utcDateStr: dateStr,
    objectHeightM: 18,
    shadowLengthM: forward.shadowLengthM,
    observedShadowBearingDeg: trueSolar.shadowAzimuthDeg,
    utcOffsetMinutes: 120,
  });

  assert.equal(solved.feasible, true);
  assert.equal(solved.candidates.length, 2, 'Should find both Morning and Afternoon elevation matches');
  assert.equal(solved.candidates[0].period, 'Afternoon');
  assert.ok(
    Math.abs(solved.candidates[0].utcMinutes - (14 * 60 + 30)) <= 2,
    `Expected solved afternoon UTC near 14:30 (870m), got ${solved.candidates[0].utcTime}`,
  );
  assert.ok(
    (solved.candidates[0].bearingDeltaDeg ?? 999) <= 2.5,
    'Observed shadow bearing should align within 2.5°',
  );

  const curve = computeSolarDayCurve(lat, lon, dateStr, 30);
  assert.ok(curve.length >= 48);

  const infeasible = solveTimeFromShadow({
    lat,
    lon,
    utcDateStr: '2025-11-14',
    objectHeightM: 20,
    shadowLengthM: 5,
  });
  assert.equal(infeasible.feasible, false);
  assert.ok(infeasible.infeasibilityReason?.includes('exceeds'));
});

test('forensic Richardson-Lucy deconvolution & motion deblur increase edge acuity on blurred image without NaN artifacts', () => {
  const w = 24;
  const h = 24;
  const n = w * h;
  const sharpLuma = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      sharpLuma[y * w + x] = x < 12 ? 35 : 220;
    }
  }
  const blurredLuma = convolveSeparableChannel(sharpLuma, w, h, buildGaussianKernel1D(1.8));
  const blurredRgba = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const v = Math.round(blurredLuma[i]);
    blurredRgba[i * 4] = v;
    blurredRgba[i * 4 + 1] = v;
    blurredRgba[i * 4 + 2] = v;
    blurredRgba[i * 4 + 3] = 255;
  }

  const beforeAcuity = computeEdgeSharpnessMetric(blurredRgba, w, h);
  const rlRestored = applyRichardsonLucyDeblur(blurredRgba, w, h, 6, 1.5);
  const afterRlAcuity = computeEdgeSharpnessMetric(rlRestored, w, h);
  assert.ok(
    afterRlAcuity > beforeAcuity * 1.1,
    `Expected Richardson-Lucy to improve edge acuity (before=${beforeAcuity}, after=${afterRlAcuity})`,
  );

  const motionRestored = applyMotionDeblurPixels(blurredRgba, w, h, 5, 0, 4);
  assert.equal(motionRestored.length, blurredRgba.length);

  const fullEnhanced = enhanceImagePixels(blurredRgba, w, h, DEBLUR_PRESETS.plate.params);
  const afterFullAcuity = computeEdgeSharpnessMetric(fullEnhanced, w, h);
  assert.ok(afterFullAcuity > beforeAcuity);
  for (let i = 0; i < fullEnhanced.length; i++) {
    assert.ok(Number.isFinite(fullEnhanced[i]) && fullEnhanced[i] >= 0 && fullEnhanced[i] <= 255);
  }
});

test('normalizeDeepOsintResult sanitizes all 8 micro-clue categories and clamps blurry region boxes', () => {
  const normalized = normalizeDeepOsintResult(
    {
      summary: 'Urban tram forecourt with digital clock, signage, and blurred vehicles.',
      categories: {
        billboardsAndSignage: [
          {
            label: 'Station Facade',
            detail: 'Raised metallic lettering above entrance canopy.',
            extractedText: 'INNSBRUCK HBF',
            confidence: 'HIGH',
            legibility: 'clear',
            pivotQuery: '"INNSBRUCK HBF"',
          },
        ],
        vehiclesAndPlates: [
          {
            label: 'Foreground Tram',
            detail: 'Red/cream tram line 1 with partially blurred LED display.',
            extractedText: 'Line 1 · LED ???',
            confidence: 'Medium',
            legibility: 'partially_blurred',
          },
        ],
        towersAndInfrastructure: [],
        camerasAndSurveillance: [],
        roadsAndMarkings: [],
        peopleAndFaces: [
          {
            label: 'Pedestrians',
            detail: 'Approx. 25 pedestrians in winter jackets and knit hats.',
            confidence: 'High',
            legibility: 'clear',
          },
        ],
        areaAndEnvironment: [],
        microTextsAndIdentifiers: [
          {
            label: 'Clock Tower LED',
            detail: 'Amber digital readout below analog clock face.',
            extractedText: '8:47',
            confidence: 'Medium',
            legibility: 'partially_blurred',
          },
        ],
      },
      blurryRegionsToEnhance: [
        {
          label: 'Tram LED Destination Board',
          category: 'Vehicles & Plates',
          reason: 'Small amber dot-matrix text partially out of focus.',
          recommendedPreset: 'signage',
          box: { x: 0.35, y: 0.52, width: 1.5, height: 0.08 },
        },
        {
          label: 'Distant Rear Car Plate',
          category: 'Vehicles & Plates',
          reason: 'License plate characters blurred at distance.',
          recommendedPreset: 'plate',
          box: { x: -0.2, y: 0.7, width: 0.1, height: 0.06 },
        },
      ],
      priorityPivots: [
        { label: 'IVB Tram Line 1', query: '"Innsbruck HBF" tram line 1', target: 'maps' },
      ],
    },
    'full',
  );

  assert.equal(normalized.mode, 'full');
  assert.equal(normalized.categories.billboardsAndSignage.length, 1);
  assert.equal(normalized.categories.vehiclesAndPlates[0].legibility, 'partially_blurred');
  assert.equal(normalized.categories.camerasAndSurveillance.length, 0);
  assert.equal(normalized.blurryRegionsToEnhance.length, 2);
  assert.ok(normalized.blurryRegionsToEnhance[0].box.x + normalized.blurryRegionsToEnhance[0].box.width <= 1.0001);
  assert.equal(normalized.blurryRegionsToEnhance[1].box.x, 0);
  assert.equal(normalized.blurryRegionsToEnhance[1].recommendedPreset, 'plate');
  assert.equal(normalized.priorityPivots[0].target, 'maps');
});

test('bilateral noise reduction smooths flat noisy regions while forensic enhancement sharpens blurred edges', () => {
  const w = 24;
  const h = 24;
  const n = w * h;
  // Checkerboard micro-noise on flat mid-gray patch
  const noisy = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const v = (x + y) % 2 === 0 ? 118 : 142;
      noisy[idx] = v;
      noisy[idx + 1] = v;
      noisy[idx + 2] = v;
      noisy[idx + 3] = 255;
    }
  }
  const denoised = applyBilateralDenoisePixels(noisy, w, h, 0.85, 32, 2);
  let rawVariance = 0;
  let denoisedVariance = 0;
  for (let i = 0; i < n; i++) {
    rawVariance += Math.abs(noisy[i * 4] - 130);
    denoisedVariance += Math.abs(denoised[i * 4] - 130);
  }
  assert.ok(
    denoisedVariance < rawVariance * 0.75,
    `Bilateral denoise should reduce high-frequency noise (raw=${rawVariance}, denoised=${denoisedVariance})`,
  );

  // Blurred step edge sharpened by FORENSIC_ENHANCEMENT_PRESETS.license_plate
  const step = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      step[y * w + x] = x < 12 ? 40 : 215;
    }
  }
  const blurred = convolveSeparableChannel(step, w, h, buildGaussianKernel1D(1.8));
  const blurredRgba = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const v = Math.round(blurred[i]);
    blurredRgba[i * 4] = v;
    blurredRgba[i * 4 + 1] = v;
    blurredRgba[i * 4 + 2] = v;
    blurredRgba[i * 4 + 3] = 255;
  }
  const beforeAcuity = computeEdgeSharpnessMetric(blurredRgba, w, h);
  const enhanced = applyForensicEnhancementPixels(
    blurredRgba,
    w,
    h,
    FORENSIC_ENHANCEMENT_PRESETS.license_plate.params,
  );
  const afterAcuity = computeEdgeSharpnessMetric(enhanced, w, h);
  assert.ok(
    afterAcuity > beforeAcuity * 1.15,
    `License plate enhancement preset should raise edge acuity (before=${beforeAcuity}, after=${afterAcuity})`,
  );
});

test('specialized OCR scanner extracts plates, storefronts, billboards, and corporate logos with category lookup pivots', () => {
  const sampleText = [
    'Plate TI-482-KL parked outside',
    'Cafe Tirol Bakery · Innsbruck HBF',
    'Billboard: Grand Opening 50% OFF Call +43 512 5550',
    'Siemens GmbH',
  ].join('\n');

  const items = extractSpecializedTargetsDeterministic(sampleText);
  const plate = items.find((i) => i.category === 'license_plate');
  const storefront = items.find((i) => i.category === 'storefront_sign');
  const billboard = items.find((i) => i.category === 'billboard');
  const logo = items.find((i) => i.category === 'corporate_logo');

  assert.ok(plate, 'Should detect vehicle license plate');
  assert.ok(plate.text.includes('TI-482-KL'));
  assert.ok(storefront, 'Should detect storefront sign');
  assert.ok(billboard, 'Should detect billboard copy');
  assert.ok(logo, 'Should detect corporate logo/entity');

  const platePivots = buildSpecializedLookupPivots(plate);
  assert.ok(platePivots.some((p) => p.platform === 'PlatesMania' && p.url.includes('platesmania.com')));

  const storefrontPivots = buildSpecializedLookupPivots(storefront);
  assert.ok(storefrontPivots.some((p) => p.platform === 'Google Maps' && p.url.includes('google.com/maps')));

  const logoPivots = buildSpecializedLookupPivots(logo);
  assert.ok(logoPivots.some((p) => p.platform === 'OpenCorporates' && p.url.includes('opencorporates.com')));

  const normalized = normalizeSpecializedOcrResult({}, sampleText, 'deterministic');
  assert.ok(normalized.items.length >= 4);
  assert.equal(normalized.source, 'deterministic');
});

test('AutoPilot Reverse Image compiles complete 5-stage AI handoff payload and sanitizes final AI verdict', () => {
  const item = makeSyntheticEvidence('ap-1', 'DSC_4821_innsbruck_hbf.jpg', {
    cameraMake: 'NIKON CORPORATION',
    cameraModel: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 15:42:18',
    offsetTimeOriginal: '+01:00',
    gps: { latitude: 47.26331, longitude: 11.40098 },
    ocrText: 'INNSBRUCK HBF · Plate TI-482-KL · Siemens GmbH',
  });
  item.specializedOcr = normalizeSpecializedOcrResult(
    {},
    'Plate TI-482-KL\nInnsbruck HBF Bakery\nSiemens GmbH',
    'deterministic',
  );

  const correlation = computeBatchCorrelation([item]);
  const duplicates = detectBatchDuplicates([item]);
  const timeline = buildNormalizedTimeline([item], 0, {});
  const reverseMatrix = buildReverseSearchMatrix('', item.hashes.sha256, DEFAULT_REVERSE_OPTIONS);
  const pivots = generateAllPivotQueries(
    buildDefaultQueryParams({
      keywords: 'Innsbruck HBF',
      latitude: '47.26331',
      longitude: '11.40098',
    }),
  );

  const payload = buildCompletePipelineHandoffPayload({
    targetItems: [item],
    reports: [],
    correlation,
    duplicates,
    timeline,
    reverseMatrixForActive: reverseMatrix,
    pivotQueriesForActive: pivots,
    analystNotes: 'Verify tram route and facade clock.',
  });

  assert.equal(payload.items.length, 1);
  assert.ok(payload.items[0].stage1InspectAndOcr.specializedTargets.length >= 2);
  assert.equal(payload.stage2BatchTimelineDuplicates.totalQueueCount, 1);
  assert.ok(payload.items[0].stage4And5ReverseAndSolar.reverseEngineCount >= 10);
  assert.ok(payload.items[0].stage4And5ReverseAndSolar.generatedQueryCount >= 10);
  assert.equal(payload.analystNotes, 'Verify tram route and facade clock.');

  const verdict = normalizeAutopilotHandoffResult(
    {
      executiveVerdict: 'Verified Innsbruck Hauptbahnhof forecourt consistent with EXIF GPS and solar angle.',
      authenticityRisk: 'LOW',
      stageCrossVerification: [
        {
          stageName: 'Stage 1: Inspect & OCR',
          alignment: 'corroborated',
          takeaway: 'NIKON Z 7_2 EXIF and INNSBRUCK HBF signage align.',
        },
        {
          stageName: 'Stage 5: Queries & Solar',
          alignment: 'corroborated',
          takeaway: 'Shadow direction matches 15:42 CET winter sun.',
        },
      ],
      geolocationHypotheses: [
        {
          rank: 1,
          placeName: 'Innsbruck Hauptbahnhof',
          country: 'Austria',
          regionOrCity: 'Innsbruck, Tyrol',
          confidence: 'High',
          latitude: 47.26331,
          longitude: 11.40098,
          evidence: 'EXIF GPS + facade signage + IVB tram.',
        },
      ],
      plateSignLogoLeads: ['INNSBRUCK HBF', 'TI-482-KL'],
      forensicAndAuthenticityVerdict: 'Uniform ELA and consistent shadow geometry.',
      chronolocationAndBatchVerdict: 'Single capture consistent with 15:42 CET winter daylight.',
      nextActionPivots: [
        { label: 'IVB Tram Stop Map', query: 'Innsbruck Hauptbahnhof Südtiroler Platz', target: 'maps' },
      ],
    },
    5,
    1,
  );

  assert.equal(verdict.authenticityRisk, 'Low');
  assert.equal(verdict.stageCountFed, 5);
  assert.equal(verdict.imageCount, 1);
  assert.equal(verdict.stageCrossVerification.length, 2);
  assert.equal(verdict.stageCrossVerification[0].alignment, 'corroborated');
  assert.equal(verdict.geolocationHypotheses[0].placeName, 'Innsbruck Hauptbahnhof');
});

test('aiProvider detects rate-limit/quota errors for Groq fallback, validates API keys, extracts JSON, and formats multimodal messages', () => {
  assert.equal(isApiKeyConfigured(undefined, 'MY_GROQ_API_KEY'), false);
  assert.equal(isApiKeyConfigured('MY_GROQ_API_KEY', 'MY_GROQ_API_KEY'), false);
  assert.equal(isApiKeyConfigured('MY_GEMINI_API_KEY', 'MY_GEMINI_API_KEY'), false);
  assert.equal(isApiKeyConfigured('test_valid_secret_key_value_123456', 'MY_GROQ_API_KEY'), true);

  assert.equal(shouldTriggerGroqFallback(new Error('429 RESOURCE_EXHAUSTED: Quota exceeded')), true);
  assert.equal(shouldTriggerGroqFallback(new Error('Gemini API rate limit reached')), true);
  assert.equal(shouldTriggerGroqFallback(new Error('503 Service Unavailable')), true);
  assert.equal(shouldTriggerGroqFallback(new Error('400 Invalid image mimeType')), false);

  const rawJson = extractJsonFromModelText('{"ok": true, "rank": 1}');
  assert.equal(rawJson.ok, true);
  const fencedJson = extractJsonFromModelText('Here is the analysis:\n```json\n{"place": "Innsbruck", "score": 95}\n```');
  assert.equal(fencedJson.place, 'Innsbruck');
  const proseWrapped = extractJsonFromModelText('Verdict follows: {"risk": "Low", "items": ["TI-482-KL"]} end.');
  assert.equal(proseWrapped.risk, 'Low');

  const messages = buildGroqChatMessages({
    systemInstruction: 'You are an OSINT analyst.',
    prompt: 'Analyze signage.',
    images: [{ data: 'AAAA', mimeType: 'image/jpeg' }],
    requireJson: true,
  });

  assert.equal(messages[0].role, 'system');
  assert.ok(typeof messages[0].content === 'string' && messages[0].content.includes('valid JSON'));
  const userContent = messages[1].content;
  assert.ok(Array.isArray(userContent));
  assert.equal(userContent.length, 2);
  assert.equal(userContent[0].type, 'image_url');
  if (userContent[0].type === 'image_url') {
    assert.equal(userContent[0].image_url.url, 'data:image/jpeg;base64,AAAA');
  }

  const chatMessages = buildGroqChatMessages({
    systemInstruction: 'Chat OSINT',
    prompt: 'Follow-up question',
    images: [{ data: 'BBBB', mimeType: 'image/png' }],
    history: [
      { role: 'user', text: 'Prior question' },
      { role: 'assistant', text: 'Prior answer' },
    ],
  });
  assert.equal(chatMessages.length, 6);
  assert.equal(chatMessages[chatMessages.length - 1].content, 'Follow-up question');
});

test('archiveExporter sanitizes filenames, collects GeoJSON/CSV map coordinates, generates standardized PDF, and builds AES-256 encrypted ZIP archives', async () => {
  assert.equal(sanitizeArchiveFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeArchiveFilename('..\\..\\evil/name with spaces?.jpg'), 'name_with_spaces_.jpg');
  assert.equal(sanitizeArchiveFilename('...'), 'evidence_case');

  const item = makeSyntheticEvidence('exp-1', 'innsbruck_station_case.jpg', {
    cameraMake: 'NIKON CORPORATION',
    cameraModel: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 15:42:18',
    offsetTimeOriginal: '+01:00',
    gps: { latitude: 47.26331, longitude: 11.40098 },
    ocrText: 'INNSBRUCK HBF · Plate TI-482-KL',
  });
  item.specializedOcr = normalizeSpecializedOcrResult(
    {},
    'Plate TI-482-KL\nInnsbruck HBF Bakery',
    'deterministic',
  );
  item.autopilotHandoff = normalizeAutopilotHandoffResult(
    {
      executiveVerdict: 'Verified Innsbruck Hauptbahnhof via EXIF GPS and signage.',
      authenticityRisk: 'Low',
      plateSignLogoLeads: ['INNSBRUCK HBF', 'TI-482-KL'],
      geolocationHypotheses: [
        {
          rank: 1,
          placeName: 'Innsbruck Hauptbahnhof',
          country: 'Austria',
          regionOrCity: 'Innsbruck',
          confidence: 'High',
          latitude: 47.26331,
          longitude: 11.40098,
          evidence: 'EXIF GPS + facade signage.',
        },
      ],
    },
    5,
    1,
  );
  item.autopilotHandoff.providerUsed = 'groq-fallback';
  item.autopilotHandoff.fallbackModel = 'meta-llama/llama-4-scout-17b-16e-instruct';

  const params = buildDefaultQueryParams({
    keywords: 'Innsbruck HBF',
    latitude: '47.26331',
    longitude: '11.40098',
    placeName: 'Innsbruck Hauptbahnhof, Austria',
  });
  const reverseMatrix = buildReverseSearchMatrix('', item.hashes.sha256, DEFAULT_REVERSE_OPTIONS);
  const pivots = generateAllPivotQueries(params);

  const coords = collectCaseCoordinates([item], params);
  assert.ok(coords.records.length >= 2);
  const parsedGeo = JSON.parse(coords.geoJson) as { type: string; features: unknown[] };
  assert.equal(parsedGeo.type, 'FeatureCollection');
  assert.equal(parsedGeo.features.length, coords.records.length);
  assert.ok(coords.csv.includes('47.263310'));
  assert.ok(coords.csv.includes('geohash'));

  const bundleInput = {
    activeEvidence: item,
    items: [item],
    scope: 'active' as const,
    params,
    reverseEngines: reverseMatrix,
    pivots,
    pivotStatuses: { 'rev-google-lens': 'lead' as const },
    notes: 'Analyst confirmed station clock tower and IVB tram line 1.',
  };

  const bundle = buildStandardizedCaseBundle(bundleInput);
  assert.ok(bundle.textFiles['investigation_notes.txt'].includes('IVB tram line 1'));
  assert.ok(bundle.textFiles['ocr_extractions.txt'].includes('TI-482-KL'));
  assert.ok(bundle.textFiles['map_coordinates.geojson'].includes('FeatureCollection'));

  const pdf = generateStandardizedPdfBlob(bundleInput);
  assert.ok(pdf.pageCount >= 1);
  assert.ok(pdf.fileName.endsWith('_osint_dossier.pdf'));
  const pdfHeader = new TextDecoder().decode(pdf.bytes.slice(0, 5));
  assert.equal(pdfHeader, '%PDF-', 'Generated PDF must start with valid %PDF- magic bytes');

  await assert.rejects(
    () => generateCaseZipBlob(bundleInput, { encryptAes256: true, password: '123' }),
    /at least 6 characters/,
  );

  const encryptedZip = await generateCaseZipBlob(bundleInput, {
    encryptAes256: true,
    password: 'StrongCasePassword2026!',
  });
  assert.equal(encryptedZip.encrypted, true);
  assert.ok(encryptedZip.fileCount >= 12);
  assert.ok(encryptedZip.fileNames.includes('dossier_report.pdf'));
  assert.ok(encryptedZip.fileNames.includes('map_coordinates.geojson'));
  assert.ok(encryptedZip.fileNames.includes('manifest.json'));
  const encBytes = new Uint8Array(await encryptedZip.blob.arrayBuffer());
  assert.equal(encBytes[0], 0x50); // 'P'
  assert.equal(encBytes[1], 0x4b); // 'K'
  assert.equal(encBytes[2], 0x03);
  assert.equal(encBytes[3], 0x04);

  const plainZip = await generateCaseZipBlob(bundleInput, { encryptAes256: false });
  assert.equal(plainZip.encrypted, false);
  assert.ok(plainZip.byteLength > 1000);
});

test('Groq SSE line parser and AutoPilot SSE event block parser handle live streaming frames cleanly', () => {
  // Groq SSE data line parsing
  assert.equal(parseGroqSseDataLine(''), null);
  assert.equal(parseGroqSseDataLine(': keep-alive'), null);
  assert.equal(parseGroqSseDataLine('data: [DONE]'), '[DONE]');
  assert.equal(
    parseGroqSseDataLine(
      'data: {"choices":[{"delta":{"content":"{\\"executiveVerdict\\":\\"Verified\\""}}]}',
    ),
    '{"executiveVerdict":"Verified"',
  );
  assert.equal(parseGroqSseDataLine('data: {malformed-json'), null);

  // AutoPilot SSE event block parsing
  const statusFrame = parseSseEventBlock(
    'event: status\ndata: {"phase":"gemini","provider":"gemini","message":"Streaming synthesis..."}',
  );
  assert.ok(statusFrame);
  assert.equal(statusFrame.event, 'status');
  assert.equal((statusFrame.data as { provider: string }).provider, 'gemini');

  const tokenFrame = parseSseEventBlock(
    'event: token\ndata: {"text":"Innsbruck HBF","provider":"groq-fallback"}',
  );
  assert.ok(tokenFrame);
  assert.equal(tokenFrame.event, 'token');
  assert.equal((tokenFrame.data as { text: string }).text, 'Innsbruck HBF');

  const errorFrame = parseSseEventBlock('event: error\ndata: {"error":"Upstream timeout"}');
  assert.ok(errorFrame);
  assert.equal(errorFrame.event, 'error');
  assert.equal((errorFrame.data as { error: string }).error, 'Upstream timeout');

  assert.equal(parseSseEventBlock('   '), null);

  // Groq dynamic model catalog ranking & filtering
  const ranked = selectGroqChatModelsFromCatalog([
    'whisper-large-v3-turbo',
    'playai-tts',
    'meta-llama/llama-guard-4-12b',
    'llama-3.1-8b-instant',
    'openai/gpt-oss-120b',
    'meta-llama/llama-4-scout-17b-16e-instruct',
  ]);
  assert.deepEqual(ranked, [
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'openai/gpt-oss-120b',
    'llama-3.1-8b-instant',
  ]);
});

test('extractBinarySignatures maps EXIF/APP1 offsets, magic bytes, and TIFF endianness from real JPEG bytes', () => {
  const minimalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
  const enriched = injectSampleMetadataIntoJpeg(minimalJpeg, {
    injectExif: true,
    make: 'NIKON CORPORATION',
    model: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 15:42:18',
    offsetTime: '+01:00',
    gps: { lat: 47.26331, lon: 11.40098 },
    iptcHeadline: 'Innsbruck Station',
    xmpCreatorTool: 'LensTrace Test',
  });
  const bytes = new Uint8Array(enriched);
  const parsed = parseImageMetadata(enriched, 'test_exif.jpg', 'image/jpeg');
  const sigs = extractBinarySignatures(bytes, parsed.binarySegments);

  assert.ok(sigs.length >= 4, `Expected >=4 signature rows, got ${sigs.length}`);
  const soi = sigs.find((s) => s.signatureHex.startsWith('FF D8'));
  assert.ok(soi, 'Must identify JPEG SOI FF D8 at offset 0');
  assert.equal(soi.offsetHex, '0x00000000');

  const app1Exif = sigs.find((s) => s.name.includes('APP1 (EXIF'));
  assert.ok(app1Exif, 'Must identify APP1 EXIF marker segment');
  assert.equal(app1Exif.offsetHex, '0x00000002');
  assert.ok(app1Exif.signatureHex.startsWith('FF E1'));
  assert.ok(
    app1Exif.significance.includes('45 78 69 66 00 00'),
    `Expected EXIF magic description, got: ${app1Exif.significance}`,
  );
  assert.ok(
    app1Exif.significance.includes('II (Intel Little-Endian TIFF)'),
    `Expected TIFF endianness detection, got: ${app1Exif.significance}`,
  );

  const iptc = sigs.find((s) => s.signatureHex.startsWith('FF ED'));
  assert.ok(iptc, 'Must identify APP13 IPTC FF ED signature');
});

test('wsTelemetry protocol parser, URL builder, ring buffer, and RTT latency stats behave deterministically', () => {
  assert.equal(
    buildDiagnosticsWsUrl({ protocol: 'http:', host: 'localhost:3000' }),
    'ws://localhost:3000/ws/diagnostics',
  );
  assert.equal(
    buildDiagnosticsWsUrl({ protocol: 'https:', host: 'lenstrace.app' }),
    'wss://lenstrace.app/ws/diagnostics',
  );

  const ring = pushRingBuffer(pushRingBuffer(['a', 'b'], 'c', 3), 'd', 3);
  assert.deepEqual(ring, ['b', 'c', 'd']);

  const stats = computeLatencyStats([10, 20, 14, 18]);
  assert.equal(stats.currentMs, 18);
  assert.equal(stats.minMs, 10);
  assert.equal(stats.maxMs, 20);
  assert.equal(stats.avgMs, 16);
  assert.equal(stats.jitterMs, 7);

  assert.equal(formatUptime(125), '02m 05s');
  assert.equal(formatUptime(3720), '1h 02m');

  const pong = parseServerWsMessage(
    JSON.stringify({
      type: 'pong',
      seq: 3,
      clientTs: 1000,
      serverTs: 1012,
      uptimeSec: 42,
      memoryMb: 84.5,
      activeSockets: 1,
      activeThreads: 2,
      serverThreads: 1,
      clientThreads: 1,
    }),
  );
  assert.ok(pong && pong.type === 'pong');
  assert.equal(pong.activeThreads, 2);
  assert.equal(parseServerWsMessage('{bad-json'), null);
  assert.equal(parseServerWsMessage('{"type":"unknown"}'), null);
});

test('PDF dossier, HTML launchpad, Markdown report, and ZIP archive embed source preview images', async () => {
  // Minimal valid 1x1 JPEG bytes
  const tinyJpegB64 =
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const rawBytes = new Uint8Array(Buffer.from(tinyJpegB64, 'base64'));
  const ev: EvidenceItem = {
    id: 'preview-ev-1',
    name: 'innsbruck_preview_test.jpg',
    sourceType: 'file',
    remoteUrl: '',
    objectUrl: '',
    width: 1200,
    height: 896,
    byteLength: rawBytes.byteLength,
    mimeType: 'image/jpeg',
    loadedAt: '2026-12-14T08:00:00.000Z',
    rawBytes,
    metadata: parseImageMetadata(rawBytes.buffer, 'innsbruck_preview_test.jpg', 'image/jpeg'),
    hashes: {
      sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      sha1: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      md5: 'cccccccccccccccccccccccccccccccc',
    },
    filenameHeuristic: analyzeFilenameOrigin('innsbruck_preview_test.jpg'),
    findings: [],
  };

  const previews = await prepareEvidencePreviews([ev]);
  assert.ok(previews[ev.id], 'prepareEvidencePreviews should produce preview from JPEG rawBytes');
  assert.equal(previews[ev.id].format, 'JPEG');
  assert.equal(previews[ev.id].fileName, 'innsbruck_preview_test_preview.jpg');

  const input = {
    activeEvidence: ev,
    items: [ev],
    scope: 'active' as const,
    params: buildDefaultQueryParams({ placeName: 'Innsbruck' }),
    reverseEngines: [],
    pivots: [],
    pivotStatuses: {},
    notes: 'Preview verification test.',
    previewImages: previews,
  };

  const bundle = buildStandardizedCaseBundle(input);
  assert.ok(
    bundle.textFiles['dossier_report.md'].includes('previews/innsbruck_preview_test_preview.jpg'),
    'Markdown dossier should reference the bundled source preview image',
  );
  assert.ok(
    bundle.textFiles['launchpad.html'].includes('data:image/jpeg;base64,'),
    'HTML launchpad should embed inline source preview image',
  );

  const pdf = generateStandardizedPdfBlob(input);
  const pdfLatin1 = Buffer.from(pdf.bytes).toString('latin1');
  assert.ok(pdfLatin1.startsWith('%PDF-'));
  assert.ok(
    pdfLatin1.includes('/Subtype /Image'),
    'Standardized PDF must embed an actual Image XObject for the source preview',
  );

  const zip = await generateCaseZipBlob(input, { encryptAes256: false });
  assert.ok(
    zip.fileNames.includes('previews/innsbruck_preview_test_preview.jpg'),
    `ZIP should contain source preview file, got: ${zip.fileNames.join(', ')}`,
  );
  assert.ok(
    zip.fileNames.includes('source_evidence/innsbruck_preview_test.jpg'),
    `ZIP should contain original source evidence file, got: ${zip.fileNames.join(', ')}`,
  );
});

test('ELA color-coded tamper probability mask classifies pixels accurately against adjustable thresholds', () => {
  // 4 pixels: diff=2 (Low), diff=10 (Moderate), diff=18 (Elevated), diff=34 (Critical)
  const orig = new Uint8ClampedArray([
    100, 100, 100, 255,
    100, 100, 100, 255,
    100, 100, 100, 255,
    100, 100, 100, 255,
  ]);
  const recomp = new Uint8ClampedArray([
    98, 98, 98, 255,
    90, 90, 90, 255,
    82, 82, 82, 255,
    66, 66, 66, 255,
  ]);

  const masked = computeElaTamperMaskPixels(orig, recomp, {
    scale: 18,
    thresholdLow: 8,
    thresholdHigh: 24,
    maskMode: 'probability-mask',
    overlayOpacity: 0.8,
  });

  assert.equal(masked.analysis.lowPct, 25);
  assert.equal(masked.analysis.moderatePct, 25);
  assert.equal(masked.analysis.elevatedPct, 25);
  assert.equal(masked.analysis.criticalPct, 25);
  assert.ok(masked.analysis.overallTamperScore >= 65);
  assert.equal(masked.analysis.verdict, 'High Tamper Probability');
  // Critical pixel (index 3) should be crimson/magenta dominant (R >> G)
  assert.ok(masked.pixels[12] >= 220 && masked.pixels[13] <= 40);

  // Raising thresholdLow & thresholdHigh shifts classification cleanly
  const relaxed = computeElaTamperMaskPixels(orig, recomp, {
    scale: 18,
    thresholdLow: 20,
    thresholdHigh: 40,
    maskMode: 'overlay',
    overlayOpacity: 0.75,
  });
  assert.equal(relaxed.analysis.lowPct, 75);
  assert.equal(relaxed.analysis.criticalPct, 0);
  assert.ok(relaxed.analysis.overallTamperScore < masked.analysis.overallTamperScore);
});

test('AI Image Detector local forensic engine, pixel metrics, and deep response normalizer work end-to-end', () => {
  // Build a smooth low-noise 16x16 synthetic pixel block
  const w = 16;
  const h = 16;
  const smooth = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    smooth[i * 4] = 128;
    smooth[i * 4 + 1] = 128;
    smooth[i * 4 + 2] = 128;
    smooth[i * 4 + 3] = 255;
  }
  const metrics = computeLocalPixelMetrics(smooth, w, h, smooth);
  assert.equal(metrics.noiseMean, 0);
  assert.equal(metrics.sampleWidth, 16);

  // Build synthetic evidence with C2PA + Nikon Z 7_2 claiming 1200x896 (4:3 mismatch) + AutoPilot GPS
  const mockEv: EvidenceItem = {
    id: 'ai-det-1',
    name: 'DSC_4821_innsbruck_hbf.jpg',
    sourceType: 'sample',
    remoteUrl: '',
    objectUrl: 'blob:test-ai',
    width: 1200,
    height: 896,
    byteLength: 50000,
    mimeType: 'image/jpeg',
    loadedAt: '2026-12-14T00:00:00Z',
    metadata: {
      entries: [{ group: 'EXIF', tag: 'Model', value: 'NIKON Z 7_2' }],
      structure: {
        format: 'JPEG',
        mimeType: 'image/jpeg',
        byteLength: 50000,
        width: 1200,
        height: 896,
        hasExif: true,
        hasXmp: false,
        hasIptc: false,
        hasIcc: false,
        hasC2pa: true,
        trailingBytes: 0,
        dqtTables: 2,
        comments: [],
        segments: [],
      },
      cameraMake: 'NIKON CORPORATION',
      cameraModel: 'NIKON Z 7_2',
      software: 'Adobe Firefly',
      gps: null,
      keywords: [],
      printableStrings: [],
      hexPreview: [],
      binarySegments: [],
    },
    hashes: { sha256: 'abc', sha1: 'def', md5: 'ghi' },
    filenameHeuristic: {
      likelyOrigin: 'Dedicated DSLR',
      confidence: 'High',
      notes: 'test',
    },
    findings: [],
    autopilotHandoff: {
      executiveVerdict: 'Synthetic scene',
      authenticityRisk: 'Elevated',
      forensicAndAuthenticityVerdict: 'C2PA + mismatched clocks',
      chronolocationAndBatchVerdict: 'Single image',
      plateSignLogoLeads: [],
      geolocationHypotheses: [
        {
          rank: 1,
          placeName: 'Innsbruck HBF',
          regionOrCity: 'Innsbruck',
          country: 'Austria',
          confidence: 'High',
          latitude: 47.26331,
          longitude: 11.40098,
          evidence: 'Signage match',
        },
      ],
      stageCrossVerification: [],
      nextActionPivots: [],
      stageCountFed: 5,
      imageCount: 1,
      synthesizedAt: '2026-12-14T00:00:00Z',
    },
  };

  const localReport = evaluateLocalAiDetection(mockEv, metrics);
  assert.ok(localReport.syntheticProbabilityPct >= 66);
  assert.equal(localReport.verdict, 'Likely AI-Generated');
  assert.ok(localReport.signals.some((s) => s.id === 'sig-c2pa-ai' && s.status === 'synthetic'));
  assert.ok(localReport.signals.some((s) => s.id === 'sig-aspect-camera' && s.status === 'synthetic'));

  // Confirm extractBatchGeoPoints pulls AutoPilot GPS coordinates even when EXIF GPS is null
  const geoPoints = extractBatchGeoPoints([mockEv], true);
  assert.equal(geoPoints.length, 1);
  assert.equal(geoPoints[0].source, 'ai-estimate');
  assert.ok(Math.abs(geoPoints[0].latitude - 47.26331) < 1e-4);

  // Confirm deep response normalizer clamps percentages & sanitizes artifacts
  const deep = normalizeDeepAiDetectorResult(
    {
      aiProbabilityPct: 145,
      verdict: 'Likely AI-Generated',
      suspectedGeneratorFamily: 'Diffusion Model',
      confidence: 'High',
      summary: 'Mismatched clock dials and impossible catenary geometry.',
      visualArtifacts: [
        {
          category: 'Typography & Clocks',
          region: 'Central clock tower',
          finding: 'Digital and analog displays disagree.',
          severity: 'high',
        },
      ],
      authenticityIndicators: [],
      recommendedVerificationSteps: ['Verify C2PA signature'],
    },
    'gemini-4-hydrogen',
    'gemini',
  );
  assert.equal(deep.aiProbabilityPct, 100);
  assert.equal(deep.verdict, 'Likely AI-Generated');
  assert.equal(deep.visualArtifacts.length, 1);
});

test('raw EXIF metadata dictionary CSV exporter formats RFC 4180 CSV with quoting and sanitized filenames', () => {
  const sampleEv: EvidenceItem = {
    id: 'csv-1',
    name: 'DSC 4821 (Innsbruck).jpg',
    sourceType: 'file',
    remoteUrl: '',
    objectUrl: 'blob:csv-1',
    width: 1200,
    height: 896,
    byteLength: 102400,
    mimeType: 'image/jpeg',
    loadedAt: '2026-12-14T00:00:00Z',
    metadata: {
      entries: [
        {
          group: 'EXIF',
          tag: 'Make',
          value: 'NIKON CORPORATION',
          osintRelevance: 'Camera hardware vendor',
        },
        {
          group: 'XMP',
          tag: 'Description',
          value: 'Station plaza, "Nordkette" view\nLine 2',
          osintRelevance: 'Comma, quote & newline test',
        },
        {
          group: 'GPS',
          tag: 'GPSPosition',
          value: '47.263311, 11.400981',
        },
      ],
      structure: {
        format: 'JPEG',
        mimeType: 'image/jpeg',
        byteLength: 102400,
        width: 1200,
        height: 896,
        hasExif: true,
        hasXmp: true,
        hasIptc: false,
        hasIcc: false,
        hasC2pa: false,
        trailingBytes: 0,
        dqtTables: 2,
        comments: [],
        segments: [],
      },
      gps: null,
      keywords: [],
      printableStrings: [],
      hexPreview: [],
      binarySegments: [],
    },
    hashes: { sha256: 'deadbeef1234', sha1: '1111', md5: '2222' },
    filenameHeuristic: { likelyOrigin: 'Dedicated DSLR', confidence: 'High', notes: '' },
    findings: [],
  };

  assert.equal(
    buildExifDictionaryFilename('DSC 4821 (Innsbruck).jpg', 'raw'),
    'DSC_4821_Innsbruck_raw_exif_metadata.csv',
  );
  assert.equal(
    buildExifDictionaryFilename('DSC 4821 (Innsbruck).jpg', 'filtered'),
    'DSC_4821_Innsbruck_filtered_exif_metadata.csv',
  );

  const exported = buildRawExifMetadataCsv(sampleEv);
  assert.equal(exported.rowCount, 3);
  assert.equal(exported.fileName, 'DSC_4821_Innsbruck_raw_exif_metadata.csv');
  assert.ok(exported.csv.startsWith('\uFEFFFileName,SHA256,Format,Dimensions,Group,Tag,Value,OSINTRelevance\r\n'));
  // Escapes internal quotes, commas, and newlines properly
  assert.ok(exported.csv.includes('"Station plaza, ""Nordkette"" view\nLine 2"'));
  assert.ok(exported.csv.includes('"Comma, quote & newline test"'));
  assert.ok(exported.csv.includes('"47.263311, 11.400981"'));

  // Filtered subset export works cleanly
  const filtered = buildRawExifMetadataCsv(sampleEv, {
    entries: sampleEv.metadata.entries.filter((e) => e.group === 'GPS'),
    suffix: 'filtered',
  });
  assert.equal(filtered.rowCount, 1);
  assert.equal(filtered.fileName, 'DSC_4821_Innsbruck_filtered_exif_metadata.csv');
  assert.ok(!filtered.csv.includes('NIKON CORPORATION'));
  assert.ok(filtered.csv.includes('GPSPosition'));

  // Multi-photo batch EXIF CSV export combines entries cleanly
  const secondEv: EvidenceItem = {
    ...sampleEv,
    id: 'csv-2',
    name: 'IMG_7392.jpg',
    metadata: {
      ...sampleEv.metadata,
      entries: [{ group: 'EXIF', tag: 'Model', value: 'iPhone 15 Pro' }],
    },
  };
  const batchCsv = buildBatchRawExifMetadataCsv([sampleEv, secondEv]);
  assert.equal(batchCsv.rowCount, 4);
  assert.equal(batchCsv.fileName, 'lenstrace_batch_2_raw_exif_metadata.csv');
  assert.ok(batchCsv.csv.includes('NIKON CORPORATION'));
  assert.ok(batchCsv.csv.includes('iPhone 15 Pro'));
});

test('codeScanner classifies QR/barcode/microtext payloads, extracts binary microtext, and builds OSINT pivots', () => {
  assert.equal(classifyDecodedPayload('https://innsbruck.example.org/tram?id=1').payloadType, 'url');
  assert.equal(classifyDecodedPayload('WIFI:T:WPA;S:StationGuest;P:pass123;;').payloadType, 'wifi');
  assert.equal(classifyDecodedPayload('geo:47.2633,11.4009').payloadType, 'geo');
  assert.equal(classifyDecodedPayload('4006381333931').payloadType, 'gs1_gtin');
  assert.equal(classifyDecodedPayload('SN-884920-AT').payloadType, 'serial');

  const ev = makeSyntheticEvidence('code-1', 'DSC_4821.jpg', {
    cameraMake: 'NIKON',
    cameraModel: 'Z 7_2',
  });
  ev.metadata.structure.comments = ['Watermark: Editorial Archive Tyrol 2025'];
  ev.metadata.printableStrings = ['https://archive.tyrol.example/ref/4821', 'contact@tyrol-press.at'];
  ev.metadata.entries.push({ group: 'EXIF', tag: 'Copyright', value: 'Editorial Archive Tyrol 2025' });

  const micro = extractHiddenMicrotextCandidates(ev);
  assert.ok(micro.some((m) => m.rawValue.includes('https://archive.tyrol.example/ref/4821')));
  assert.ok(micro.some((m) => m.rawValue.includes('contact@tyrol-press.at')));

  const urlItem = micro.find((m) => m.payloadType === 'url')!;
  const pivots = buildCodeOsintPivots(urlItem);
  assert.ok(pivots.some((p) => p.label === 'URLScan.io'));
  assert.ok(pivots.some((p) => p.label === 'Wayback Archive'));

  const normalized = normalizeDeepCodeScanResult(
    {
      summary: 'Decoded 1 QR code',
      items: [
        {
          kind: 'qr',
          format: 'QR Code',
          rawValue: 'https://archive.tyrol.example/ref/4821',
          regionHint: 'Bottom right poster',
          confidence: 'High',
          box: { x: 0.7, y: 0.7, width: 0.15, height: 0.15 },
        },
      ],
    },
    'gemini',
  );
  assert.equal(normalized.items.length, 1);
  assert.equal(normalized.items[0].kind, 'qr');
  const merged = mergeCodeScanItems(micro, normalized.items);
  assert.equal(merged[0].kind, 'qr', 'QR items should sort ahead of microtext');
});

test('pivotGraph links shared cameras, GPS clusters, entities, codes, and builds WhatsMyName/Sherlock handle pivots', () => {
  const p1 = makeSyntheticEvidence('pg-1', 'DSC_4821.jpg', {
    cameraMake: 'NIKON',
    cameraModel: 'Z 7_2',
    gps: { latitude: 47.2633, longitude: 11.4009 },
  });
  p1.metadata.artist = 'L. Bergmann';
  p1.metadata.city = 'Innsbruck';
  p1.metadata.country = 'Austria';
  p1.codeScan = {
    items: [
      {
        id: 'qr-1',
        kind: 'qr',
        format: 'QR Code',
        rawValue: 'https://ivb.at/line1',
        payloadType: 'url',
        payloadSummary: 'Web URL (ivb.at)',
        regionHint: 'Shelter poster',
        confidence: 'High',
        source: 'local-jsqr',
      },
    ],
    summary: '1 QR',
    usedVisionAi: false,
    scannedAt: '2026-12-14T00:00:00Z',
  };

  const p2 = makeSyntheticEvidence('pg-2', 'DSC_4822.jpg', {
    cameraMake: 'NIKON',
    cameraModel: 'Z 7_2',
    gps: { latitude: 47.2635, longitude: 11.4011 },
  });
  p2.metadata.artist = 'L. Bergmann';
  p2.metadata.city = 'Innsbruck';
  p2.metadata.country = 'Austria';

  const graph = buildBatchPivotGraph([p1, p2]);
  assert.equal(graph.stats.photoCount, 2);
  assert.ok(graph.stats.sharedHubCount >= 2, 'Shared camera, GPS cluster, and artist should form shared hubs');
  assert.ok(graph.nodes.some((n) => n.type === 'code' && n.label.includes('ivb.at')));
  assert.ok(graph.edges.length >= 6);

  const handles = extractInvestigativeHandles([p1, p2]);
  assert.ok(handles.some((h) => h.handle === 'L. Bergmann'));
  const links = buildHandleLookupLinks('@osint_researcher');
  assert.ok(links.some((l) => l.platform === 'GitHub' && l.url.includes('github.com/osint_researcher')));
  assert.ok(links.some((l) => l.platform === 'WhatsMyName Web'));
});

test('dorkArchive generates operator dorks, Wayback/Archive.today snapshot links, and detects First-Seen predating anomalies', () => {
  const ev = makeSyntheticEvidence('dk-1', 'DSC_4821_innsbruck.jpg', {
    cameraMake: 'NIKON',
    cameraModel: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 15:42:18',
  });
  ev.metadata.city = 'Innsbruck';
  ev.metadata.country = 'Austria';
  ev.metadata.artist = 'L. Bergmann';
  ev.remoteUrl = 'https://news.example.org/story/innsbruck-hbf.jpg';

  const dorks = generateAutoDorksFromEvidence(
    ev,
    { siteFilter: 'orf.at', fileType: 'pdf', intitle: 'Hauptbahnhof', excludeTerms: 'pinterest' },
    'INNSBRUCK HBF',
  );
  assert.ok(dorks.length >= 4);
  assert.ok(dorks[0].query.includes('"INNSBRUCK HBF"'));
  assert.ok(dorks[0].query.includes('site:orf.at'));
  assert.ok(dorks[0].query.includes('filetype:pdf'));
  assert.ok(dorks[0].query.includes('-pinterest'));

  const urls = extractDiscoverableUrls(ev, [ev]);
  assert.equal(urls.length, 1);
  assert.ok(urls[0].waybackCalendarUrl.includes('web.archive.org/web/*/'));
  assert.ok(urls[0].archiveTodayUrl.includes('archive.today/'));

  const manualLink = buildArchiveSnapshotLinks('example.com/evidence', 'Manual');
  assert.equal(manualLink?.url, 'https://example.com/evidence');

  const template = buildFirstSeenTimelineTemplate(ev);
  assert.equal(template.length, 4);
  template[0].observedDate = '2024-06-10'; // Earlier than EXIF 2025-11-14!
  const evalAnomaly = evaluateFirstSeenContradiction(ev.metadata.dateTimeOriginal, template);
  assert.equal(evalAnomaly.status, 'predates-exif-anomaly');
  assert.equal(evalAnomaly.earliestWebDate, '2024-06-10');

  template[0].observedDate = '2025-11-18'; // After EXIF
  const evalOk = evaluateFirstSeenContradiction(ev.metadata.dateTimeOriginal, template);
  assert.equal(evalOk.status, 'consistent');
});

test('shadowProtractor computes solar elevation, true shadow bearing, sun azimuth, and historical geo pivots', () => {
  // Base at (0.5, 0.7), object top straight up at (0.5, 0.5) => height = 0.2
  // Shadow tip straight right at (0.7, 0.7) with aspect=1 => shadowLen = 0.2 => elevation = 45°, imageAngle = 90°
  const metrics = computeShadowVectorMetrics({
    basePt: { x: 0.5, y: 0.7 },
    topPt: { x: 0.5, y: 0.5 },
    tipPt: { x: 0.7, y: 0.7 },
    northUpBearingDeg: 15,
    imageAspect: 1,
  });
  assert.equal(metrics.impliedElevationDeg, 45);
  assert.equal(metrics.imageAngleDeg, 90);
  assert.equal(metrics.trueShadowBearingDeg, 105);
  assert.equal(metrics.impliedSunAzimuthDeg, 285);

  const geoPivots = buildHistoricalGeoPivotLinks(47.26331, 11.40098, '2025-11-14', 'Innsbruck');
  assert.ok(geoPivots.some((p) => p.id === 'google-earth' && p.url.includes('earth.google.com')));
  assert.ok(geoPivots.some((p) => p.id === 'mapillary' && p.url.includes('mapillary.com')));
  assert.ok(geoPivots.some((p) => p.id === 'openrailwaymap' && p.url.includes('openrailwaymap.org')));
  assert.ok(geoPivots.some((p) => p.id === 'sentinel-hub' && p.url.includes('sentinel-hub.com')));
});

test('hashMatrix computes N×N SHA-256 & MD5 exact matches, perceptual Hamming distance, and RFC 4180 CSV export', () => {
  const a = makeSyntheticEvidence('hm-1', 'orig_station.jpg', {
    sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    dHash: '0123456789abcdef',
  });
  a.hashes.md5 = '11111111111111111111111111111111';
  a.byteLength = 50000;

  const b = makeSyntheticEvidence('hm-2', 'exact_copy.jpg', {
    sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    dHash: '0123456789abcdef',
  });
  b.hashes.md5 = '11111111111111111111111111111111';
  b.byteLength = 50000;

  const c = makeSyntheticEvidence('hm-3', 'recompressed_whatsapp.jpg', {
    sha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    dHash: '0123456789abcdec', // 2 bits different
  });
  c.hashes.md5 = '22222222222222222222222222222222';
  c.byteLength = 21000;

  const d = makeSyntheticEvidence('hm-4', 'unrelated_harbor.jpg', {
    sha256: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    dHash: 'fedcba9876543210',
  });
  d.hashes.md5 = '33333333333333333333333333333333';
  d.hashes.aHash = 'ffffffffffffffff';

  const matrix = buildCryptoHashMatrix([a, b, c, d], 10);
  assert.equal(matrix.items.length, 4);
  assert.equal(matrix.exactSha256Pairs, 1);
  assert.equal(matrix.exactMd5Pairs, 1);
  assert.equal(matrix.uniqueSha256Count, 3);
  assert.equal(matrix.uniqueMd5Count, 3);
  assert.equal(matrix.cells[0][1].relation, 'exact-crypto');
  assert.equal(matrix.cells[0][1].sha256Match, true);
  assert.equal(matrix.cells[0][1].md5Match, true);
  assert.equal(matrix.cells[0][2].relation, 'perceptual-near');
  assert.equal(matrix.cells[0][2].dHashDistance, 2);
  assert.equal(matrix.cells[0][3].relation, 'distinct');

  const csv = exportHashMatrixCsv(matrix);
  assert.ok(csv.includes('SHA-256,MD5,SHA-1'));
  assert.ok(csv.includes('orig_station.jpg'));
  assert.ok(csv.includes('11111111111111111111111111111111'));
});

test('plateAndIntel validates multi-country license plates, generates lookup pivots, and normalizes Vision AI Face & Object intel', () => {
  const dePlate = validateLicensePlateFormat('M-AB 1234');
  assert.ok(dePlate.matches.some((m) => m.countryCode === 'DE' && m.regionHint.includes('Munich')));
  assert.ok(dePlate.pivots.some((p) => p.platform === 'PlatesMania' && p.url.includes('MAB1234')));

  const atPlate = validateLicensePlateFormat('IL-482-KT');
  assert.ok(atPlate.matches.some((m) => m.countryCode === 'AT' && m.regionHint.includes('Innsbruck-Land')));

  const ukPlate = validateLicensePlateFormat('AB12 CDE');
  assert.ok(ukPlate.matches.some((m) => m.countryCode === 'UK'));

  const trPlate = validateLicensePlateFormat('34 ABC 123');
  assert.ok(trPlate.matches.some((m) => m.countryCode === 'TR'));

  const normalized = normalizeFaceObjectIntelResult(
    {
      summary: 'Two pedestrians near a red transit tram and historicist station facade.',
      facesAndPeople: [
        {
          label: 'Foreground Commuter',
          approximateAgeRange: '30-40',
          clothingAndAccessories: 'Navy winter parka, knit beanie, black backpack',
          distinguishingClues: 'Carrying reflective satchel',
          clusterHint: 'Subject-A',
          box: { x: 0.4, y: 0.5, width: 0.9, height: 0.2 },
        },
      ],
      vehicles: [
        {
          makeModel: 'Bombardier Flexity Tram',
          color: 'Red / White',
          bodyType: 'Articulated Tram',
          plateText: 'Line 1',
          regionHint: 'Innsbruck IVB',
          confidence: 'HIGH',
        },
      ],
      brandsAndLogos: [
        {
          name: 'ÖBB / IVB',
          category: 'Transit / Fleet',
          context: 'Platform signage',
          confidence: 'Medium',
        },
      ],
      architectureStyle: {
        styleName: 'Central European Neo-Baroque / Historicist',
        likelyRegions: ['Austria', 'Bavaria'],
        periodEstimate: 'Late 19th Century',
        keyFeatures: ['Arched stone windows', 'Copper dome'],
      },
    },
    'gemini',
  );

  assert.equal(normalized.facesAndPeople.length, 1);
  assert.ok((normalized.facesAndPeople[0].box?.x ?? 0) + (normalized.facesAndPeople[0].box?.width ?? 0) <= 1.001);
  assert.equal(normalized.vehicles[0].confidence, 'High');
  assert.equal(normalized.brandsAndLogos[0].category, 'Transit / Fleet');
  assert.equal(normalized.architectureStyle.likelyRegions.length, 2);

  const facePivots = buildFaceOsintPivots('navy winter parka');
  assert.ok(facePivots.some((p) => p.name.includes('PimEyes')));
  assert.ok(facePivots.some((p) => p.name.includes('FaceCheck')));
});

test('socialGraph builds multi-platform social reverse links, possible source accounts, SunCalc synced URL, and historical weather cross-checks', () => {
  const ev = makeSyntheticEvidence('sg-1', 'DSC_4821_innsbruck_hbf.jpg', {
    gps: { latitude: 47.26331, longitude: 11.40098 },
    ocrText: 'INNSBRUCK HBF @tyrol_press',
  });
  ev.metadata.artist = 'L. Bergmann';
  ev.metadata.copyright = 'Editorial Archive Tyrol 2025';
  ev.metadata.city = 'Innsbruck';
  ev.remoteUrl = 'https://news.example.at/photos/innsbruck.jpg';

  const platforms = buildSocialReversePlatforms(ev);
  const names = platforms.map((p) => p.platform);
  assert.ok(names.includes('X / Twitter'));
  assert.ok(names.includes('Reddit'));
  assert.ok(names.includes('Telegram (TGStat)'));
  assert.ok(names.includes('VK (VKontakte)'));
  assert.ok(names.includes('Instagram'));
  assert.ok(names.includes('Facebook'));
  assert.ok(names.includes('TikTok'));
  assert.ok(names.includes('4chan / 4plebs Archive'));
  assert.ok(names.includes('Discord (Public Index)'));

  const accounts = extractPossibleSourceAccounts(ev, [ev]);
  assert.ok(accounts.some((a) => a.signalType === 'EXIF Artist' && a.handleOrName === 'L. Bergmann'));
  assert.ok(accounts.some((a) => a.signalType === 'OCR @Handle' && a.handleOrName === '@tyrol_press'));
  assert.ok(accounts.some((a) => a.signalType === 'Domain Owner' && a.handleOrName === 'news.example.at'));

  const sunUrl = buildSyncedSunCalcUrl({
    lat: 47.263311,
    lon: 11.400981,
    utcDateStr: '2025-06-21',
    timeHHMM: '14:30',
    poleHeightM: 10,
  });
  assert.equal(sunUrl, 'https://www.suncalc.org/#/47.26331,11.40098,17/2025.06.21/14:30/10.0/3');

  const weatherLinks = buildWeatherCrossCheckLinks(47.263311, 11.400981, '2025-06-21');
  assert.ok(weatherLinks.some((w) => w.id === 'weather-open-meteo' && w.url.includes('2025-06-21')));
  assert.ok(weatherLinks.some((w) => w.id === 'weather-timeanddate'));
});












