import { AnimatePresence, motion } from 'motion/react';
import { Activity, Cpu, Radio, Wifi, WifiOff } from 'lucide-react';
import type { DiagnosticsSocketState } from '../hooks/useDiagnosticsSocket';

interface LiveStatusTickerBarProps {
  diagnostics: DiagnosticsSocketState;
  onOpenDiagnostics: () => void;
}

export function LiveStatusTickerBar({
  diagnostics,
  onOpenDiagnostics,
}: LiveStatusTickerBarProps) {
  const {
    status,
    latencyMs,
    activeThreads,
    serverThreads,
    clientThreads,
    activeSockets,
    heartbeatCount,
    latestTickerMessage,
    latencySeries,
  } = diagnostics;

  const isConnected = status === 'connected';
  const isReconnecting = status === 'reconnecting' || status === 'connecting';

  const healthColor = isConnected
    ? 'text-emerald-400'
    : isReconnecting
      ? 'text-amber-400'
      : 'text-rose-400';

  const dotColor = isConnected
    ? 'bg-emerald-400'
    : isReconnecting
      ? 'bg-amber-400'
      : 'bg-rose-500';

  const statusLabel = isConnected
    ? 'WS LIVE'
    : status === 'connecting'
      ? 'WS CONNECTING'
      : status === 'reconnecting'
        ? 'WS RECONNECTING'
        : 'WS OFFLINE';

  // Last 8 RTT bars for compact visual signal meter
  const miniBars = latencySeries.slice(-8);
  const maxBarMs = Math.max(40, ...miniBars.map((p) => p.latencyMs));

  return (
    <div
      data-testid="header-live-ticker"
      aria-label="Live WebSocket stream status ticker"
      className="bg-slate-950 text-slate-200 border-b border-slate-800/90"
    >
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 min-h-8 py-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-mono">
        {/* Left: Socket Health + Measured RTT Latency + Active Processing Threads */}
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 shrink-0">
          {/* Socket Health */}
          <div
            className="inline-flex items-center gap-1.5"
            data-testid="ticker-ws-health"
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              {isConnected && (
                <motion.span
                  animate={{ scale: [1, 2, 1], opacity: [0.75, 0, 0.75] }}
                  transition={{ repeat: Infinity, duration: 2, ease: 'easeInOut' }}
                  className="absolute inline-flex h-full w-full rounded-full bg-emerald-400"
                />
              )}
              <span className={`relative inline-flex rounded-full h-2 w-2 ${dotColor}`} />
            </span>
            {isConnected ? (
              <Wifi className="w-3 h-3 text-emerald-400" aria-hidden="true" />
            ) : (
              <WifiOff className="w-3 h-3 text-amber-400" aria-hidden="true" />
            )}
            <span className={`font-semibold tracking-wide ${healthColor}`}>
              {statusLabel}
            </span>
            <span className="text-slate-500 hidden sm:inline">
              ({activeSockets} {activeSockets === 1 ? 'sock' : 'socks'})
            </span>
          </div>

          <span className="text-slate-700" aria-hidden="true">
            |
          </span>

          {/* Latency + Micro Signal Bars */}
          <div
            className="inline-flex items-center gap-1.5 tabular-nums"
            data-testid="ticker-latency"
            title={`Measured WebSocket ping RTT · ${heartbeatCount} heartbeats received`}
          >
            <Activity className="w-3 h-3 text-sky-400" aria-hidden="true" />
            <span className="text-slate-400">RTT</span>
            <span
              className={
                latencyMs === null
                  ? 'text-slate-400'
                  : latencyMs < 80
                    ? 'text-emerald-300 font-semibold'
                    : latencyMs < 200
                      ? 'text-amber-300 font-semibold'
                      : 'text-rose-300 font-semibold'
              }
            >
              {latencyMs !== null ? `${latencyMs}ms` : '--'}
            </span>
            {miniBars.length > 0 && (
              <span
                className="hidden md:inline-flex items-end gap-0.5 h-3 ml-0.5"
                aria-hidden="true"
              >
                {miniBars.map((pt, i) => {
                  const pct = Math.max(22, Math.min(100, Math.round((pt.latencyMs / maxBarMs) * 100)));
                  return (
                    <span
                      key={`${pt.ts}-${i}`}
                      style={{ height: `${pct}%` }}
                      className={`w-0.5 rounded-t ${
                        pt.latencyMs < 80
                          ? 'bg-emerald-400/80'
                          : pt.latencyMs < 200
                            ? 'bg-amber-400/80'
                            : 'bg-rose-400/80'
                      }`}
                    />
                  );
                })}
              </span>
            )}
          </div>

          <span className="text-slate-700" aria-hidden="true">
            |
          </span>

          {/* Real-Time Processing Threads */}
          <div
            className="inline-flex items-center gap-1.5 tabular-nums"
            data-testid="ticker-threads"
            title={`Server API threads: ${serverThreads} · Client forensic workers: ${clientThreads}`}
          >
            <Cpu
              className={`w-3 h-3 ${
                activeThreads > 0 ? 'text-sky-400 animate-spin' : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
            <span className="text-slate-400">THREADS</span>
            <span
              className={`font-semibold ${
                activeThreads > 0 ? 'text-sky-300' : 'text-slate-200'
              }`}
            >
              {activeThreads} active
            </span>
            <span className="hidden lg:inline text-slate-500">
              (srv:{serverThreads} · cli:{clientThreads})
            </span>
          </div>
        </div>

        {/* Center/Right: Animated Rolling Telemetry Ticker + Open Diagnostics Button */}
        <div className="flex items-center gap-3 min-w-0 flex-1 justify-end">
          <div className="hidden md:flex items-center gap-2 min-w-0 max-w-md lg:max-w-lg overflow-hidden">
            <Radio
              className={`w-3 h-3 shrink-0 ${
                activeThreads > 0 ? 'text-emerald-400 animate-pulse' : 'text-sky-400'
              }`}
              aria-hidden="true"
            />
            <div className="relative h-4 min-w-0 flex-1 overflow-hidden">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={latestTickerMessage}
                  initial={{ y: 10, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -10, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="truncate text-slate-300"
                  title={latestTickerMessage}
                >
                  {latestTickerMessage}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenDiagnostics}
            data-testid="ticker-open-diagnostics"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-sky-900/80 text-sky-300 hover:text-white border border-slate-700 hover:border-sky-600 transition-colors shrink-0 cursor-pointer"
          >
            <Activity className="w-3 h-3" aria-hidden="true" />
            <span>Diagnostics</span>
          </button>
        </div>
      </div>
    </div>
  );
}
