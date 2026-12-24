import type {
  BatchGeoPoint,
  BatchGeoSource,
  BatchGeoSummary,
  EvidenceItem,
  SpatialGeoCluster,
} from '../types/osint';
import { computeHaversineKm } from './batchCorrelation';
import { parseOffsetStringToMinutes } from './timeline';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function parseExifTimestampUtcMs(rawTs?: string, offsetStr?: string): number | null {
  if (!rawTs) return null;
  const m = rawTs.match(/(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '0'] = m;
  const offsetMin = parseOffsetStringToMinutes(offsetStr) ?? 0;
  const wallUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return Number.isNaN(wallUtc) ? null : wallUtc - offsetMin * 60_000;
}

export interface ManualGeoOverride {
  latitude: number;
  longitude: number;
  label?: string;
}

/**
 * Extracts all mappable GPS coordinates from the active batch queue.
 * Prioritizes: manual analyst overrides -> verified embedded EXIF GPS -> optional AI geolocation hypotheses.
 */
export function extractBatchGeoPoints(
  queue: EvidenceItem[],
  includeAiEstimates = true,
  manualOverrides: Record<string, ManualGeoOverride> = {},
): BatchGeoPoint[] {
  const points: BatchGeoPoint[] = [];

  for (const item of queue) {
    const manual = manualOverrides[item.id];
    const exifGps = item.metadata.gps;
    const aiHypotheses = [
      ...(item.aiAnalysis?.geolocationHypotheses ?? []),
      ...(item.autopilotHandoff?.geolocationHypotheses ?? []),
    ];
    const aiTop = includeAiEstimates
      ? aiHypotheses.find(
          (h) =>
            typeof h.latitude === 'number' &&
            typeof h.longitude === 'number' &&
            Math.abs(h.latitude) <= 90 &&
            Math.abs(h.longitude) <= 180,
        )
      : undefined;

    let latitude: number | null = null;
    let longitude: number | null = null;
    let altitude: number | undefined;
    let imgDirection: number | undefined;
    let source: BatchGeoSource = 'exif';
    let confidenceLabel = 'Verified EXIF GPS';
    let placeHint = [item.metadata.city, item.metadata.country]
      .filter(Boolean)
      .join(', ');

    if (manual) {
      latitude = manual.latitude;
      longitude = manual.longitude;
      source = 'manual';
      confidenceLabel = 'Analyst Pin Override';
      placeHint = manual.label || placeHint || 'Manual coordinate';
    } else if (exifGps) {
      latitude = exifGps.latitude;
      longitude = exifGps.longitude;
      altitude = exifGps.altitude;
      imgDirection = exifGps.imgDirection;
      source = 'exif';
      confidenceLabel = 'Verified EXIF GPS';
    } else if (aiTop && typeof aiTop.latitude === 'number' && typeof aiTop.longitude === 'number') {
      latitude = aiTop.latitude;
      longitude = aiTop.longitude;
      source = 'ai-estimate';
      confidenceLabel = `AI Visual Estimate (${aiTop.confidence})`;
      placeHint = [aiTop.placeName, aiTop.regionOrCity, aiTop.country]
        .filter(Boolean)
        .join(', ');
    }

    if (latitude === null || longitude === null) continue;

    // Parse EXIF capture timestamp for chronological track ordering
    const rawTs = item.metadata.dateTimeOriginal;
    const timestampMs = parseExifTimestampUtcMs(rawTs, item.metadata.offsetTimeOriginal);

    const cameraLabel =
      [item.metadata.cameraMake, item.metadata.cameraModel]
        .filter(Boolean)
        .join(' ') || item.filenameHeuristic.likelyOrigin;

    points.push({
      evidenceId: item.id,
      fileName: item.name,
      objectUrl: item.objectUrl,
      latitude,
      longitude,
      altitude,
      imgDirection,
      timestamp: rawTs || item.filenameHeuristic.extractedDate,
      timestampMs,
      cameraLabel,
      source,
      confidenceLabel,
      placeHint: placeHint || undefined,
    });
  }

  return points;
}

/**
 * Projects WGS84 lat/lon to Web Mercator world pixel coordinates at a given Leaflet zoom level.
 */
export function latLonToWorldPx(
  lat: number,
  lon: number,
  zoom: number,
): { x: number; y: number } {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const worldSize = 256 * Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * worldSize;
  const sinLat = Math.sin(clampedLat * DEG2RAD);
  const y =
    (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
  return { x, y };
}

/**
 * Zoom-adaptive spatial clustering using Web Mercator pixel proximity.
 * Merges nearby GPS points into clean cluster centroids when zoomed out,
 * and splits them into individual geotagged markers when zoomed in.
 */
export function clusterGeoPointsByZoom(
  points: BatchGeoPoint[],
  zoom: number,
  clusterRadiusPx = 56,
): SpatialGeoCluster[] {
  if (points.length === 0) return [];

  const projected = points.map((pt) => ({
    pt,
    px: latLonToWorldPx(pt.latitude, pt.longitude, zoom),
  }));

  const used = new Array<boolean>(points.length).fill(false);
  const clusters: SpatialGeoCluster[] = [];
  const r2 = clusterRadiusPx * clusterRadiusPx;

  for (let i = 0; i < projected.length; i++) {
    if (used[i]) continue;
    used[i] = true;

    const members: BatchGeoPoint[] = [projected[i].pt];
    let sumLat = projected[i].pt.latitude;
    let sumLon = projected[i].pt.longitude;
    let sumX = projected[i].px.x;
    let sumY = projected[i].px.y;

    for (let j = i + 1; j < projected.length; j++) {
      if (used[j]) continue;
      const cx = sumX / members.length;
      const cy = sumY / members.length;
      const dx = projected[j].px.x - cx;
      const dy = projected[j].px.y - cy;
      if (dx * dx + dy * dy <= r2) {
        used[j] = true;
        members.push(projected[j].pt);
        sumLat += projected[j].pt.latitude;
        sumLon += projected[j].pt.longitude;
        sumX += projected[j].px.x;
        sumY += projected[j].px.y;
      }
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    let exifCnt = 0;
    let manualCnt = 0;
    let aiCnt = 0;

    for (const m of members) {
      if (m.latitude < minLat) minLat = m.latitude;
      if (m.latitude > maxLat) maxLat = m.latitude;
      if (m.longitude < minLon) minLon = m.longitude;
      if (m.longitude > maxLon) maxLon = m.longitude;
      if (m.source === 'exif') exifCnt++;
      else if (m.source === 'manual') manualCnt++;
      else aiCnt++;
    }

    const dominantSource: BatchGeoSource =
      exifCnt >= manualCnt && exifCnt >= aiCnt
        ? 'exif'
        : manualCnt >= aiCnt
          ? 'manual'
          : 'ai-estimate';

    clusters.push({
      id: `cluster-${clusters.length + 1}-${members[0].evidenceId}`,
      latitude: sumLat / members.length,
      longitude: sumLon / members.length,
      count: members.length,
      points: members,
      bounds: { minLat, maxLat, minLon, maxLon },
      isSingle: members.length === 1,
      dominantSource,
    });
  }

  return clusters;
}

/**
 * Computes summary metrics (centroid, bounding spread radius, and chronological movement path length).
 */
export function computeBatchGeoSummary(points: BatchGeoPoint[]): BatchGeoSummary {
  if (points.length === 0) {
    return {
      totalPoints: 0,
      exifCount: 0,
      aiEstimateCount: 0,
      manualCount: 0,
      boundingRadiusKm: 0,
      totalTrackDistanceKm: 0,
      centroid: null,
    };
  }

  let sumLat = 0;
  let sumLon = 0;
  let exifCount = 0;
  let aiEstimateCount = 0;
  let manualCount = 0;

  for (const pt of points) {
    sumLat += pt.latitude;
    sumLon += pt.longitude;
    if (pt.source === 'exif') exifCount++;
    else if (pt.source === 'ai-estimate') aiEstimateCount++;
    else manualCount++;
  }

  const centroid = {
    latitude: sumLat / points.length,
    longitude: sumLon / points.length,
  };

  let maxDistKm = 0;
  for (const pt of points) {
    const d = computeHaversineKm(
      centroid.latitude,
      centroid.longitude,
      pt.latitude,
      pt.longitude,
    );
    if (d > maxDistKm) maxDistKm = d;
  }

  const chronological = points
    .filter((p) => p.timestampMs !== null)
    .sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0));

  let totalTrackDistanceKm = 0;
  for (let i = 1; i < chronological.length; i++) {
    totalTrackDistanceKm += computeHaversineKm(
      chronological[i - 1].latitude,
      chronological[i - 1].longitude,
      chronological[i].latitude,
      chronological[i].longitude,
    );
  }

  return {
    totalPoints: points.length,
    exifCount,
    aiEstimateCount,
    manualCount,
    boundingRadiusKm: Number(maxDistKm.toFixed(2)),
    totalTrackDistanceKm: Number(totalTrackDistanceKm.toFixed(2)),
    centroid,
  };
}

/**
 * Geodesic destination point given starting lat/lon, compass bearing (degrees True North), and distance (meters).
 * Used to plot camera field-of-view direction cones on Leaflet when EXIF GPSImgDirection is present.
 */
export function destinationPointFromBearing(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceMeters: number,
): [number, number] {
  const R = 6_371_008.8;
  const angDist = distanceMeters / R;
  const brng = bearingDeg * DEG2RAD;
  const lat1 = lat * DEG2RAD;
  const lon1 = lon * DEG2RAD;

  const sinLat2 =
    Math.sin(lat1) * Math.cos(angDist) +
    Math.cos(lat1) * Math.sin(angDist) * Math.cos(brng);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2),
    );

  return [lat2 * RAD2DEG, ((lon2 * RAD2DEG + 540) % 360) - 180];
}

/**
 * Exports all geotagged batch evidence points as a GeoJSON FeatureCollection for QGIS / Google Earth.
 */
export function exportBatchGeoJson(points: BatchGeoPoint[]): string {
  const featureCollection = {
    type: 'FeatureCollection',
    generatedBy: 'LensTrace OSINT Workbench',
    exportedAt: new Date().toISOString(),
    features: points.map((pt) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates:
          pt.altitude !== undefined
            ? [pt.longitude, pt.latitude, pt.altitude]
            : [pt.longitude, pt.latitude],
      },
      properties: {
        fileName: pt.fileName,
        source: pt.source,
        confidence: pt.confidenceLabel,
        camera: pt.cameraLabel,
        timestamp: pt.timestamp ?? null,
        compassBearingDeg: pt.imgDirection ?? null,
        placeHint: pt.placeHint ?? null,
      },
    })),
  };
  return JSON.stringify(featureCollection, null, 2);
}

/**
 * Deterministic Tyrol / Innsbruck-region geotagged field cluster waypoints for one-click
 * demonstration of multi-point Leaflet clustering, heatmap intensity, and movement tracks.
 */
export interface DemoFieldWaypoint {
  fileName: string;
  city: string;
  country: string;
  headline: string;
  make: string;
  model: string;
  dateTimeOriginal: string;
  offsetTime: string;
  lat: number;
  lon: number;
  alt: number;
  direction: number;
  iso: number;
  focalLength: [number, number];
  fNumber: [number, number];
  exposureTime: [number, number];
}

export const GEOTAGGED_DEMO_WAYPOINTS: DemoFieldWaypoint[] = [
  {
    fileName: 'DSC_4826_suedtiroler_platz.jpg',
    city: 'Innsbruck',
    country: 'Austria',
    headline: 'Südtiroler Platz Bus Concourse',
    make: 'NIKON CORPORATION',
    model: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 15:49:12',
    offsetTime: '+01:00',
    lat: 47.26389,
    lon: 11.40014,
    alt: 583.0,
    direction: 312.0,
    iso: 250,
    focalLength: [35, 1],
    fNumber: [71, 10],
    exposureTime: [1, 400],
  },
  {
    fileName: 'IMG_8102_maria_theresien.jpg',
    city: 'Innsbruck',
    country: 'Austria',
    headline: 'Maria-Theresien-Straße Pedestrians',
    make: 'Apple',
    model: 'iPhone 15 Pro',
    dateTimeOriginal: '2025:11:14 16:08:44',
    offsetTime: '+01:00',
    lat: 47.26625,
    lon: 11.39418,
    alt: 576.2,
    direction: 14.5,
    iso: 160,
    focalLength: [68, 10],
    fNumber: [18, 10],
    exposureTime: [1, 250],
  },
  {
    fileName: 'IMG_8114_golden_roof_inn.jpg',
    city: 'Innsbruck',
    country: 'Austria',
    headline: 'Altstadt Old Town Facade & Inn Bridge',
    make: 'Apple',
    model: 'iPhone 15 Pro',
    dateTimeOriginal: '2025:11:14 16:24:19',
    offsetTime: '+01:00',
    lat: 47.26864,
    lon: 11.39327,
    alt: 574.8,
    direction: 285.0,
    iso: 320,
    focalLength: [68, 10],
    fNumber: [18, 10],
    exposureTime: [1, 160],
  },
  {
    fileName: 'DSC_4849_hall_in_tirol_yard.jpg',
    city: 'Hall in Tirol',
    country: 'Austria',
    headline: 'Hall in Tirol Freight Rail Siding',
    make: 'NIKON CORPORATION',
    model: 'NIKON Z 7_2',
    dateTimeOriginal: '2025:11:14 17:05:31',
    offsetTime: '+01:00',
    lat: 47.27912,
    lon: 11.50741,
    alt: 562.5,
    direction: 92.0,
    iso: 640,
    focalLength: [50, 1],
    fNumber: [4, 1],
    exposureTime: [1, 125],
  },
];
