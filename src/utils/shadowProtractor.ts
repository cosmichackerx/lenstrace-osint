import { degreesToCompass } from './solarMath';

export interface ProtractorPoint {
  /** Normalized 0..1 coordinates on the image canvas */
  x: number;
  y: number;
}

export interface ShadowProtractorMetrics {
  shadowPixelLength: number;
  objectPixelHeight: number;
  lengthToHeightRatio: number;
  impliedElevationDeg: number;
  imageAngleDeg: number;
  trueShadowBearingDeg: number;
  trueShadowCompass: string;
  impliedSunAzimuthDeg: number;
  impliedSunCompass: string;
}

export interface HistoricalGeoPivotLink {
  id: string;
  name: string;
  category: 'Satellite & 3D' | 'Street Imagery' | 'Transit & Infra' | 'Solar & Terrain';
  description: string;
  url: string;
}

/**
 * Computes solar elevation, true compass shadow bearing, and implied sun azimuth
 * from normalized image-space points drawn on the Shadow Vector Protractor canvas.
 *
 * - basePt: base of vertical structure (building corner, lamppost, person feet)
 * - tipPt: tip of cast shadow on flat ground
 * - topPt: top of the vertical object (used for shadow-to-height ratio; falls back to vertical height above base)
 * - northUpBearingDeg: compass bearing corresponding to "up" (-Y) on the scene/map plane (0 = North is up)
 * - imageAspect: width / height of the displayed image to correct anisotropic normalized coordinates
 */
export function computeShadowVectorMetrics(options: {
  basePt: ProtractorPoint;
  tipPt: ProtractorPoint;
  topPt: ProtractorPoint;
  northUpBearingDeg: number;
  imageAspect?: number;
}): ShadowProtractorMetrics {
  const aspect =
    typeof options.imageAspect === 'number' && options.imageAspect > 0.1
      ? options.imageAspect
      : 4 / 3;

  const dx = (options.tipPt.x - options.basePt.x) * aspect;
  const dy = options.tipPt.y - options.basePt.y;
  const shadowPixelLength = Math.max(0.001, Math.hypot(dx, dy));

  const ox = (options.topPt.x - options.basePt.x) * aspect;
  const oy = options.topPt.y - options.basePt.y;
  const objectPixelHeight = Math.max(0.001, Math.hypot(ox, oy));

  const lengthToHeightRatio = Number((shadowPixelLength / objectPixelHeight).toFixed(3));
  const impliedElevationDeg = Number(
    ((Math.atan(objectPixelHeight / shadowPixelLength) * 180) / Math.PI).toFixed(2),
  );

  // Image bearing: 0° = up (-Y), 90° = right (+X), 180° = down (+Y), 270° = left (-X)
  const rawAngle = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const imageAngleDeg = Number((((rawAngle % 360) + 360) % 360).toFixed(1));

  const trueShadowBearingDeg = Number(
    ((((imageAngleDeg + options.northUpBearingDeg) % 360) + 360) % 360).toFixed(1),
  );
  const impliedSunAzimuthDeg = Number(((trueShadowBearingDeg + 180) % 360).toFixed(1));

  return {
    shadowPixelLength: Number(shadowPixelLength.toFixed(4)),
    objectPixelHeight: Number(objectPixelHeight.toFixed(4)),
    lengthToHeightRatio,
    impliedElevationDeg,
    imageAngleDeg,
    trueShadowBearingDeg,
    trueShadowCompass: degreesToCompass(trueShadowBearingDeg),
    impliedSunAzimuthDeg,
    impliedSunCompass: degreesToCompass(impliedSunAzimuthDeg),
  };
}

/**
 * Generates 1-click historical satellite, street-level, railway, and solar verification pivots
 * for any coordinate pair in the Chrono & Geo Lab.
 */
export function buildHistoricalGeoPivotLinks(
  lat: number,
  lon: number,
  dateStr?: string,
  placeLabel?: string,
): HistoricalGeoPivotLink[] {
  const latStr = lat.toFixed(6);
  const lonStr = lon.toFixed(6);
  const sunCalcDate = dateStr ? dateStr.replace(/-/g, '.') : '';

  return [
    {
      id: 'google-earth',
      name: 'Google Earth 3D & Historical',
      category: 'Satellite & 3D',
      description: '3D building heights & historical satellite imagery slider',
      url: `https://earth.google.com/web/@${latStr},${lonStr},450a,800d,35y,0h,45t,0r`,
    },
    {
      id: 'sentinel-hub',
      name: 'Sentinel Hub EO Browser',
      category: 'Satellite & 3D',
      description: 'Multi-date Sentinel-2 optical & cloud-free satellite timeline',
      url: `https://apps.sentinel-hub.com/eo-browser/?zoom=16&lat=${latStr}&lng=${lonStr}&themeId=DEFAULT-THEME`,
    },
    {
      id: 'mapillary',
      name: 'Mapillary Street-Level',
      category: 'Street Imagery',
      description: 'Crowdsourced street-level sequences & traffic sign detection',
      url: `https://www.mapillary.com/app/?lat=${latStr}&lng=${lonStr}&z=17`,
    },
    {
      id: 'kartaview',
      name: 'KartaView Street Tracks',
      category: 'Street Imagery',
      description: 'Dashcam street imagery for signage & storefront verification',
      url: `https://kartaview.org/map/@${latStr},${lonStr},17z`,
    },
    {
      id: 'google-streetview',
      name: 'Google Street View',
      category: 'Street Imagery',
      description: 'Historical multi-year street panorama archive',
      url: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latStr},${lonStr}`,
    },
    {
      id: 'openrailwaymap',
      name: 'OpenRailwayMap',
      category: 'Transit & Infra',
      description: 'Rail, tram catenary, gauge, and station infrastructure overlay',
      url: `https://www.openrailwaymap.org/?lat=${latStr}&lon=${lonStr}&zoom=16`,
    },
    {
      id: 'suncalc',
      name: 'SunCalc Interactive Map',
      category: 'Solar & Terrain',
      description: 'Verify shadow ray geometry over live map footprints',
      url: sunCalcDate
        ? `https://www.suncalc.org/#/${latStr},${lonStr},17/${sunCalcDate}/12:00/1/3`
        : `https://www.suncalc.org/#/${latStr},${lonStr},17`,
    },
    {
      id: 'peakfinder',
      name: 'PeakFinder Horizon Skyline',
      category: 'Solar & Terrain',
      description: `Verify mountain ridges & alpine skyline silhouette${placeLabel ? ` near ${placeLabel}` : ''}`,
      url: `https://www.peakfinder.org/?lat=${latStr}&lng=${lonStr}&azi=0&alt=0&fov=65`,
    },
  ];
}
