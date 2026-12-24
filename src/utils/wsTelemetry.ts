/**
 * Pure WebSocket Live-Streaming Diagnostics & Telemetry Protocol Utilities.
 * Shared across server.ts (Node ws hub), useDiagnosticsSocket (React client),
 * LiveStatusTickerBar, WsDiagnosticsMonitor, and node:test unit tests.
 */

export type WsConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export type ServerLogLevel = 'info' | 'warn' | 'error';

export interface ServerLogEntry {
  id: string;
  ts: string;
  level: ServerLogLevel;
  source: 'http' | 'ws' | 'ai-stream' | 'ocr' | 'system';
  message: string;
  route?: string;
  statusCode?: number;
  durationMs?: number;
}

export interface PipelineTelemetryEvent {
  id: string;
  ts: string;
  stage: string;
  action: 'start' | 'progress' | 'done' | 'error' | 'metric';
  message: string;
  threadId?: string;
  provider?: string;
  progressPct?: number;
  charsStreamed?: number;
  durationMs?: number;
}

export interface SocketHeartbeatFrame {
  id: string;
  ts: string;
  kind: 'ping' | 'pong' | 'heartbeat' | 'init';
  seq: number;
  latencyMs: number | null;
  activeSockets: number;
  activeThreads: number;
  serverThreads: number;
  clientThreads: number;
  uptimeSec: number;
  memoryMb: number;
  rawJson: string;
}

export interface LatencyPoint {
  timeLabel: string;
  ts: number;
  latencyMs: number;
  activeThreads: number;
  memoryMb: number;
}

export type ServerToClientWsMessage =
  | {
      type: 'init';
      serverTs: number;
      uptimeSec: number;
      memoryMb: number;
      activeSockets: number;
      activeThreads: number;
      serverThreads: number;
      clientThreads: number;
      logs: ServerLogEntry[];
      telemetry: PipelineTelemetryEvent[];
    }
  | {
      type: 'pong';
      seq: number;
      clientTs: number;
      serverTs: number;
      uptimeSec: number;
      memoryMb: number;
      activeSockets: number;
      activeThreads: number;
      serverThreads: number;
      clientThreads: number;
    }
  | {
      type: 'heartbeat';
      seq: number;
      serverTs: number;
      uptimeSec: number;
      memoryMb: number;
      activeSockets: number;
      activeThreads: number;
      serverThreads: number;
      clientThreads: number;
    }
  | {
      type: 'server_log';
      entry: ServerLogEntry;
      activeThreads: number;
      activeSockets: number;
    }
  | {
      type: 'pipeline_telemetry';
      event: PipelineTelemetryEvent;
      activeThreads: number;
      serverThreads: number;
      clientThreads: number;
      activeSockets: number;
    };

export type ClientToServerWsMessage =
  | {
      type: 'ping';
      seq: number;
      clientTs: number;
    }
  | {
      type: 'pipeline_telemetry';
      stage: string;
      action: PipelineTelemetryEvent['action'];
      message: string;
      threadId?: string;
      provider?: string;
      progressPct?: number;
      charsStreamed?: number;
      durationMs?: number;
      activeClientThreads?: number;
    };

export interface LatencyStats {
  currentMs: number | null;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
}

/**
 * Resolves the WebSocket diagnostics endpoint URL for the current browser origin.
 */
export function buildDiagnosticsWsUrl(locationLike: {
  protocol: string;
  host: string;
}): string {
  const wsProto = locationLike.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${locationLike.host}/ws/diagnostics`;
}

/**
 * Appends an item to a fixed-capacity immutable ring array, evicting oldest entries first.
 */
export function pushRingBuffer<T>(items: T[], nextItem: T, maxLen: number): T[] {
  if (maxLen <= 0) return [];
  const next = [...items, nextItem];
  return next.length > maxLen ? next.slice(next.length - maxLen) : next;
}

/**
 * Safely parses and validates an incoming WebSocket JSON frame from /ws/diagnostics.
 */
export function parseServerWsMessage(raw: string): ServerToClientWsMessage | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const type = parsed.type;
    if (
      type === 'init' ||
      type === 'pong' ||
      type === 'heartbeat' ||
      type === 'server_log' ||
      type === 'pipeline_telemetry'
    ) {
      return parsed as unknown as ServerToClientWsMessage;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Computes current, average, min, max, and mean absolute jitter (ms) over recent RTT samples.
 */
export function computeLatencyStats(samplesMs: number[]): LatencyStats {
  const valid = samplesMs.filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);
  if (valid.length === 0) {
    return { currentMs: null, avgMs: null, minMs: null, maxMs: null, jitterMs: null };
  }
  const currentMs = Math.round(valid[valid.length - 1]);
  const sum = valid.reduce((a, b) => a + b, 0);
  const avgMs = Math.round(sum / valid.length);
  const minMs = Math.round(Math.min(...valid));
  const maxMs = Math.round(Math.max(...valid));

  let jitterMs = 0;
  if (valid.length > 1) {
    let diffSum = 0;
    for (let i = 1; i < valid.length; i++) {
      diffSum += Math.abs(valid[i] - valid[i - 1]);
    }
    jitterMs = Math.round(diffSum / (valid.length - 1));
  }

  return { currentMs, avgMs, minMs, maxMs, jitterMs };
}

/**
 * Formats seconds of server uptime as a concise human-readable clock (e.g. "04m 18s" or "1h 12m").
 */
export function formatUptime(uptimeSec: number): string {
  const total = Math.max(0, Math.floor(uptimeSec));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}
