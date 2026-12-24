import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Compass,
  Download,
  Flame,
  Layers,
  MapPin,
  Maximize2,
  Navigation,
  Plus,
  Route,
  Sparkles,
} from 'lucide-react';
import type { BatchGeoPoint, EvidenceItem, SpatialGeoCluster } from '../types/osint';
import {
  clusterGeoPointsByZoom,
  computeBatchGeoSummary,
  destinationPointFromBearing,
  exportBatchGeoJson,
  extractBatchGeoPoints,
  type ManualGeoOverride,
} from '../utils/batchGeoMap';
import { triggerFileDownload } from '../utils/reportExporter';

interface BatchGeoMapPanelProps {
  queue: EvidenceItem[];
  activeEvidenceId: string | null;
  isLoading: boolean;
  onSelectEvidence: (id: string) => void;
  onAddGeotaggedDemoCluster: () => void;
}

type BasemapId = 'osm' | 'osm-dark' | 'topo' | 'satellite';

const BASEMAPS: Record<
  BasemapId,
  { label: string; url: string; attribution: string; maxZoom: number; darkFilter?: boolean }
> = {
  osm: {
    label: 'Street Map',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
  'osm-dark': {
    label: 'Dark Tactical',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
    darkFilter: true,
  },
  topo: {
    label: 'Topographic',
    url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap &copy; OpenTopoMap (CC-BY-SA)',
    maxZoom: 17,
  },
  satellite: {
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
};

/**
 * Generates a 256-entry RGBA thermal heatmap LUT (cool sky -> cyan -> emerald -> amber -> crimson).
 */
function buildHeatmapColorLut(): Uint8ClampedArray {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 1;
  const ctx = c.getContext('2d');
  if (!ctx) return new Uint8ClampedArray(256 * 4);
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0.0, 'rgba(14, 165, 233, 0)');
  grad.addColorStop(0.22, 'rgba(14, 165, 233, 0.55)');
  grad.addColorStop(0.45, 'rgba(16, 185, 129, 0.72)');
  grad.addColorStop(0.72, 'rgba(245, 158, 11, 0.86)');
  grad.addColorStop(1.0, 'rgba(220, 38, 38, 0.96)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 1);
  return ctx.getImageData(0, 0, 256, 1).data;
}

interface HeatmapLayerOptions {
  points: BatchGeoPoint[];
  radius: number;
  intensity: number;
  visible: boolean;
}

/**
 * Native Leaflet L.Layer canvas heatmap renderer.
 * Draws radial Gaussian kernels synced to Leaflet's overlayPane without CJS plugin wrappers.
 */
class ThermalHeatmapLayer extends L.Layer {
  private canvas: HTMLCanvasElement | null = null;
  private lut: Uint8ClampedArray | null = null;
  private opts: HeatmapLayerOptions;

  constructor(opts: HeatmapLayerOptions) {
    super();
    this.opts = opts;
  }

  setOptions(next: HeatmapLayerOptions) {
    this.opts = next;
    this.redraw();
  }

  onAdd(map: L.Map): this {
    if (!this.lut) this.lut = buildHeatmapColorLut();
    const canvas = L.DomUtil.create(
      'canvas',
      'leaflet-heatmap-layer leaflet-zoom-animated pointer-events-none',
    ) as HTMLCanvasElement;
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    this.canvas = canvas;
    const pane = map.getPanes().overlayPane;
    pane.appendChild(canvas);

    map.on('moveend zoomend viewreset resize', this.redraw, this);
    this.redraw();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('moveend zoomend viewreset resize', this.redraw, this);
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    this.canvas = null;
    return this;
  }

  redraw = () => {
    const map = this._map;
    const canvas = this.canvas;
    if (!map || !canvas) return;

    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;

    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(canvas, topLeft);

    if (canvas.width !== size.x || canvas.height !== size.y) {
      canvas.width = size.x;
      canvas.height = size.y;
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.clearRect(0, 0, size.x, size.y);

    if (!this.opts.visible || this.opts.points.length === 0) return;

    const radius = Math.max(16, Math.min(100, this.opts.radius));
    const alphaWeight = Math.max(0.25, Math.min(1, this.opts.intensity));

    // Stamp blurred radial alpha circles onto intensity buffer
    const stamp = document.createElement('canvas');
    const diam = radius * 2;
    stamp.width = diam;
    stamp.height = diam;
    const sCtx = stamp.getContext('2d');
    if (!sCtx) return;
    const grad = sCtx.createRadialGradient(radius, radius, radius * 0.12, radius, radius, radius);
    grad.addColorStop(0, `rgba(0, 0, 0, ${alphaWeight})`);
    grad.addColorStop(0.55, `rgba(0, 0, 0, ${alphaWeight * 0.45})`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, diam, diam);

    for (const pt of this.opts.points) {
      const containerPt = map.latLngToContainerPoint([pt.latitude, pt.longitude]);
      if (
        containerPt.x < -radius ||
        containerPt.y < -radius ||
        containerPt.x > size.x + radius ||
        containerPt.y > size.y + radius
      ) {
        continue;
      }
      ctx.drawImage(stamp, containerPt.x - radius, containerPt.y - radius);
    }

    // Colorize alpha density buffer using thermal LUT
    const imgData = ctx.getImageData(0, 0, size.x, size.y);
    const data = imgData.data;
    const lut = this.lut ?? buildHeatmapColorLut();
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 0) {
        const lutIdx = a * 4;
        data[i] = lut[lutIdx];
        data[i + 1] = lut[lutIdx + 1];
        data[i + 2] = lut[lutIdx + 2];
        data[i + 3] = Math.round(lut[lutIdx + 3] * 0.88);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildClusterDivIcon(cluster: SpatialGeoCluster): L.DivIcon {
  const count = cluster.count;
  const size = count >= 8 ? 46 : count >= 4 ? 40 : 34;
  const bg =
    count >= 8
      ? '#dc2626'
      : count >= 4
        ? '#d97706'
        : '#0284c7';
  const ring =
    count >= 8
      ? 'rgba(220, 38, 38, 0.28)'
      : count >= 4
        ? 'rgba(217, 119, 6, 0.28)'
        : 'rgba(2, 132, 199, 0.28)';

  return L.divIcon({
    className: 'lenstrace-cluster-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};color:#ffffff;display:flex;align-items:center;justify-content:center;font-family:'IBM Plex Mono',monospace;font-size:12px;font-weight:700;box-shadow:0 0 0 6px ${ring},0 3px 10px rgba(15,23,42,0.35);border:2px solid #ffffff;cursor:pointer;">${count}</div>`,
  });
}

function buildSinglePointIcon(pt: BatchGeoPoint, isActive: boolean): L.DivIcon {
  const bg =
    pt.source === 'exif'
      ? '#0369a1'
      : pt.source === 'ai-estimate'
        ? '#7c3aed'
        : '#0f766e';
  const size = isActive ? 22 : 16;
  const ring = isActive ? '0 0 0 5px rgba(14,165,233,0.35),' : '';
  return L.divIcon({
    className: 'lenstrace-point-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2.5px solid #ffffff;box-shadow:${ring}0 2px 6px rgba(15,23,42,0.4);cursor:pointer;"></div>`,
  });
}

export function BatchGeoMapPanel({
  queue,
  activeEvidenceId,
  isLoading,
  onSelectEvidence,
  onAddGeotaggedDemoCluster,
}: BatchGeoMapPanelProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const heatmapLayerRef = useRef<ThermalHeatmapLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const trackLayerRef = useRef<L.LayerGroup | null>(null);
  const conesLayerRef = useRef<L.LayerGroup | null>(null);
  const fittedSignatureRef = useRef<string>('');
  const onSelectRef = useRef(onSelectEvidence);
  onSelectRef.current = onSelectEvidence;

  const [basemap, setBasemap] = useState<BasemapId>(() =>
    document.documentElement.classList.contains('dark') ? 'osm-dark' : 'osm',
  );
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showClusters, setShowClusters] = useState(true);
  const [showTrack, setShowTrack] = useState(true);
  const [showBearingCones, setShowBearingCones] = useState(true);
  const [includeAiEstimates, setIncludeAiEstimates] = useState(true);
  const [heatRadius, setHeatRadius] = useState(44);
  const [heatIntensity, setHeatIntensity] = useState(0.75);
  const [mapZoom, setMapZoom] = useState(12);

  // Manual GPS overrides for EXIF-stripped photos
  const [manualOverrides, setManualOverrides] = useState<Record<string, ManualGeoOverride>>({});
  const [pinTargetId, setPinTargetId] = useState<string>('');
  const [pinLat, setPinLat] = useState('');
  const [pinLon, setPinLon] = useState('');

  const points = useMemo(
    () => extractBatchGeoPoints(queue, includeAiEstimates, manualOverrides),
    [queue, includeAiEstimates, manualOverrides],
  );

  const summary = useMemo(() => computeBatchGeoSummary(points), [points]);

  const clusters = useMemo(
    () => clusterGeoPointsByZoom(points, mapZoom, 56),
    [points, mapZoom],
  );

  const mappedIds = useMemo(() => new Set(points.map((p) => p.evidenceId)), [points]);
  const unmappedQueueItems = useMemo(
    () => queue.filter((q) => !mappedIds.has(q.id)),
    [queue, mappedIds],
  );

  // Mount Leaflet map once
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [47.26331, 11.40098],
      zoom: 12,
      zoomControl: true,
      preferCanvas: true,
    });

    const markersGroup = L.layerGroup().addTo(map);
    const trackGroup = L.layerGroup().addTo(map);
    const conesGroup = L.layerGroup().addTo(map);
    const heatLayer = new ThermalHeatmapLayer({
      points: [],
      radius: 44,
      intensity: 0.75,
      visible: true,
    }).addTo(map);

    map.on('zoomend', () => {
      setMapZoom(map.getZoom());
    });

    mapRef.current = map;
    markersLayerRef.current = markersGroup;
    trackLayerRef.current = trackGroup;
    conesLayerRef.current = conesGroup;
    heatmapLayerRef.current = heatLayer;

    // Ensure proper layout after mount
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      heatmapLayerRef.current = null;
      markersLayerRef.current = null;
      trackLayerRef.current = null;
      conesLayerRef.current = null;
    };
  }, []);

  // Sync base tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = BASEMAPS[basemap];
    const layer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
    layer.bringToBack();
    tileLayerRef.current = layer;
  }, [basemap]);

  // Fit bounds smoothly whenever the set of mapped points changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || points.length === 0) return;

    const sig = points
      .map((p) => `${p.evidenceId}:${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`)
      .join('|');
    if (sig === fittedSignatureRef.current) return;
    fittedSignatureRef.current = sig;

    if (points.length === 1) {
      map.setView([points[0].latitude, points[0].longitude], 14, { animate: false });
      setMapZoom(14);
    } else {
      const bounds = L.latLngBounds(points.map((p) => [p.latitude, p.longitude] as [number, number]));
      map.fitBounds(bounds.pad(0.22), { maxZoom: 15, animate: false });
      setMapZoom(map.getZoom());
    }
  }, [points]);

  // Sync custom Leaflet Canvas Heatmap Layer
  useEffect(() => {
    heatmapLayerRef.current?.setOptions({
      points,
      radius: heatRadius,
      intensity: heatIntensity,
      visible: showHeatmap,
    });
  }, [points, heatRadius, heatIntensity, showHeatmap]);

  // Sync Chronological Movement Track & Camera Bearing Cones
  useEffect(() => {
    const trackLayer = trackLayerRef.current;
    const conesLayer = conesLayerRef.current;
    if (!trackLayer || !conesLayer) return;

    trackLayer.clearLayers();
    conesLayer.clearLayers();

    if (showTrack && points.length >= 2) {
      const ordered = [...points]
        .filter((p) => p.timestampMs !== null)
        .sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0));
      if (ordered.length >= 2) {
        L.polyline(
          ordered.map((p) => [p.latitude, p.longitude] as [number, number]),
          {
            color: '#0284c7',
            weight: 2.5,
            opacity: 0.85,
            dashArray: '6 5',
          },
        ).addTo(trackLayer);
      }
    }

    if (showBearingCones) {
      const coneMeters = mapZoom >= 14 ? 180 : mapZoom >= 12 ? 420 : 950;
      for (const pt of points) {
        if (typeof pt.imgDirection !== 'number') continue;
        const leftPt = destinationPointFromBearing(
          pt.latitude,
          pt.longitude,
          pt.imgDirection - 24,
          coneMeters,
        );
        const rightPt = destinationPointFromBearing(
          pt.latitude,
          pt.longitude,
          pt.imgDirection + 24,
          coneMeters,
        );
        L.polygon([[pt.latitude, pt.longitude], leftPt, rightPt], {
          color: '#0284c7',
          weight: 1,
          fillColor: '#38bdf8',
          fillOpacity: 0.22,
        })
          .bindTooltip(`${pt.fileName} · Bearing ${pt.imgDirection.toFixed(1)}°`, {
            direction: 'top',
          })
          .addTo(conesLayer);
      }
    }
  }, [points, showTrack, showBearingCones, mapZoom]);

  // Sync Zoom-Adaptive Spatial Clusters & Individual Geotagged Pins
  useEffect(() => {
    const map = mapRef.current;
    const markersLayer = markersLayerRef.current;
    if (!map || !markersLayer) return;

    markersLayer.clearLayers();
    if (!showClusters) return;

    for (const cluster of clusters) {
      if (!cluster.isSingle) {
        const marker = L.marker([cluster.latitude, cluster.longitude], {
          icon: buildClusterDivIcon(cluster),
        });

        marker.on('click', () => {
          const sameSpot =
            Math.abs(cluster.bounds.maxLat - cluster.bounds.minLat) < 0.00015 &&
            Math.abs(cluster.bounds.maxLon - cluster.bounds.minLon) < 0.00015;
          if (!sameSpot && map.getZoom() < 17) {
            const b = L.latLngBounds(
              [cluster.bounds.minLat, cluster.bounds.minLon],
              [cluster.bounds.maxLat, cluster.bounds.maxLon],
            );
            map.fitBounds(b.pad(0.35), { maxZoom: 17 });
          } else {
            const listHtml = cluster.points
              .map(
                (pt) =>
                  `<div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid rgba(148,163,184,0.2);">
                    ${pt.objectUrl ? `<img src="${escapeHtml(pt.objectUrl)}" alt="" style="width:32px;height:32px;object-fit:cover;border-radius:4px;" />` : ''}
                    <div style="min-width:0;flex:1;">
                      <div style="font-weight:600;font-size:12px;">${escapeHtml(pt.fileName)}</div>
                      <div style="font-size:10px;opacity:0.75;font-family:monospace;">${pt.latitude.toFixed(5)}, ${pt.longitude.toFixed(5)}</div>
                    </div>
                  </div>`,
              )
              .join('');
            marker
              .bindPopup(
                `<div style="min-width:210px;max-height:220px;overflow:auto;">
                  <div style="font-size:11px;font-weight:700;margin-bottom:4px;">Cluster · ${cluster.count} photos</div>
                  ${listHtml}
                </div>`,
              )
              .openPopup();
          }
        });

        marker.addTo(markersLayer);
      } else {
        const pt = cluster.points[0];
        const isActive = pt.evidenceId === activeEvidenceId;
        const marker = L.marker([pt.latitude, pt.longitude], {
          icon: buildSinglePointIcon(pt, isActive),
        });

        const popupEl = document.createElement('div');
        popupEl.style.minWidth = '210px';
        popupEl.innerHTML = `
          <div style="display:flex;gap:10px;align-items:flex-start;">
            ${
              pt.objectUrl
                ? `<img src="${escapeHtml(pt.objectUrl)}" alt="${escapeHtml(pt.fileName)}" style="width:48px;height:48px;object-fit:cover;border-radius:6px;flex-shrink:0;" />`
                : ''
            }
            <div style="min-width:0;flex:1;">
              <div style="font-weight:600;font-size:12px;word-break:break-word;">${escapeHtml(pt.fileName)}</div>
              <div style="font-size:10px;font-family:monospace;opacity:0.8;margin-top:2px;">${pt.latitude.toFixed(5)}, ${pt.longitude.toFixed(5)}</div>
              <div style="font-size:10px;opacity:0.75;margin-top:2px;">${escapeHtml(pt.confidenceLabel)}</div>
              ${pt.timestamp ? `<div style="font-size:10px;font-family:monospace;opacity:0.7;margin-top:1px;">${escapeHtml(pt.timestamp)}</div>` : ''}
              ${pt.imgDirection !== undefined ? `<div style="font-size:10px;font-family:monospace;opacity:0.7;">Bearing ${pt.imgDirection.toFixed(1)}°</div>` : ''}
            </div>
          </div>
        `;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Inspect Evidence';
        btn.style.cssText =
          'margin-top:8px;width:100%;padding:5px 8px;border-radius:5px;border:none;background:#0369a1;color:#fff;font-size:11px;font-weight:600;cursor:pointer;';
        btn.onclick = () => onSelectRef.current(pt.evidenceId);
        popupEl.appendChild(btn);

        marker.bindPopup(popupEl);
        marker.addTo(markersLayer);
      }
    }
  }, [clusters, showClusters, activeEvidenceId]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map || points.length === 0) return;
    if (points.length === 1) {
      map.flyTo([points[0].latitude, points[0].longitude], 14, { duration: 0.45 });
    } else {
      const bounds = L.latLngBounds(points.map((p) => [p.latitude, p.longitude] as [number, number]));
      map.fitBounds(bounds.pad(0.22), { maxZoom: 15 });
    }
  };

  const handleFlyToPoint = (pt: BatchGeoPoint) => {
    onSelectEvidence(pt.evidenceId);
    mapRef.current?.flyTo([pt.latitude, pt.longitude], Math.max(mapZoom, 15), {
      duration: 0.45,
    });
  };

  const handleExportGeoJson = () => {
    const geojson = exportBatchGeoJson(points);
    triggerFileDownload(
      geojson,
      `lenstrace_batch_gps_${new Date().toISOString().slice(0, 10)}.geojson`,
      'application/geo+json;charset=utf-8',
    );
  };

  const handleApplyManualPin = (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = pinTargetId || unmappedQueueItems[0]?.id;
    const lat = Number(pinLat);
    const lon = Number(pinLon);
    if (!targetId || Number.isNaN(lat) || Number.isNaN(lon)) return;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    setManualOverrides((prev) => ({
      ...prev,
      [targetId]: { latitude: lat, longitude: lon },
    }));
    setPinLat('');
    setPinLon('');
  };

  return (
    <div data-testid="batch-geo-map-panel" className="space-y-6">
      {/* 1. Header & Action Controls */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Batch GPS Clustered Heatmap (Leaflet)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Aggregates embedded EXIF GPS coordinates, optional AI geolocation hypotheses, and analyst pins across the batch queue into a zoom-adaptive clustered thermal heatmap with camera bearing cones.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onAddGeotaggedDemoCluster}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Add Geotagged Cluster (+4)
            </button>
            <button
              type="button"
              onClick={handleFitAll}
              disabled={points.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              Fit Bounds
            </button>
            <button
              type="button"
              onClick={handleExportGeoJson}
              disabled={points.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export GeoJSON
            </button>
          </div>
        </div>

        {/* Unboxed Spatial KPI Strip */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
          <span>
            <strong className="text-slate-900 dark:text-slate-100">{summary.totalPoints}</strong> mapped points
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-sky-700 dark:text-sky-400">{summary.exifCount}</strong> EXIF GPS
          </span>
          {summary.aiEstimateCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="text-violet-700 dark:text-violet-400">{summary.aiEstimateCount}</strong> AI estimates
              </span>
            </>
          )}
          {summary.manualCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="text-teal-700 dark:text-teal-400">{summary.manualCount}</strong> manual pins
              </span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-slate-900 dark:text-slate-100">{clusters.length}</strong>{' '}
            {clusters.length === 1 ? 'visible cluster' : 'visible clusters'} at Z{mapZoom}
          </span>
          {summary.totalTrackDistanceKm > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Track span <strong className="text-slate-900 dark:text-slate-100">{summary.totalTrackDistanceKm} km</strong>
              </span>
            </>
          )}
        </div>

        {/* Map Layer & Heatmap Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          {/* Basemap selector */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(Object.keys(BASEMAPS) as BasemapId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setBasemap(id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  basemap === id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {BASEMAPS[id].label}
              </button>
            ))}
          </div>

          {/* Overlay toggles */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowHeatmap((v) => !v)}
              aria-pressed={showHeatmap}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border font-medium whitespace-nowrap cursor-pointer ${
                showHeatmap
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Flame className="w-3.5 h-3.5" aria-hidden="true" />
              Heatmap
            </button>
            <button
              type="button"
              onClick={() => setShowClusters((v) => !v)}
              aria-pressed={showClusters}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border font-medium whitespace-nowrap cursor-pointer ${
                showClusters
                  ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              Clusters
            </button>
            <button
              type="button"
              onClick={() => setShowTrack((v) => !v)}
              aria-pressed={showTrack}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border font-medium whitespace-nowrap cursor-pointer ${
                showTrack
                  ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Route className="w-3.5 h-3.5" aria-hidden="true" />
              Movement Path
            </button>
            <button
              type="button"
              onClick={() => setShowBearingCones((v) => !v)}
              aria-pressed={showBearingCones}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border font-medium whitespace-nowrap cursor-pointer ${
                showBearingCones
                  ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              Bearing Cones
            </button>
          </div>
        </div>

        {/* Heatmap Sliders + AI Inclusion */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="heat-radius-slider" className="font-medium text-slate-700 dark:text-slate-300">
                Heatmap Radius
              </label>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {heatRadius} px
              </span>
            </div>
            <input
              id="heat-radius-slider"
              type="range"
              min={20}
              max={80}
              step={2}
              value={heatRadius}
              onChange={(e) => setHeatRadius(Number(e.target.value))}
              className="w-full accent-amber-600 cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="heat-intensity-slider" className="font-medium text-slate-700 dark:text-slate-300">
                Thermal Intensity
              </label>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {Math.round(heatIntensity * 100)}%
              </span>
            </div>
            <input
              id="heat-intensity-slider"
              type="range"
              min={0.3}
              max={1}
              step={0.05}
              value={heatIntensity}
              onChange={(e) => setHeatIntensity(Number(e.target.value))}
              className="w-full accent-amber-600 cursor-pointer"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeAiEstimates}
              onChange={(e) => setIncludeAiEstimates(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700 text-sky-700 focus:ring-sky-600"
            />
            <span>Include AI geolocation estimates</span>
          </label>
        </div>

        {/* Leaflet Interactive Map Canvas */}
        <div className="relative rounded-md overflow-hidden border border-slate-200 dark:border-slate-800">
          <div
            ref={mapContainerRef}
            data-testid="leaflet-geo-map"
            data-point-count={points.length}
            data-cluster-count={clusters.length}
            data-zoom={mapZoom}
            className={`lenstrace-leaflet-map w-full h-[460px] bg-slate-100 dark:bg-slate-950 ${
              BASEMAPS[basemap].darkFilter ? 'map-dark-tiles' : ''
            }`}
          />
          {points.length === 0 && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-6">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-5 max-w-md text-center space-y-2.5 shadow-lg">
                <MapPin className="w-6 h-6 mx-auto text-sky-600 dark:text-sky-400" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  No GPS Coordinates in Active Queue
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Upload photos with embedded EXIF GPS, run AI Visual OSINT to infer coordinates, pin manual coordinates below, or load the 4-point geotagged field cluster.
                </p>
                <button
                  type="button"
                  onClick={onAddGeotaggedDemoCluster}
                  disabled={isLoading}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Add Geotagged Cluster (+4)
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Clean Thermal Legend Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <span>Thermal Density:</span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-24 h-2 rounded-sm"
                style={{
                  background:
                    'linear-gradient(90deg, rgba(14,165,233,0.6), rgba(16,185,129,0.75), rgba(245,158,11,0.88), rgba(220,38,38,0.96))',
                }}
              />
              <span>Low → High</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sky-700 dark:text-sky-400">● EXIF GPS</span>
            <span className="text-violet-700 dark:text-violet-400">● AI Estimate</span>
            <span className="text-teal-700 dark:text-teal-400">● Manual Pin</span>
          </div>
        </div>
      </section>

      {/* 2. Mapped Coordinates Index + Manual Coordinate Pinning for Stripped Photos */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="xl:col-span-2 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-baseline justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Geotagged Batch Evidence ({points.length})
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Click any row to center on Leaflet map
            </span>
          </div>

          {points.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No mapped coordinates yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
              {points.map((pt, idx) => {
                const isActive = pt.evidenceId === activeEvidenceId;
                return (
                  <button
                    key={pt.evidenceId}
                    type="button"
                    onClick={() => handleFlyToPoint(pt)}
                    className={`w-full py-2.5 px-2 flex items-center justify-between gap-3 text-left rounded transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-sky-50/70 dark:bg-sky-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-[11px] font-mono text-slate-400 w-5 shrink-0 tabular-nums">
                        #{idx + 1}
                      </span>
                      <div className="w-9 h-9 rounded overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0 border border-slate-200 dark:border-slate-700">
                        {pt.objectUrl && (
                          <img
                            src={pt.objectUrl}
                            alt={pt.fileName}
                            className="w-full h-full object-cover block"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {pt.fileName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {pt.confidenceLabel}
                          {pt.placeHint ? ` · ${pt.placeHint}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] shrink-0 tabular-nums">
                      <div className="text-slate-800 dark:text-slate-200">
                        {pt.latitude.toFixed(5)}, {pt.longitude.toFixed(5)}
                      </div>
                      <div className="text-slate-400">
                        {pt.imgDirection !== undefined ? `${pt.imgDirection.toFixed(0)}° ` : ''}
                        {pt.timestamp ? pt.timestamp.slice(0, 16) : 'Undated'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Manual Coordinate Pinning for EXIF-Stripped Photos */}
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3">
          <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pin Stripped Photo to Map
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Plot manually geolocated coordinates for EXIF-stripped queue photos into the heatmap.
            </p>
          </div>

          {unmappedQueueItems.length === 0 ? (
            <p className="py-5 text-xs text-slate-500 dark:text-slate-400">
              Every photo in the current batch queue is already plotted on the map.
            </p>
          ) : (
            <form onSubmit={handleApplyManualPin} className="space-y-3">
              <div>
                <label
                  htmlFor="manual-pin-photo"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Ungeotagged Photo
                </label>
                <select
                  id="manual-pin-photo"
                  value={pinTargetId || unmappedQueueItems[0]?.id || ''}
                  onChange={(e) => setPinTargetId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  {unmappedQueueItems.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="manual-pin-lat"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Latitude
                  </label>
                  <input
                    id="manual-pin-lat"
                    type="number"
                    step="any"
                    required
                    placeholder="47.2692"
                    value={pinLat}
                    onChange={(e) => setPinLat(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="manual-pin-lon"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Longitude
                  </label>
                  <input
                    id="manual-pin-lon"
                    type="number"
                    step="any"
                    required
                    placeholder="11.4041"
                    value={pinLon}
                    onChange={(e) => setPinLon(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add Pin to Heatmap
              </button>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Navigation className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{unmappedQueueItems.length} queue photo(s) without EXIF GPS</span>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
