export type ThemeId = 'light' | 'obsidian' | 'paper';

export type InvestigationTab = 'autopilot';

export type AutopilotStageKey =
  | 'inspect'
  | 'batch'
  | 'forensics'
  | 'reverse'
  | 'queries'
  | 'ai_handoff';

export type EntityType =
  | 'person'
  | 'organization'
  | 'location'
  | 'address'
  | 'identifier'
  | 'date'
  | 'contact'
  | 'signage'
  | 'url'
  | 'vehicle_or_vessel'
  | 'other';

export interface ExtractedOsintEntity {
  type: EntityType;
  value: string;
  context: string;
}

export interface OcrExtractionResult {
  fullText: string;
  languages: string[];
  entities: ExtractedOsintEntity[];
  suggestedKeywords: string;
  suggestedExactPhrases: string[];
  suggestedPlace: string;
  visualClues: string[];
  source: 'vision-ai' | 'manual';
  extractedAt: string;
}

export interface AiGeolocationHypothesis {
  rank: number;
  placeName: string;
  country: string;
  regionOrCity: string;
  confidence: 'High' | 'Medium' | 'Low';
  latitude?: number | null;
  longitude?: number | null;
  evidence: string;
}

export interface AiVisualClue {
  category:
    | 'Architecture & Infrastructure'
    | 'Signage & Language'
    | 'Transit & Vehicles'
    | 'Flora, Climate & Terrain'
    | 'Chronolocation & Shadows'
    | 'Logos, Uniforms & Objects'
    | 'Other';
  observation: string;
  osintSignificance: string;
}

export interface AiTamperingAssessment {
  riskLevel: 'Low' | 'Moderate' | 'Elevated';
  summary: string;
  anomalies: string[];
  syntheticLikelihoodNote: string;
}

export interface AiOsintAnalysisResult {
  executiveSummary: string;
  geolocationHypotheses: AiGeolocationHypothesis[];
  visualClues: AiVisualClue[];
  chronolocationEstimate: string;
  tamperingAssessment: AiTamperingAssessment;
  recommendedPivots: Array<{
    label: string;
    query: string;
    target: 'search' | 'maps' | 'social';
  }>;
  usedRoiCrop?: boolean;
  analyzedAt: string;
}

export interface AiGroundingSource {
  type: 'web' | 'maps';
  title: string;
  uri: string;
  snippet?: string;
}

export interface AiGroundedVerificationResult {
  mode: 'web' | 'maps';
  question: string;
  answer: string;
  sources: AiGroundingSource[];
  searchQueries: string[];
  verifiedAt: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: AiGroundingSource[];
  timestamp: string;
}

export interface TimezonePreset {
  id: string;
  label: string;
  offsetMinutes: number;
}

export interface TimelineOverride {
  assumedOffsetMinutes?: number;
  clockSkewMinutes?: number;
  manualIsoTimestamp?: string;
}

export interface NormalizedTimelineEvent {
  evidenceId: string;
  fileName: string;
  cameraLabel: string;
  timestampSource: string;
  rawTimestamp: string;
  sourceOffsetMinutes: number;
  offsetConfidence: 'EXIF Offset' | 'Analyst Override' | 'Assumed UTC';
  clockSkewMinutes: number;
  normalizedUtcMs: number | null;
  normalizedUtcLabel: string;
  targetZoneLabel: string;
  rawHourFloat: number | null;
  targetHourFloat: number | null;
  deltaFromPrevMs: number | null;
  deltaFromPrevLabel: string | null;
  distanceFromPrevKm: number | null;
  impliedSpeedKmh: number | null;
  hasGps: boolean;
  gps: GpsData | null;
}

export interface MetadataCluster {
  id: string;
  dimension:
    | 'Camera Model'
    | 'Software / Editor'
    | 'Author / Copyright'
    | 'Platform Origin'
    | 'Timezone Offset';
  label: string;
  evidenceIds: string[];
}

export interface CorrelationLink {
  id: string;
  type: 'exact-duplicate' | 'visual-similarity' | 'geographic-proximity' | 'shared-text';
  severity: FindingSeverity;
  evidenceAId: string;
  evidenceBId: string;
  title: string;
  detail: string;
}

export interface BatchCorrelationReport {
  totalItems: number;
  exifPresentCount: number;
  gpsPresentCount: number;
  ocrExtractedCount: number;
  clusters: MetadataCluster[];
  links: CorrelationLink[];
}

export type FindingSeverity = 'high' | 'medium' | 'info';

export interface ForensicFinding {
  id: string;
  severity: FindingSeverity;
  category: 'Geolocation' | 'Metadata' | 'Tampering' | 'Platform' | 'AI / C2PA' | 'Steganography';
  title: string;
  detail: string;
}

export interface GpsData {
  latitude: number;
  longitude: number;
  altitude?: number;
  altitudeRef?: 'Above Sea Level' | 'Below Sea Level';
  imgDirection?: number;
  imgDirectionRef?: 'True North' | 'Magnetic North';
  timestamp?: string;
  datestamp?: string;
}

export interface MetadataEntry {
  group: 'File' | 'EXIF' | 'Camera' | 'GPS' | 'XMP' | 'IPTC' | 'PNG' | 'WebP' | 'Structure';
  tag: string;
  value: string;
  raw?: string;
  osintRelevance?: string;
}

export interface ImageStructureInfo {
  format: 'JPEG' | 'PNG' | 'WEBP' | 'GIF' | 'BMP' | 'TIFF' | 'UNKNOWN';
  mimeType: string;
  byteLength: number;
  width?: number;
  height?: number;
  segments: string[];
  dqtTables: number;
  hasExif: boolean;
  hasXmp: boolean;
  hasIptc: boolean;
  hasIcc: boolean;
  hasC2pa: boolean;
  trailingBytes: number;
  comments: string[];
}

export interface BinarySegment {
  id: string;
  marker: string;
  name: string;
  category: 'container' | 'exif' | 'xmp' | 'iptc' | 'thumbnail' | 'image' | 'warning';
  offset: number;
  length: number;
  detail: string;
}

export interface EmbeddedThumbnailInfo {
  source: 'EXIF IFD1' | 'EXIF IFD0' | 'ExifIFD' | 'APP1 Carved JPEG' | 'XMP Thumbnail';
  byteOffset: number;
  byteLength: number;
  mimeType: string;
  dataUrl: string;
  width?: number;
  height?: number;
  md5: string;
  aHash?: string;
  dHash?: string;
}

export interface ParsedImageMetadata {
  structure: ImageStructureInfo;
  entries: MetadataEntry[];
  gps: GpsData | null;
  cameraMake?: string;
  cameraModel?: string;
  software?: string;
  dateTimeOriginal?: string;
  offsetTimeOriginal?: string;
  artist?: string;
  copyright?: string;
  headline?: string;
  city?: string;
  country?: string;
  keywords: string[];
  rawXmp?: string;
  printableStrings: string[];
  hexPreview: string[];
  binarySegments: BinarySegment[];
  embeddedThumbnail?: EmbeddedThumbnailInfo;
}

export interface CropRegionHash {
  regionId: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  dHash: string;
}

export interface ImageHashes {
  sha256: string;
  sha1: string;
  md5: string;
  aHash?: string;
  dHash?: string;
  mirrorDHash?: string;
  cropHashes?: CropRegionHash[];
}

export interface FilenameHeuristic {
  likelyOrigin: string;
  confidence: 'High' | 'Medium' | 'Low';
  extractedDate?: string;
  notes: string;
}

export interface RoiRect {
  /** Normalized 0..1 coordinates relative to image dimensions */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SampleCaseDefinition {
  id: string;
  title: string;
  fileName: string;
  summary: string;
  assetPath: string;
  defaultRemoteUrl: string;
  seedKeywords: string;
  seedPlace: string;
  metadataProfile: {
    injectExif: boolean;
    make?: string;
    model?: string;
    software?: string;
    dateTimeOriginal?: string;
    offsetTime?: string;
    artist?: string;
    copyright?: string;
    exposureTime?: [number, number];
    fNumber?: [number, number];
    iso?: number;
    focalLength?: [number, number];
    gps?: {
      lat: number;
      lon: number;
      alt?: number;
      direction?: number;
      dateStamp?: string;
    };
    xmpCreatorTool?: string;
    xmpDescription?: string;
    xmpHistoryAgent?: string;
    iptcHeadline?: string;
    iptcCity?: string;
    iptcCountry?: string;
    iptcKeywords?: string[];
    comment?: string;
  };
}

export interface EvidenceItem {
  id: string;
  name: string;
  sourceType: 'file' | 'url' | 'sample';
  remoteUrl: string;
  objectUrl: string;
  width: number;
  height: number;
  byteLength: number;
  mimeType: string;
  loadedAt: string;
  corsRestricted?: boolean;
  metadata: ParsedImageMetadata;
  hashes: ImageHashes;
  filenameHeuristic: FilenameHeuristic;
  findings: ForensicFinding[];
  ocr?: OcrExtractionResult;
  specializedOcr?: SpecializedOcrResult;
  codeScan?: CodeScanResult;
  aiAnalysis?: AiOsintAnalysisResult;
  deepOsint?: DeepOsintResult;
  autopilotHandoff?: AutopilotHandoffResult;
  faceObjectIntel?: import('../utils/plateAndIntel').FaceObjectIntelResult;
  rawBytes?: Uint8Array;
}

export type PivotStatus = 'pending' | 'checked' | 'lead';

export type ReverseEngineCategory = 'general' | 'specialized' | 'meta';

export interface ReverseSearchOptions {
  tinEyeSort: 'score' | 'crawl_date' | 'size' | 'changed';
  tinEyeOrder: 'desc' | 'asc';
  googleLang: string;
  googleRegion: string;
  yandexMirror: 'yandex.com' | 'yandex.ru';
  includeCropHint: boolean;
}

export interface ReverseEngineEntry {
  id: string;
  name: string;
  category: ReverseEngineCategory;
  strengths: string;
  supportsDirectUrl: boolean;
  directUrl: string | null;
  uploadFallbackUrl: string;
  fallbackSteps: string;
  optionSummary?: string;
  queryNotes: string;
}

export interface QueryBuilderParams {
  keywords: string;
  exactPhrase: string;
  fileName: string;
  cameraOrSoftware: string;
  authorOrCredit: string;
  targetDomain: string;
  excludeDomains: string;
  dateAfter: string;
  dateBefore: string;
  fileType: string;
  username: string;
  hashtag: string;
  placeName: string;
  latitude: string;
  longitude: string;
  radiusKm: number;
  remoteImageUrl: string;
  sha256: string;
  md5: string;
  overpassFeature: 'railway' | 'church' | 'bridge' | 'tower' | 'harbour' | 'signage' | 'all';
}

export type PivotPlatformGroup = 'search' | 'maps' | 'social';

export interface GeneratedPivotQuery {
  id: string;
  group: PivotPlatformGroup;
  platform: string;
  label: string;
  queryText: string;
  url: string;
  fallbackUrl?: string;
  fallbackNote?: string;
  operatorsUsed: string[];
  requiresValue?: string;
}

export interface SolarCalculation {
  elevationDeg: number;
  azimuthDeg: number;
  shadowAzimuthDeg: number;
  shadowLengthRatio: number | null;
  daylightState: 'Daylight' | 'Golden Hour' | 'Civil Twilight' | 'Night';
  compassLabel: string;
  shadowCompassLabel: string;
}

export interface SavedCaseRecord {
  id: string;
  name: string;
  savedAt: string;
  sourceType: 'file' | 'url' | 'sample';
  remoteUrl: string;
  sha256: string;
  notes: string;
  pivotStatuses: Record<string, PivotStatus>;
  params: QueryBuilderParams;
  gps: GpsData | null;
}

export type ExifDiffStatus = 'identical' | 'different' | 'partial';

export interface ExifDiffRow {
  id: string;
  group: MetadataEntry['group'];
  tag: string;
  values: Array<string | null>;
  status: ExifDiffStatus;
  osintRelevance?: string;
}

export interface ExifDiffResult {
  items: EvidenceItem[];
  rows: ExifDiffRow[];
  groups: MetadataEntry['group'][];
  summary: {
    totalTags: number;
    identicalCount: number;
    differentCount: number;
    partialCount: number;
  };
}

export interface AnalyticsHistogramBin {
  label: string;
  count: number;
  files: string[];
}

export interface BatchExifAnalytics {
  creationHours: AnalyticsHistogramBin[];
  creationDates: AnalyticsHistogramBin[];
  isoDistribution: AnalyticsHistogramBin[];
  focalLengthDistribution: AnalyticsHistogramBin[];
  apertureDistribution: AnalyticsHistogramBin[];
  shutterDistribution: AnalyticsHistogramBin[];
  cameraModels: AnalyticsHistogramBin[];
  summary: {
    totalPhotos: number;
    datedCount: number;
    isoCount: number;
    focalCount: number;
    apertureCount: number;
    shutterCount: number;
    avgIso: number | null;
    medianFocalMm: number | null;
    uniqueCameras: number;
  };
}

export type PipelineStageId =
  | 'metadata'
  | 'hashing'
  | 'forensics'
  | 'ocr'
  | 'pivots'
  | 'ai';

export type PipelineStageStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error';

export interface PipelineOptions {
  runMetadata: boolean;
  runHashing: boolean;
  runForensics: boolean;
  runOcr: boolean;
  runPivots: boolean;
  runAi: boolean;
  runBatchSynthesis: boolean;
  useRoiForActive: boolean;
}

export interface PipelineStageState {
  stage: PipelineStageId;
  label: string;
  status: PipelineStageStatus;
  detail: string;
  durationMs?: number;
}

export interface PipelineForensicSnapshot {
  elaMeanDiff: number;
  elaPeakDiff: number;
  elaHotspotRatio: number;
  noiseLevel: number;
  elaPreviewUrl?: string;
  assessment: string;
  enhancementAcuityGainPct?: number;
}

export interface PipelineImageReport {
  evidenceId: string;
  fileName: string;
  objectUrl: string;
  stages: Record<PipelineStageId, PipelineStageState>;
  metadataSummary: {
    tagCount: number;
    hasExif: boolean;
    hasGps: boolean;
    hasThumbnail: boolean;
    camera: string;
    timestamp: string;
    highRiskFindings: number;
  };
  forensicSnapshot?: PipelineForensicSnapshot;
  ocr?: OcrExtractionResult;
  specializedOcr?: SpecializedOcrResult;
  pivotSummary?: {
    reverseEngineCount: number;
    directReverseCount: number;
    queryCount: number;
    solarNote?: string;
    topQueries: GeneratedPivotQuery[];
  };
  aiAnalysis?: AiOsintAnalysisResult;
}

export interface PipelineBatchSynthesis {
  executiveBrief: string;
  consolidatedGeolocation: string;
  timelineNarrative: string;
  authenticityConsensus: string;
  crossImageFindings: Array<{
    title: string;
    severity: FindingSeverity;
    evidence: string;
  }>;
  priorityNextActions: string[];
  synthesizedAt: string;
}

export type DuplicateMatchKind =
  | 'exact-crypto'
  | 'near-duplicate'
  | 'cropped-match'
  | 'mirrored-match';

export interface DuplicateDetectionConfig {
  perceptualMaxDistance: number;
  cropMaxDistance: number;
  includeMirrored: boolean;
  includeThumbnailCrossCheck: boolean;
}

export interface DuplicateMatchPair {
  id: string;
  kind: DuplicateMatchKind;
  severity: FindingSeverity;
  evidenceAId: string;
  evidenceBId: string;
  evidenceAName: string;
  evidenceBName: string;
  similarityPct: number;
  hammingDistance: number | null;
  matchedCryptographicAlgorithm?: 'SHA-256' | 'SHA-1' | 'MD5';
  matchedRegionLabel?: string;
  likelyParentId?: string;
  summary: string;
  detail: string;
}

export interface DuplicateClusterGroup {
  id: string;
  memberIds: string[];
  primaryId: string;
  matchKinds: DuplicateMatchKind[];
  exactCount: number;
  perceptualCount: number;
  croppedCount: number;
  mirroredCount: number;
}

export interface DuplicateDetectionReport {
  totalScanned: number;
  flaggedPhotoIds: string[];
  pairs: DuplicateMatchPair[];
  clusters: DuplicateClusterGroup[];
  counts: {
    exactCrypto: number;
    nearDuplicate: number;
    cropped: number;
    mirrored: number;
  };
}

export type BatchGeoSource = 'exif' | 'ai-estimate' | 'manual';

export interface BatchGeoPoint {
  evidenceId: string;
  fileName: string;
  objectUrl: string;
  latitude: number;
  longitude: number;
  altitude?: number;
  imgDirection?: number;
  timestamp?: string;
  timestampMs: number | null;
  cameraLabel: string;
  source: BatchGeoSource;
  confidenceLabel: string;
  placeHint?: string;
}

export interface SpatialGeoCluster {
  id: string;
  latitude: number;
  longitude: number;
  count: number;
  points: BatchGeoPoint[];
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  isSingle: boolean;
  dominantSource: BatchGeoSource;
}

export interface BatchGeoSummary {
  totalPoints: number;
  exifCount: number;
  aiEstimateCount: number;
  manualCount: number;
  boundingRadiusKm: number;
  totalTrackDistanceKm: number;
  centroid: { latitude: number; longitude: number } | null;
}

export interface BuildingShadowEstimate {
  objectHeightM: number;
  shadowLengthM: number | null;
  elevationDeg: number;
  sunAzimuthDeg: number;
  shadowAzimuthDeg: number;
  sunCompass: string;
  shadowCompass: string;
  daylightState: SolarCalculation['daylightState'];
}

export interface ShadowTimeCandidate {
  period: 'Morning' | 'Afternoon';
  utcTime: string;
  localTime: string;
  utcMinutes: number;
  elevationDeg: number;
  targetElevationDeg: number;
  elevationErrorDeg: number;
  predictedShadowLengthM: number;
  sunAzimuthDeg: number;
  shadowAzimuthDeg: number;
  shadowCompass: string;
  bearingDeltaDeg: number | null;
  orientationHint: string;
}

export interface SolarDayPoint {
  utcMinutes: number;
  utcLabel: string;
  elevationDeg: number;
  azimuthDeg: number;
  shadowAzimuthDeg: number;
}

export interface ShadowSolverResult {
  impliedElevationDeg: number;
  lengthToHeightRatio: number;
  maxDailyElevationDeg: number;
  solarNoonUtc: string;
  sunriseUtc: string | null;
  sunsetUtc: string | null;
  feasible: boolean;
  infeasibilityReason?: string;
  candidates: ShadowTimeCandidate[];
  dayCurve: SolarDayPoint[];
}

export type DeblurPresetId = 'plate' | 'signage' | 'motion' | 'shadow' | 'custom';

export interface DeblurParams {
  preset: DeblurPresetId;
  rlIterations: number;
  psfRadius: number;
  motionLength: number;
  motionAngleDeg: number;
  unsharpAmount: number;
  localContrast: number;
  gamma: number;
  denoiseBlend: number;
  zoomScale: number;
}

export type DeepOsintCategoryKey =
  | 'billboardsAndSignage'
  | 'vehiclesAndPlates'
  | 'towersAndInfrastructure'
  | 'camerasAndSurveillance'
  | 'roadsAndMarkings'
  | 'peopleAndFaces'
  | 'areaAndEnvironment'
  | 'microTextsAndIdentifiers';

export interface DeepOsintClueItem {
  label: string;
  detail: string;
  extractedText?: string;
  regionHint?: string;
  confidence: 'High' | 'Medium' | 'Low';
  legibility: 'clear' | 'partially_blurred' | 'severely_blurred';
  pivotQuery?: string;
}

export interface DeepOsintBlurTarget {
  id: string;
  label: string;
  category: string;
  reason: string;
  recommendedPreset: DeblurPresetId;
  box: RoiRect;
}

export interface DeepOsintResult {
  mode: 'full' | 'enhanced-crop';
  summary: string;
  categories: Record<DeepOsintCategoryKey, DeepOsintClueItem[]>;
  blurryRegionsToEnhance: DeepOsintBlurTarget[];
  priorityPivots: Array<{
    label: string;
    query: string;
    target: 'search' | 'maps' | 'social';
  }>;
  scannedAt: string;
}

export type SpecializedOcrCategory =
  | 'license_plate'
  | 'storefront_sign'
  | 'billboard'
  | 'corporate_logo';

export interface SpecializedOcrItem {
  id: string;
  category: SpecializedOcrCategory;
  text: string;
  translatedText?: string;
  regionOrBrandHint: string;
  confidence: 'High' | 'Medium' | 'Low';
  legibility: 'clear' | 'partially_blurred' | 'severely_blurred';
  notes: string;
}

export interface SpecializedOcrResult {
  items: SpecializedOcrItem[];
  summary: string;
  source: 'vision-ai' | 'deterministic';
  scannedAt: string;
}

export interface AutopilotHandoffPayload {
  generatedAt: string;
  imageCount: number;
  stage2BatchTimelineDuplicates: {
    totalQueueCount: number;
    exifPresentCount: number;
    gpsPresentCount: number;
    metadataClusters: string[];
    correlationLinks: string[];
    duplicateCounts: DuplicateDetectionReport['counts'];
    duplicatePairs: string[];
    chronologicalTimeline: string[];
  };
  items: Array<{
    fileName: string;
    dimensions: string;
    format: string;
    stage1InspectAndOcr: {
      tagCount: number;
      hasExif: boolean;
      hasXmp: boolean;
      hasIptc: boolean;
      hasC2pa: boolean;
      trailingBytes: number;
      camera: string;
      software: string | null;
      dateTimeOriginal: string | null;
      offsetTimeOriginal: string | null;
      gps: {
        latitude: number;
        longitude: number;
        altitude: number | null;
        direction: number | null;
      } | null;
      embeddedThumbnail: {
        source: string;
        byteOffsetHex: string;
        dimensions: string;
      } | null;
      filenameHeuristic: string;
      findings: string[];
      ocrTranscriptPreview: string | null;
      ocrEntities: string[];
      specializedTargets: Array<{
        category: SpecializedOcrCategory;
        text: string;
        hint: string;
        confidence: 'High' | 'Medium' | 'Low';
        legibility: 'clear' | 'partially_blurred' | 'severely_blurred';
      }>;
    };
    stage3ForensicsAndEnhancement: {
      elaMeanDiff: number;
      elaPeakDiff: number;
      elaHotspotRatioPct: number;
      noiseLevel: number;
      assessment: string;
      enhancementAcuityGainPct: number | null;
    } | null;
    stage4And5ReverseAndSolar: {
      sha256: string;
      dHash: string | null;
      reverseEngineCount: number;
      directReverseCount: number;
      generatedQueryCount: number;
      solarNote: string | null;
      topQueries: string[];
    };
  }>;
  analystNotes: string | null;
}

export interface AutopilotHandoffResult {
  executiveVerdict: string;
  geolocationHypotheses: AiGeolocationHypothesis[];
  plateSignLogoLeads: string[];
  forensicAndAuthenticityVerdict: string;
  authenticityRisk: 'Low' | 'Moderate' | 'Elevated';
  chronolocationAndBatchVerdict: string;
  stageCrossVerification: Array<{
    stageName: string;
    alignment: 'corroborated' | 'contradiction' | 'inconclusive';
    takeaway: string;
  }>;
  nextActionPivots: Array<{
    label: string;
    query: string;
    target: 'search' | 'maps' | 'social';
  }>;
  stageCountFed: number;
  imageCount: number;
  synthesizedAt: string;
  providerUsed?: 'gemini' | 'groq-fallback';
  fallbackModel?: string;
}

export type CodePayloadType =
  | 'url'
  | 'wifi'
  | 'vcard'
  | 'email'
  | 'phone'
  | 'geo'
  | 'gs1_gtin'
  | 'serial'
  | 'text';

export interface DetectedCodeItem {
  id: string;
  kind: 'qr' | 'barcode' | 'microtext';
  format: string;
  rawValue: string;
  payloadType: CodePayloadType;
  payloadSummary: string;
  regionHint: string;
  box?: RoiRect;
  confidence: 'High' | 'Medium' | 'Low';
  source: 'local-jsqr' | 'native-barcode' | 'local-microtext' | 'vision-ai';
}

export interface CodeScanResult {
  items: DetectedCodeItem[];
  summary: string;
  usedVisionAi: boolean;
  providerUsed?: 'gemini' | 'groq-fallback';
  fallbackModel?: string;
  scannedAt: string;
}

