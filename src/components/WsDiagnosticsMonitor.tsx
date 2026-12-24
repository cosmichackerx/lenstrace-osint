import { useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Download,
  HeartPulse,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Send,
  Server,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DiagnosticsSocketState } from '../hooks/useDiagnosticsSocket';
import { formatUptime, type ServerLogLevel } from '../utils/wsTelemetry';
import { triggerFileDownload } from '../utils/reportExporter';

interface WsDiagnosticsMonitorProps {
  diagnostics: DiagnosticsSocketState;
}

export function WsDiagnosticsMonitor({ diagnostics }: WsDiagnosticsMonitorProps) {
  const [logLevelFilter, setLogLevelFilter] = useState<'all' | ServerLogLevel>('all');
  const [logSearch, setLogSearch] = useState('');
  const [selectedHeartbeatId, setSelectedHeartbeatId] = useState<string | null>(null);

  const {
    status,
    wsUrl,
    latencyMs,
    latencyStats,
    activeSockets,
    activeThreads,
    serverThreads,
    clientThreads,
    uptimeSec,
    memoryMb,
    heartbeatCount,
    reconnectAttempts,
    paused,
    latencySeries,
    heartbeats,
    serverLogs,
    pipelineEvents,
    sendPingNow,
    reconnectNow,
    togglePaused,
    clearStreams,
  } = diagnostics;

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return serverLogs
      .filter((entry) => {
        if (logLevelFilter !== 'all' && entry.level !== logLevelFilter) return false;
        if (!q) return true;
        return (
          entry.message.toLowerCase().includes(q) ||
          entry.source.toLowerCase().includes(q) ||
          (entry.route ?? '').toLowerCase().includes(q)
        );
      })
      .slice()
      .reverse();
  }, [serverLogs, logLevelFilter, logSearch]);

  const recentHeartbeats = useMemo(() => heartbeats.slice().reverse(), [heartbeats]);
  const recentPipeline = useMemo(() => pipelineEvents.slice().reverse(), [pipelineEvents]);

  const activeHeartbeat =
    recentHeartbeats.find((hb) => hb.id === selectedHeartbeatId) ?? recentHeartbeats[0] ?? null;

  const handleExportTelemetry = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      wsUrl,
      status,
      latencyStats,
      activeSockets,
      activeThreads,
      serverThreads,
      clientThreads,
      uptimeSec,
      memoryMb,
      heartbeatCount,
      latencySeries,
      heartbeats,
      pipelineEvents,
      serverLogs,
    };
    triggerFileDownload(
      JSON.stringify(payload, null, 2),
      `lenstrace_ws_diagnostics_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`,
      'application/json;charset=utf-8',
    );
  };

  return (
    <div className="space-y-4" data-testid="ws-diagnostics-monitor">
      {/* Top Diagnostics Control & Connection Health Bar */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Radio className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                WebSocket Live-Streaming Diagnostics Monitor
              </h2>
              <span
                data-testid="diag-connection-badge"
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-mono rounded border ${
                  status === 'connected'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                    : status === 'reconnecting' || status === 'connecting'
                      ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                      : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300'
                }`}
              >
                {status === 'connected' ? (
                  <Wifi className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <WifiOff className="w-3 h-3" aria-hidden="true" />
                )}
                {status.toUpperCase()}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={sendPingNow}
              disabled={status !== 'connected'}
              data-testid="diag-ping-now"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md cursor-pointer transition-colors"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Ping Now
            </button>
            <button
              type="button"
              onClick={reconnectNow}
              data-testid="diag-reconnect"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reconnect
            </button>
            <button
              type="button"
              onClick={togglePaused}
              aria-pressed={paused}
              data-testid="diag-toggle-pause"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md cursor-pointer transition-colors"
            >
              {paused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  Resume
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                  Pause
                </>
              )}
            </button>
            <button
              type="button"
              onClick={clearStreams}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer transition-colors"
              title="Clear local stream buffers"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Clear
            </button>
            <button
              type="button"
              onClick={handleExportTelemetry}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export JSON
            </button>
            </div>
          </div>
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 break-all">
            Endpoint: {wsUrl} · Uptime {formatUptime(uptimeSec)} · RSS {memoryMb.toFixed(1)} MB
            {reconnectAttempts > 0 ? ` · Reconnect retries: ${reconnectAttempts}` : ''}
          </p>
        </div>

        {/* Key Telemetry Metrics */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950">
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              Live Socket Latency
            </div>
            <div
              data-testid="diag-metric-latency"
              className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100"
            >
              {latencyMs !== null ? `${latencyMs} ms` : 'Measuring...'}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              avg {latencyStats.avgMs ?? '--'}ms · jitter {latencyStats.jitterMs ?? '--'}ms
            </div>
          </div>

          <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950">
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              Processing Threads
            </div>
            <div
              data-testid="diag-metric-threads"
              className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100"
            >
              {activeThreads} Active
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              Server API: {serverThreads} · Client Workers: {clientThreads}
            </div>
          </div>

          <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950">
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <HeartPulse className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Socket Heartbeats
            </div>
            <div
              data-testid="diag-metric-heartbeats"
              className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100"
            >
              {heartbeatCount} Frames
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {activeSockets} connected {activeSockets === 1 ? 'client' : 'clients'}
            </div>
          </div>

          <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950">
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              Server Telemetry
            </div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {memoryMb > 0 ? `${memoryMb.toFixed(1)} MB` : '--'}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {serverLogs.length} logs · {pipelineEvents.length} pipeline events
            </div>
          </div>
        </div>

        {/* Live Recharts RTT Latency & Active Threads Telemetry Chart */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3.5 bg-slate-50/60 dark:bg-slate-950">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Real-Time WebSocket RTT Latency (ms) &amp; Active Threads
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              min {latencyStats.minMs ?? '--'}ms / max {latencyStats.maxMs ?? '--'}ms
            </div>
          </div>
          <div className="h-44 w-full" data-testid="diag-latency-chart">
            {latencySeries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={latencySeries} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="wsLatencyFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0284c7" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#0284c7" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} />
                  <XAxis
                    dataKey="timeLabel"
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    minTickGap={24}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    unit="ms"
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '6px',
                      fontSize: '11px',
                      color: '#f8fafc',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="latencyMs"
                    name="RTT Latency (ms)"
                    stroke="#0284c7"
                    strokeWidth={2}
                    fill="url(#wsLatencyFill)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs font-mono text-slate-500">
                Awaiting first WebSocket ping/pong probe...
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Two-Column Diagnostic Streams: Incoming Forensic Pipeline Telemetry + Raw Socket Heartbeats */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* 1. Incoming Forensic Pipeline Telemetry */}
        <section
          data-testid="diag-pipeline-feed"
          className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden flex flex-col"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              Incoming Forensic Pipeline Telemetry ({recentPipeline.length})
            </h3>
            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
              Stages 1–6 · Live WS Bus
            </span>
          </div>
          <div className="p-3 bg-slate-950 text-slate-200 font-mono text-[11px] h-72 overflow-y-auto space-y-1.5">
            {recentPipeline.length === 0 ? (
              <div className="text-slate-500 py-8 text-center">
                No pipeline telemetry emitted yet. Run AutoPilot Reverse Image, Vision OCR, or Stage 6 AI Handoff to observe live forensic stage telemetry.
              </div>
            ) : (
              recentPipeline.map((evt) => (
                <div
                  key={evt.id}
                  className="p-2 rounded bg-slate-900/90 border border-slate-800/80 space-y-0.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500 tabular-nums">
                        {evt.ts.slice(11, 19)}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-sky-950 text-sky-300 border border-sky-800/70">
                        {evt.stage}
                      </span>
                      <span
                        className={`text-[10px] uppercase font-semibold ${
                          evt.action === 'done'
                            ? 'text-emerald-400'
                            : evt.action === 'error'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {evt.action}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums flex items-center gap-2">
                      {evt.provider && <span>{evt.provider}</span>}
                      {typeof evt.progressPct === 'number' && <span>{evt.progressPct}%</span>}
                      {typeof evt.charsStreamed === 'number' && (
                        <span>{evt.charsStreamed} chars</span>
                      )}
                      {typeof evt.durationMs === 'number' && <span>{evt.durationMs}ms</span>}
                    </div>
                  </div>
                  <div className="text-slate-200 leading-relaxed break-words">
                    {evt.message}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* 2. Raw Socket Heartbeats */}
        <section
          data-testid="diag-heartbeat-feed"
          className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden flex flex-col"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <HeartPulse className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Raw Socket Heartbeats ({recentHeartbeats.length})
            </h3>
            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
              ping / pong / heartbeat frames
            </span>
          </div>
          <div className="p-3 bg-slate-950 text-slate-200 font-mono text-[11px] h-72 overflow-y-auto space-y-2">
            {activeHeartbeat && (
              <div className="p-2 rounded bg-slate-900 border border-sky-900/70">
                <div className="text-[10px] text-sky-400 uppercase tracking-wider mb-1">
                  Latest / Selected Raw Frame ({activeHeartbeat.kind.toUpperCase()} #{activeHeartbeat.seq})
                </div>
                <pre className="text-[10px] text-emerald-300/90 whitespace-pre-wrap break-all leading-relaxed">
                  {activeHeartbeat.rawJson}
                </pre>
              </div>
            )}

            <div className="space-y-1">
              {recentHeartbeats.slice(0, 24).map((hb) => (
                <button
                  key={hb.id}
                  type="button"
                  onClick={() => setSelectedHeartbeatId(hb.id)}
                  className={`w-full text-left px-2 py-1.5 rounded border transition-colors flex flex-wrap items-center justify-between gap-2 cursor-pointer ${
                    activeHeartbeat?.id === hb.id
                      ? 'bg-sky-950/70 border-sky-700 text-sky-100'
                      : 'bg-slate-900/70 border-slate-800/80 text-slate-300 hover:bg-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-2 tabular-nums">
                    <span className="text-slate-500">{hb.ts.slice(11, 19)}</span>
                    <span
                      className={`uppercase font-semibold ${
                        hb.kind === 'pong'
                          ? 'text-emerald-400'
                          : hb.kind === 'heartbeat'
                            ? 'text-sky-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {hb.kind}
                    </span>
                    <span className="text-slate-400">#{hb.seq}</span>
                  </div>
                  <div className="flex items-center gap-2.5 text-[10px] text-slate-400 tabular-nums">
                    {hb.latencyMs !== null && (
                      <span className="text-emerald-300">RTT {hb.latencyMs}ms</span>
                    )}
                    <span>thr:{hb.activeThreads}</span>
                    <span>rss:{hb.memoryMb}MB</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* 3. Live Server Log Stream */}
      <section
        data-testid="diag-server-logs"
        className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
            Live Server Log Stream ({filteredLogs.length})
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter server logs by severity"
              className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded text-[11px] font-mono"
            >
              {(['all', 'info', 'warn', 'error'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLogLevelFilter(lvl)}
                  aria-pressed={logLevelFilter === lvl}
                  className={`px-2 py-0.5 rounded uppercase cursor-pointer transition-colors ${
                    logLevelFilter === lvl
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter server logs..."
                aria-label="Filter server logs"
                className="pl-7 pr-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 w-48"
              />
            </div>
          </div>
        </div>

        <div className="p-3 bg-slate-950 text-slate-200 font-mono text-[11px] max-h-64 overflow-y-auto space-y-1">
          {filteredLogs.length === 0 ? (
            <div className="text-slate-500 py-6 text-center">
              No matching server log entries.
            </div>
          ) : (
            filteredLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 py-1 border-b border-slate-900 last:border-b-0"
              >
                <span className="text-slate-500 tabular-nums shrink-0">
                  {log.ts.slice(11, 19)}
                </span>
                <span
                  className={`uppercase font-semibold w-11 shrink-0 ${
                    log.level === 'error'
                      ? 'text-rose-400'
                      : log.level === 'warn'
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                  }`}
                >
                  {log.level}
                </span>
                <span className="px-1.5 py-0.2 rounded bg-slate-800 text-sky-300 text-[10px] uppercase shrink-0">
                  {log.source}
                </span>
                <span className="text-slate-200 flex-1 min-w-[200px] break-words">
                  {log.message}
                </span>
                {typeof log.durationMs === 'number' && (
                  <span className="text-slate-500 tabular-nums shrink-0">
                    {log.durationMs}ms
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
