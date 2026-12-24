import { useMemo, useState } from 'react';
import {
  Camera,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  MapPin,
  Network,
  QrCode,
  RotateCcw,
  Search,
  Tag,
  UserSearch,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { EvidenceItem } from '../types/osint';
import {
  buildBatchPivotGraph,
  buildHandleLookupLinks,
  type PivotNodeType,
} from '../utils/pivotGraph';
import { HashComparisonMatrix } from './HashComparisonMatrix';
import { RadarSweepBadge, WorkspaceHeaderRadarBar } from './RadarSweepBadge';

interface PivotGraphPanelProps {
  queue: EvidenceItem[];
  activeEvidenceId: string | null;
  onSelectEvidence: (id: string) => void;
  onLoadAllSamples: () => void;
  onSynthesizeDuplicateAndCrop?: () => void;
  isLoading: boolean;
  isTelemetryActive?: boolean;
}

const NODE_COLORS: Record<
  PivotNodeType,
  { fill: string; stroke: string; badge: string; label: string }
> = {
  photo: {
    fill: '#0369a1',
    stroke: '#38bdf8',
    badge: 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800',
    label: 'Evidence Photo',
  },
  camera: {
    fill: '#475569',
    stroke: '#94a3b8',
    badge: 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700',
    label: 'Camera / Origin',
  },
  gps: {
    fill: '#047857',
    stroke: '#34d399',
    badge: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    label: 'GPS Cluster',
  },
  entity: {
    fill: '#b45309',
    stroke: '#fbbf24',
    badge: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    label: 'OCR / Keyword',
  },
  code: {
    fill: '#6d28d9',
    stroke: '#a78bfa',
    badge: 'bg-violet-50 dark:bg-violet-950/50 text-violet-800 dark:text-violet-300 border-violet-200 dark:border-violet-800',
    label: 'QR / Code',
  },
  handle: {
    fill: '#be123c',
    stroke: '#fb7185',
    badge: 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    label: 'Author / Handle',
  },
};

export function PivotGraphPanel({
  queue,
  activeEvidenceId,
  onSelectEvidence,
  onLoadAllSamples,
  onSynthesizeDuplicateAndCrop,
  isLoading,
  isTelemetryActive = false,
}: PivotGraphPanelProps) {
  const graph = useMemo(() => buildBatchPivotGraph(queue), [queue]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hiddenTypes, setHiddenTypes] = useState<Set<PivotNodeType>>(new Set());
  const [zoom, setZoom] = useState(1);
  const [customHandle, setCustomHandle] = useState('');

  const toggleType = (type: PivotNodeType) => {
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  const visibleNodes = useMemo(
    () => graph.nodes.filter((n) => !hiddenTypes.has(n.type)),
    [graph.nodes, hiddenTypes],
  );
  const visibleNodeIds = useMemo(
    () => new Set(visibleNodes.map((n) => n.id)),
    [visibleNodes],
  );
  const visibleEdges = useMemo(
    () =>
      graph.edges.filter(
        (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target),
      ),
    [graph.edges, visibleNodeIds],
  );

  const selectedNode = useMemo(() => {
    if (selectedNodeId) {
      const found = visibleNodes.find((n) => n.id === selectedNodeId);
      if (found) return found;
    }
    return (
      visibleNodes.find((n) => n.id === `photo:${activeEvidenceId}`) ||
      visibleNodes[0] ||
      null
    );
  }, [selectedNodeId, visibleNodes, activeEvidenceId]);

  const connectedToSelected = useMemo(() => {
    if (!selectedNode) return new Set<string>();
    const set = new Set<string>([selectedNode.id]);
    for (const e of visibleEdges) {
      if (e.source === selectedNode.id) set.add(e.target);
      if (e.target === selectedNode.id) set.add(e.source);
    }
    return set;
  }, [selectedNode, visibleEdges]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, (typeof visibleNodes)[number]>();
    visibleNodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [visibleNodes]);

  const customHandleLinks = useMemo(
    () => (customHandle.trim() ? buildHandleLookupLinks(customHandle) : []),
    [customHandle],
  );

  const renderTypeIcon = (type: PivotNodeType) => {
    switch (type) {
      case 'photo':
        return <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />;
      case 'camera':
        return <Camera className="w-3.5 h-3.5" aria-hidden="true" />;
      case 'gps':
        return <MapPin className="w-3.5 h-3.5" aria-hidden="true" />;
      case 'code':
        return <QrCode className="w-3.5 h-3.5" aria-hidden="true" />;
      case 'handle':
        return <UserSearch className="w-3.5 h-3.5" aria-hidden="true" />;
      default:
        return <Tag className="w-3.5 h-3.5" aria-hidden="true" />;
    }
  };

  return (
    <div data-testid="pivot-graph-panel" className="space-y-6">
      {/* Header */}
      <section className="surface-card relative overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <WorkspaceHeaderRadarBar active={isTelemetryActive} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <RadarSweepBadge
              size="md"
              active={isTelemetryActive}
              label="Entity and Pivot Graph active radar"
            />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Entity Pivot Graph &amp; SHA-256 / MD5 Hash Matrix
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Side-by-side SHA-256 &amp; MD5 cryptographic hash comparison across every queue image, plus an interactive relationship graph linking cameras, GPS clusters, OCR signs, QR payloads, and author handles.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {queue.length < 3 && (
              <button
                type="button"
                data-testid="pivot-graph-load-all-samples"
                onClick={onLoadAllSamples}
                disabled={isLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                Load All 3 Samples
              </button>
            )}
          </div>
        </div>

        {/* Metrics & Layer Filter Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {(Object.keys(NODE_COLORS) as PivotNodeType[]).map((type) => {
              const hidden = hiddenTypes.has(type);
              const count = graph.nodes.filter((n) => n.type === type).length;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => toggleType(type)}
                  aria-pressed={!hidden}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                    hidden
                      ? 'bg-slate-100 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-400 line-through'
                      : NODE_COLORS[type].badge
                  }`}
                >
                  {renderTypeIcon(type)}
                  {NODE_COLORS[type].label} ({count})
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            <span>{graph.stats.photoCount} photos</span>
            <span>·</span>
            <span>{graph.stats.entityCount} clues</span>
            <span>·</span>
            <span>{graph.stats.edgeCount} links</span>
            <span>·</span>
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
              {graph.stats.sharedHubCount} shared hubs
            </span>
          </div>
        </div>
      </section>

      {/* Dedicated Side-by-Side SHA-256 & MD5 Cryptographic Hash Comparison Matrix */}
      <HashComparisonMatrix
        queue={queue}
        activeEvidenceId={activeEvidenceId}
        onSelectEvidence={onSelectEvidence}
        onLoadAllSamples={onLoadAllSamples}
        onSynthesizeDuplicateAndCrop={onSynthesizeDuplicateAndCrop}
        isLoading={isLoading}
      />

      {/* Interactive SVG Node-Link Graph + Selected Node Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-8 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Network className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              Interactive Link Canvas (click any node to inspect)
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Zoom out graph"
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="text-[11px] font-mono text-slate-500 w-10 text-center tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in graph"
                onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Reset graph zoom"
                onClick={() => setZoom(1)}
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="w-full overflow-auto rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950">
            <svg
              data-testid="pivot-graph-svg"
              viewBox="0 0 920 500"
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="w-full h-[430px] block transition-transform duration-150"
              role="img"
              aria-label="Interactive OSINT entity and evidence relationship graph"
            >
              {/* Subtle tactical dot grid */}
              <defs>
                <pattern id="pivot-grid" width="28" height="28" patternUnits="userSpaceOnUse">
                  <circle cx="1.5" cy="1.5" r="0.8" fill="#1e293b" />
                </pattern>
              </defs>
              <rect width="920" height="500" fill="url(#pivot-grid)" />

              {/* Edges */}
              {visibleEdges.map((edge) => {
                const src = nodeMap.get(edge.source);
                const tgt = nodeMap.get(edge.target);
                if (!src || !tgt) return null;
                const isHighlighted =
                  selectedNode &&
                  (edge.source === selectedNode.id || edge.target === selectedNode.id);
                const mx = (src.x + tgt.x) / 2;
                const my = (src.y + tgt.y) / 2;
                return (
                  <g key={edge.id}>
                    <line
                      x1={src.x}
                      y1={src.y}
                      x2={tgt.x}
                      y2={tgt.y}
                      stroke={isHighlighted ? '#38bdf8' : edge.strength === 'strong' ? '#475569' : '#334155'}
                      strokeWidth={isHighlighted ? 2.2 : edge.strength === 'strong' ? 1.4 : 1}
                      strokeDasharray={edge.strength === 'weak' ? '4 3' : undefined}
                      opacity={selectedNode && !isHighlighted ? 0.25 : 0.9}
                    />
                    {isHighlighted && (
                      <text
                        x={mx}
                        y={my - 4}
                        textAnchor="middle"
                        fill="#bae6fd"
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        {edge.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Nodes */}
              {visibleNodes.map((node) => {
                const palette = NODE_COLORS[node.type];
                const isSelected = selectedNode?.id === node.id;
                const isNeighbor = connectedToSelected.has(node.id);
                const radius =
                  node.type === 'photo'
                    ? 22
                    : node.evidenceIds.length > 1
                      ? 18
                      : 14;

                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => setSelectedNodeId(node.id)}
                    style={{ cursor: 'pointer' }}
                    opacity={selectedNode && !isNeighbor ? 0.35 : 1}
                  >
                    {isSelected && (
                      <circle
                        r={radius + 6}
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="2"
                        strokeDasharray="3 2"
                      />
                    )}
                    <circle
                      r={radius}
                      fill={palette.fill}
                      stroke={palette.stroke}
                      strokeWidth={isSelected ? 2.5 : 1.5}
                    />
                    <text
                      y={3}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="9"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      {node.type === 'photo'
                        ? 'IMG'
                        : node.type === 'gps'
                          ? 'GPS'
                          : node.type === 'camera'
                            ? 'CAM'
                            : node.type === 'code'
                              ? node.sublabel.startsWith('QR')
                                ? 'QR'
                                : node.sublabel.startsWith('BAR')
                                  ? 'BAR'
                                  : 'TXT'
                              : node.type === 'handle'
                                ? '@'
                                : 'TAG'}
                    </text>
                    <text
                      y={radius + 14}
                      textAnchor="middle"
                      fill="#e2e8f0"
                      fontSize="10.5"
                      fontWeight={isSelected ? '700' : '500'}
                    >
                      {node.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        {/* Selected Node Inspector */}
        <section className="xl:col-span-4 surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Node Inspector
            </h2>
          </div>

          {selectedNode ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono rounded border ${
                    NODE_COLORS[selectedNode.type].badge
                  }`}
                >
                  {renderTypeIcon(selectedNode.type)}
                  {NODE_COLORS[selectedNode.type].label}
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  {selectedNode.degree} link{selectedNode.degree === 1 ? '' : 's'}
                </span>
              </div>

              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                  {selectedNode.label}
                </div>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5 break-all">
                  {selectedNode.sublabel}
                </div>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Linked Evidence ({selectedNode.evidenceIds.length})
                </div>
                <div className="space-y-1.5">
                  {selectedNode.evidenceIds.map((evId) => {
                    const ev = queue.find((q) => q.id === evId);
                    if (!ev) return null;
                    return (
                      <button
                        key={evId}
                        type="button"
                        onClick={() => onSelectEvidence(evId)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-left text-xs cursor-pointer transition-colors ${
                          evId === activeEvidenceId
                            ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-400 text-sky-900 dark:text-sky-200 font-medium'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-sky-300'
                        }`}
                      >
                        <span className="truncate">{ev.name}</span>
                        <span className="text-[10px] font-mono text-sky-700 dark:text-sky-400 shrink-0">
                          Focus
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5">
                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(`"${selectedNode.label}"`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 rounded hover:bg-sky-100"
                >
                  Google Exact
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
                {selectedNode.type === 'handle' && (
                  <a
                    href={`https://whatsmyname.app/?q=${encodeURIComponent(selectedNode.label)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded hover:bg-rose-100"
                  >
                    WhatsMyName
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Click any node on the canvas to inspect its links.</p>
          )}
        </section>
      </div>

      {/* Username / Handle & Brand Pivot Launcher (WhatsMyName / Sherlock Style) */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <UserSearch className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              Username, Author &amp; Brand Handle Pivot (WhatsMyName / Sherlock Style)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Auto-extracted from EXIF Artist, Copyright, OCR @handles, and corporate logos — or test any suspect handle across 10 OSINT platforms.
            </p>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-60">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                type="text"
                aria-label="Test custom username or brand handle"
                data-testid="custom-handle-pivot-input"
                value={customHandle}
                onChange={(e) => setCustomHandle(e.target.value)}
                placeholder="Enter @handle or brand..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        {customHandleLinks.length > 0 && (
          <div className="p-3 rounded-md border border-sky-200 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/30 space-y-2">
            <div className="text-xs font-semibold text-sky-900 dark:text-sky-200">
              Custom Handle Pivots for <span className="font-mono">{customHandle.trim()}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {customHandleLinks.map((pl) => (
                <a
                  key={pl.platform}
                  href={pl.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-sky-400 text-slate-800 dark:text-slate-200 rounded"
                >
                  {pl.platform}
                  <ExternalLink className="w-2.5 h-2.5 text-slate-400" aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>
        )}

        {graph.handles.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {graph.handles.map((cand) => (
              <div
                key={`${cand.evidenceId}-${cand.handle}`}
                className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2.5"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {cand.handle}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {cand.source}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cand.platforms.slice(0, 8).map((pl) => (
                    <a
                      key={pl.platform}
                      href={pl.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={pl.queryHint}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-sky-400 text-slate-700 dark:text-slate-200 rounded transition-colors"
                    >
                      {pl.platform}
                      <ExternalLink className="w-2.5 h-2.5 text-slate-400" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No author credits or @handles detected in current queue yet. Enter any username above to launch multi-platform checks.
          </p>
        )}
      </section>
    </div>
  );
}
