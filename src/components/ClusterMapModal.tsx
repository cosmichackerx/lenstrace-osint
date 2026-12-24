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
  Route,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { BatchGeoPoint, EvidenceItem, SpatialGeoCluster } from '../types/osint';
import {
  clusterGeoPointsByZoom,
  computeBatchGeoSummary,
  destinationPointFromBearing,
  exportBatchGeoJson,
  extractBatchGeoPoints,
} from '../utils/batchGeoMap';
import { triggerFileDownload } from '../utils/reportExporter';

interface ClusterMapModalProps {
  isOpen: boolean;
  onClose: () => void;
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
    label: 'Street',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
  'osm-dark': {
    label: 'Dark',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
    darkFilter: true,
  },
  topo: {
    label: 'Topo',
    url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap &copy; OpenTopoMap',
    maxZoom: 17,
  },
  satellite: {
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildHeatmapColorLut(): Uint8ClampedArray {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 1;
  const ctx = c.getContext('2d');
  if (!ctx) return new Uint8ClampedArray(256 * 4);
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0.0, 'rgba(14, 165, 233, 0)');
  grad.addColorStop(0.24, 'rgba(14, 165, 233, 0.52)');
  grad.addColorStop(0.5, 'rgba(16, 185, 129, 0.72)');
  grad.addColorStop(0.75, 'rgba(245, 158, 11, 0.86)');
  grad.addColorStop(1.0, 'rgba(220, 38, 38, 0.96)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 1);
  return ctx.getImageData(0, 0, 256, 1).data;
}

class ModalThermalHeatmapLayer extends L.Layer {
  private canvas: HTMLCanvasElement | null = null;
  private lut: Uint8ClampedArray | null = null;
  private points: BatchGeoPoint[] = [];
  private visible = true;

  setState(points: BatchGeoPoint[], visible: boolean) {
    this.points = points;
    this.visible = visible;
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
    map.getPanes().overlayPane.appendChild(canvas);
    map.on('moveend zoomend viewreset resize', this.redraw, this);
    this.redraw();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('moveend zoomend viewreset resize', this.redraw, this);
    if (this.canvas?.parentNode) {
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
    if (!this.visible || this.points.length === 0) return;

    const radius = 44;
    const stamp = document.createElement('canvas');
    stamp.width = radius * 2;
    stamp.height = radius * 2;
    const sCtx = stamp.getContext('2d');
    if (!sCtx) return;
    const grad = sCtx.createRadialGradient(radius, radius, 6, radius, radius, radius);
    grad.addColorStop(0, 'rgba(0,0,0,0.72)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.32)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, radius * 2, radius * 2);

    for (const pt of this.points) {
      const cPt = map.latLngToContainerPoint([pt.latitude, pt.longitude]);
      if (
        cPt.x < -radius ||
        cPt.y < -radius ||
        cPt.x > size.x + radius ||
        cPt.y > size.y + radius
      ) {
        continue;
      }
      ctx.drawImage(stamp, cPt.x - radius, cPt.y - radius);
    }

    const imgData = ctx.getImageData(0, 0, size.x, size.y);
    const data = imgData.data;
    const lut = this.lut ?? buildHeatmapColorLut();
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 0) {
        const li = a * 4;
        data[i] = lut[li];
        data[i + 1] = lut[li + 1];
        data[i + 2] = lut[li + 2];
        data[i + 3] = Math.round(lut[li + 3] * 0.85);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  };
}

function buildClusterIcon(cluster: SpatialGeoCluster): L.DivIcon {
  const c = cluster.count;
  const size = c >= 8 ? 46 : c >= 4 ? 40 : 34;
  const bg = c >= 8 ? '#dc2626' : c >= 4 ? '#d97706' : '#0284c7';
  const ring =
    c >= 8
      ? 'rgba(220,38,38,0.28)'
      : c >= 4
        ? 'rgba(217,119,6,0.28)'
        : 'rgba(2,132,199,0.28)';
  return L.divIcon({
    className: 'lenstrace-modal-cluster-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};color:#fff;display:flex;align-items:center;justify-content:center;font-family:'IBM Plex Mono',monospace;font-size:12px;font-weight:700;box-shadow:0 0 0 6px ${ring},0 3px 10px rgba(15,23,42,0.35);border:2px solid #fff;cursor:pointer;">${c}</div>`,
  });
}

function buildPinIcon(pt: BatchGeoPoint, isActive: boolean): L.DivIcon {
  const bg =
    pt.source === 'exif' ? '#0369a1' : pt.source === 'ai-estimate' ? '#7c3aed' : '#0f766e';
  const size = isActive ? 22 : 16;
  const ring = isActive ? '0 0 0 5px rgba(14,165,233,0.35),' : '';
  return L.divIcon({
    className: 'lenstrace-modal-point-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2.5px solid #fff;box-shadow:${ring}0 2px 6px rgba(15,23,42,0.4);cursor:pointer;"></div>`,
  });
}

export function ClusterMapModal({
  isOpen,
  onClose,
  queue,
  activeEvidenceId,
  isLoading,
  onSelectEvidence,
  onAddGeotaggedDemoCluster,
}: ClusterMapModalProps) {
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const trackLayerRef = useRef<L.LayerGroup | null>(null);
  const conesLayerRef = useRef<L.LayerGroup | null>(null);
  const heatLayerRef = useRef<ModalThermalHeatmapLayer | null>(null);
  const fittedSigRef = useRef<string>('');
  const onSelectRef = useRef(onSelectEvidence);
  onSelectRef.current = onSelectEvidence;

  const [basemap, setBasemap] = useState<BasemapId>(() =>
    document.documentElement.classList.contains('dark') ? 'osm-dark' : 'osm',
  );
  const [showClusters, setShowClusters] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showTrack, setShowTrack] = useState(true);
  const [showBearingCones, setShowBearingCones] = useState(true);
  const [includeAiEstimates, setIncludeAiEstimates] = useState(true);
  const [searchText, setSearchText] = useState('');
  const [mapZoom, setMapZoom] = useState(12);

  const allPoints = useMemo(
    () => extractBatchGeoPoints(queue, includeAiEstimates),
    [queue, includeAiEstimates],
  );

  const filteredPoints = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return allPoints;
    return allPoints.filter(
      (p) =>
        p.fileName.toLowerCase().includes(q) ||
        (p.placeHint ?? '').toLowerCase().includes(q) ||
        p.cameraLabel.toLowerCase().includes(q) ||
        p.confidenceLabel.toLowerCase().includes(q),
    );
  }, [allPoints, searchText]);

  const summary = useMemo(() => computeBatchGeoSummary(filteredPoints), [filteredPoints]);
  const clusters = useMemo(
    () => clusterGeoPointsByZoom(filteredPoints, mapZoom, 54),
    [filteredPoints, mapZoom],
  );

  // Escape key dismissal
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Mount & tear down Leaflet map strictly with modal open lifecycle
  useEffect(() => {
    if (!isOpen) return;
    const el = mapElRef.current;
    if (!el || mapRef.current) return;

    fittedSigRef.current = '';
    const map = L.map(el, {
      center: [47.26331, 11.40098],
      zoom: 12,
      zoomControl: true,
      preferCanvas: true,
    });

    const markersGroup = L.layerGroup().addTo(map);
    const trackGroup = L.layerGroup().addTo(map);
    const conesGroup = L.layerGroup().addTo(map);
    const heatLayer = new ModalThermalHeatmapLayer().addTo(map);

    map.on('zoomend', () => setMapZoom(map.getZoom()));

    mapRef.current = map;
    markersLayerRef.current = markersGroup;
    trackLayerRef.current = trackGroup;
    conesLayerRef.current = conesGroup;
    heatLayerRef.current = heatLayer;

    const t1 = window.setTimeout(() => map.invalidateSize(), 80);
    const t2 = window.setTimeout(() => map.invalidateSize(), 260);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
      trackLayerRef.current = null;
      conesLayerRef.current = null;
      heatLayerRef.current = null;
    };
  }, [isOpen]);

  // Sync basemap tiles
  useEffect(() => {
    const map = mapRef.current;
    if (!isOpen || !map) return;
    if (tileLayerRef.current) map.removeLayer(tileLayerRef.current);
    const cfg = BASEMAPS[basemap];
    const layer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
    layer.bringToBack();
    tileLayerRef.current = layer;
  }, [isOpen, basemap]);

  // Fit bounds when plotted points change
  useEffect(() => {
    const map = mapRef.current;
    if (!isOpen || !map || filteredPoints.length === 0) return;

    const sig = filteredPoints
      .map((p) => `${p.evidenceId}:${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`)
      .join('|');
    if (sig === fittedSigRef.current) return;
    fittedSigRef.current = sig;

    if (filteredPoints.length === 1) {
      map.setView([filteredPoints[0].latitude, filteredPoints[0].longitude], 14, {
        animate: false,
      });
      setMapZoom(14);
    } else {
      const bounds = L.latLngBounds(
        filteredPoints.map((p) => [p.latitude, p.longitude] as [number, number]),
      );
      map.fitBounds(bounds.pad(0.22), { maxZoom: 15, animate: false });
      setMapZoom(map.getZoom());
    }
  }, [isOpen, filteredPoints]);

  // Sync heatmap
  useEffect(() => {
    if (!isOpen) return;
    heatLayerRef.current?.setState(filteredPoints, showHeatmap);
  }, [isOpen, filteredPoints, showHeatmap]);

  // Sync movement path & camera bearing cones
  useEffect(() => {
    const trackLayer = trackLayerRef.current;
    const conesLayer = conesLayerRef.current;
    if (!isOpen || !trackLayer || !conesLayer) return;

    trackLayer.clearLayers();
    conesLayer.clearLayers();

    if (showTrack && filteredPoints.length >= 2) {
      const ordered = [...filteredPoints]
        .filter((p) => p.timestampMs !== null)
        .sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0));
      if (ordered.length >= 2) {
        L.polyline(
          ordered.map((p) => [p.latitude, p.longitude] as [number, number]),
          { color: '#0284c7', weight: 2.5, opacity: 0.85, dashArray: '6 5' },
        ).addTo(trackLayer);
      }
    }

    if (showBearingCones) {
      const coneMeters = mapZoom >= 14 ? 180 : mapZoom >= 12 ? 420 : 950;
      for (const pt of filteredPoints) {
        if (typeof pt.imgDirection !== 'number') continue;
        const left = destinationPointFromBearing(
          pt.latitude,
          pt.longitude,
          pt.imgDirection - 24,
          coneMeters,
        );
        const right = destinationPointFromBearing(
          pt.latitude,
          pt.longitude,
          pt.imgDirection + 24,
          coneMeters,
        );
        L.polygon([[pt.latitude, pt.longitude], left, right], {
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
  }, [isOpen, filteredPoints, showTrack, showBearingCones, mapZoom]);

  // Sync clusters & markers
  useEffect(() => {
    const map = mapRef.current;
    const markersLayer = markersLayerRef.current;
    if (!isOpen || !map || !markersLayer) return;

    markersLayer.clearLayers();

    const itemsToPlot: SpatialGeoCluster[] = showClusters
      ? clusters
      : filteredPoints.map((pt) => ({
          id: `single-${pt.evidenceId}`,
          latitude: pt.latitude,
          longitude: pt.longitude,
          count: 1,
          points: [pt],
          bounds: {
            minLat: pt.latitude,
            maxLat: pt.latitude,
            minLon: pt.longitude,
            maxLon: pt.longitude,
          },
          isSingle: true,
          dominantSource: pt.source,
        }));

    for (const cluster of itemsToPlot) {
      if (!cluster.isSingle) {
        const marker = L.marker([cluster.latitude, cluster.longitude], {
          icon: buildClusterIcon(cluster),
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
                    ${pt.objectUrl ? `<img src="${escapeHtml(pt.objectUrl)}" alt="" style="width:30px;height:30px;object-fit:cover;border-radius:4px;" />` : ''}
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
          icon: buildPinIcon(pt, isActive),
        });

        const popupEl = document.createElement('div');
        popupEl.style.minWidth = '210px';
        popupEl.innerHTML = `
          <div style="display:flex;gap:10px;align-items:flex-start;">
            ${pt.objectUrl ? `<img src="${escapeHtml(pt.objectUrl)}" alt="${escapeHtml(pt.fileName)}" style="width:46px;height:46px;object-fit:cover;border-radius:6px;flex-shrink:0;" />` : ''}
            <div style="min-width:0;flex:1;">
              <div style="font-weight:600;font-size:12px;word-break:break-word;">${escapeHtml(pt.fileName)}</div>
              <div style="font-size:10px;font-family:monospace;opacity:0.8;margin-top:2px;">${pt.latitude.toFixed(5)}, ${pt.longitude.toFixed(5)}</div>
              <div style="font-size:10px;opacity:0.75;margin-top:2px;">${escapeHtml(pt.confidenceLabel)}</div>
              ${pt.timestamp ? `<div style="font-size:10px;font-family:monospace;opacity:0.7;">${escapeHtml(pt.timestamp)}</div>` : ''}
            </div>
          </div>
        `;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Select & Inspect Evidence';
        btn.style.cssText =
          'margin-top:8px;width:100%;padding:5px 8px;border-radius:5px;border:none;background:#0369a1;color:#fff;font-size:11px;font-weight:600;cursor:pointer;';
        btn.onclick = () => {
          onSelectRef.current(pt.evidenceId);
        };
        popupEl.appendChild(btn);

        marker.bindPopup(popupEl);
        marker.addTo(markersLayer);
      }
    }
  }, [isOpen, clusters, filteredPoints, showClusters, activeEvidenceId]);

  if (!isOpen) return null;

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map || filteredPoints.length === 0) return;
    if (filteredPoints.length === 1) {
      map.flyTo([filteredPoints[0].latitude, filteredPoints[0].longitude], 14, {
        duration: 0.4,
      });
    } else {
      const bounds = L.latLngBounds(
        filteredPoints.map((p) => [p.latitude, p.longitude] as [number, number]),
      );
      map.fitBounds(bounds.pad(0.22), { maxZoom: 15 });
    }
  };

  const handleFlyTo = (pt: BatchGeoPoint) => {
    onSelectEvidence(pt.evidenceId);
    mapRef.current?.flyTo([pt.latitude, pt.longitude], Math.max(mapZoom, 15), {
      duration: 0.45,
    });
  };

  const handleExportGeoJson = () => {
    const geojson = exportBatchGeoJson(filteredPoints);
    triggerFileDownload(
      geojson,
      `lenstrace_cluster_map_${new Date().toISOString().slice(0, 10)}.geojson`,
      'application/geo+json;charset=utf-8',
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cluster-map-modal-title"
      data-testid="standalone-cluster-map-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-[2px] p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-card w-full max-w-[1320px] h-[88vh] max-h-[820px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="cluster-map-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2"
            >
              <MapPin className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
              Interactive GPS Cluster Map (All Extracted Coordinates)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
              {summary.totalPoints} plotted ({summary.exifCount} EXIF GPS
              {summary.aiEstimateCount > 0 ? ` · ${summary.aiEstimateCount} AI estimates` : ''}
              {summary.manualCount > 0 ? ` · ${summary.manualCount} manual` : ''}) ·{' '}
              {clusters.length} {clusters.length === 1 ? 'cluster' : 'clusters'} at Z{mapZoom}
              {summary.totalTrackDistanceKm > 0 ? ` · Span ${summary.totalTrackDistanceKm} km` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onAddGeotaggedDemoCluster}
              disabled={isLoading}
              data-testid="modal-map-add-demo-cluster"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Add Geotagged Cluster (+4)
            </button>
            <button
              type="button"
              onClick={handleFitAll}
              disabled={filteredPoints.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              Fit All
            </button>
            <button
              type="button"
              onClick={handleExportGeoJson}
              disabled={filteredPoints.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 rounded-md cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              GeoJSON
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cluster map modal"
              data-testid="cluster-map-modal-close"
              className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Layer Controls Toolbar */}
        <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
            {(Object.keys(BASEMAPS) as BasemapId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setBasemap(id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                  basemap === id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {BASEMAPS[id].label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowClusters((v) => !v)}
              aria-pressed={showClusters}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-medium cursor-pointer ${
                showClusters
                  ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              Clusters
            </button>
            <button
              type="button"
              onClick={() => setShowHeatmap((v) => !v)}
              aria-pressed={showHeatmap}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-medium cursor-pointer ${
                showHeatmap
                  ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Flame className="w-3.5 h-3.5" aria-hidden="true" />
              Heatmap
            </button>
            <button
              type="button"
              onClick={() => setShowTrack((v) => !v)}
              aria-pressed={showTrack}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-medium cursor-pointer ${
                showTrack
                  ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Route className="w-3.5 h-3.5" aria-hidden="true" />
              Track
            </button>
            <button
              type="button"
              onClick={() => setShowBearingCones((v) => !v)}
              aria-pressed={showBearingCones}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-medium cursor-pointer ${
                showBearingCones
                  ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              Bearings
            </button>
            <label className="inline-flex items-center gap-1.5 pl-1 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeAiEstimates}
                onChange={(e) => setIncludeAiEstimates(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-sky-700"
              />
              <span>AI GPS</span>
            </label>
          </div>
        </div>

        {/* Main Split Body: Full Leaflet Map + Extracted Coordinates Rail */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          <div className="relative flex-1 min-h-[340px]">
            <div
              ref={mapElRef}
              data-testid="modal-leaflet-cluster-canvas"
              data-point-count={filteredPoints.length}
              data-cluster-count={clusters.length}
              className={`lenstrace-leaflet-map w-full h-full bg-slate-100 dark:bg-slate-950 ${
                BASEMAPS[basemap].darkFilter ? 'map-dark-tiles' : ''
              }`}
            />
            {filteredPoints.length === 0 && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-900/45 p-6">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-5 max-w-sm text-center space-y-2.5 shadow-lg">
                  <MapPin className="w-6 h-6 mx-auto text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    No matching GPS coordinates
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Upload geotagged photos, run AI geolocation, or click Add Geotagged Cluster (+4) to plot multi-point field pins.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Right Coordinate Index Sidebar */}
          <aside className="w-full lg:w-[320px] xl:w-[350px] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 flex flex-col bg-white dark:bg-slate-900 min-h-0 max-h-[240px] lg:max-h-none">
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Extracted Coordinates ({filteredPoints.length})
                </span>
                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  Click to fly
                </span>
              </div>
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Filter filename, city, camera..."
                  aria-label="Filter plotted GPS coordinates"
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 p-1.5">
              {filteredPoints.map((pt, idx) => {
                const isActive = pt.evidenceId === activeEvidenceId;
                return (
                  <button
                    key={pt.evidenceId}
                    type="button"
                    onClick={() => handleFlyTo(pt)}
                    className={`w-full p-2 rounded-md flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 border border-transparent'
                    }`}
                  >
                    <span className="text-[10px] font-mono text-slate-400 w-4 shrink-0 tabular-nums">
                      {idx + 1}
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
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {pt.fileName}
                      </div>
                      <div className="text-[10px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {pt.latitude.toFixed(5)}, {pt.longitude.toFixed(5)}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {pt.confidenceLabel}
                        {pt.imgDirection !== undefined ? ` · ${pt.imgDirection.toFixed(0)}°` : ''}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
              <span className="text-sky-700 dark:text-sky-400">● EXIF GPS</span>
              <span className="text-violet-700 dark:text-violet-400">● AI GPS</span>
              <span className="text-teal-700 dark:text-teal-400">● Manual</span>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
