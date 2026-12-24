import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildDiagnosticsWsUrl,
  computeLatencyStats,
  parseServerWsMessage,
  pushRingBuffer,
  type ClientToServerWsMessage,
  type LatencyPoint,
  type LatencyStats,
  type PipelineTelemetryEvent,
  type ServerLogEntry,
  type SocketHeartbeatFrame,
  type WsConnectionStatus,
} from '../utils/wsTelemetry';

export interface DiagnosticsSocketState {
  status: WsConnectionStatus;
  wsUrl: string;
  latencyMs: number | null;
  latencyStats: LatencyStats;
  activeSockets: number;
  activeThreads: number;
  serverThreads: number;
  clientThreads: number;
  uptimeSec: number;
  memoryMb: number;
  heartbeatCount: number;
  reconnectAttempts: number;
  paused: boolean;
  latestTickerMessage: string;
  latencySeries: LatencyPoint[];
  heartbeats: SocketHeartbeatFrame[];
  serverLogs: ServerLogEntry[];
  pipelineEvents: PipelineTelemetryEvent[];
  sendPingNow: () => void;
  reconnectNow: () => void;
  togglePaused: () => void;
  clearStreams: () => void;
  emitPipelineTelemetry: (payload: Omit<Extract<ClientToServerWsMessage, { type: 'pipeline_telemetry' }>, 'type'>) => void;
}

const MAX_HEARTBEATS = 80;
const MAX_LOGS = 160;
const MAX_PIPELINE_EVENTS = 120;
const MAX_LATENCY_POINTS = 32;

function formatClock(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

export function useDiagnosticsSocket(): DiagnosticsSocketState {
  const [status, setStatus] = useState<WsConnectionStatus>('connecting');
  const [activeSockets, setActiveSockets] = useState(1);
  const [activeThreads, setActiveThreads] = useState(0);
  const [serverThreads, setServerThreads] = useState(0);
  const [clientThreads, setClientThreads] = useState(0);
  const [uptimeSec, setUptimeSec] = useState(0);
  const [memoryMb, setMemoryMb] = useState(0);
  const [heartbeatCount, setHeartbeatCount] = useState(0);
  const [reconnectAttempts, setReconnectAttempts] = useState(0);
  const [paused, setPaused] = useState(false);
  const [latestTickerMessage, setLatestTickerMessage] = useState(
    'Initializing real-time WebSocket diagnostics link...',
  );
  const [latencySeries, setLatencySeries] = useState<LatencyPoint[]>([]);
  const [heartbeats, setHeartbeats] = useState<SocketHeartbeatFrame[]>([]);
  const [serverLogs, setServerLogs] = useState<ServerLogEntry[]>([]);
  const [pipelineEvents, setPipelineEvents] = useState<PipelineTelemetryEvent[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const seqRef = useRef(1);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingIntervalRef = useRef<number | null>(null);
  const attemptsRef = useRef(0);
  const unmountedRef = useRef(false);

  const wsUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:3000/ws/diagnostics';
    return buildDiagnosticsWsUrl(window.location);
  }, []);

  const sendRaw = useCallback((msg: ClientToServerWsMessage) => {
    const sock = wsRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  const sendPingNow = useCallback(() => {
    const seq = seqRef.current++;
    const payload: ClientToServerWsMessage = {
      type: 'ping',
      seq,
      clientTs: Date.now(),
    };
    sendRaw(payload);
  }, [sendRaw]);

  const emitPipelineTelemetry = useCallback(
    (
      payload: Omit<
        Extract<ClientToServerWsMessage, { type: 'pipeline_telemetry' }>,
        'type'
      >,
    ) => {
      if (typeof payload.activeClientThreads === 'number') {
        setClientThreads(payload.activeClientThreads);
        setActiveThreads((prev) => Math.max(payload.activeClientThreads ?? 0, prev));
      }
      const sent = sendRaw({
        type: 'pipeline_telemetry',
        ...payload,
      });
      if (!sent) {
        // Still record locally if socket is briefly reconnecting so no stage telemetry is dropped
        const localEvt: PipelineTelemetryEvent = {
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          ts: new Date().toISOString(),
          stage: payload.stage,
          action: payload.action,
          message: payload.message,
          threadId: payload.threadId,
          provider: payload.provider,
          progressPct: payload.progressPct,
          charsStreamed: payload.charsStreamed,
          durationMs: payload.durationMs,
        };
        setPipelineEvents((prev) => pushRingBuffer(prev, localEvt, MAX_PIPELINE_EVENTS));
        setLatestTickerMessage(`[${payload.stage}] ${payload.message}`);
      }
    },
    [sendRaw],
  );

  const connect = useCallback(() => {
    if (unmountedRef.current || typeof window === 'undefined') return;

    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingIntervalRef.current !== null) {
      window.clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // ignore close errors
      }
      wsRef.current = null;
    }

    setStatus(attemptsRef.current > 0 ? 'reconnecting' : 'connecting');

    let sock: WebSocket;
    try {
      sock = new WebSocket(wsUrl);
    } catch {
      setStatus('disconnected');
      return;
    }
    wsRef.current = sock;

    sock.onopen = () => {
      if (unmountedRef.current) return;
      attemptsRef.current = 0;
      setReconnectAttempts(0);
      setStatus('connected');
      setLatestTickerMessage('WebSocket diagnostics connected · live telemetry active');

      // Send immediate RTT probe on connect
      const seq = seqRef.current++;
      sock.send(JSON.stringify({ type: 'ping', seq, clientTs: Date.now() }));

      // Periodic real RTT ping every 3.5 seconds
      pingIntervalRef.current = window.setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) {
          const nextSeq = seqRef.current++;
          sock.send(JSON.stringify({ type: 'ping', seq: nextSeq, clientTs: Date.now() }));
        }
      }, 3500);
    };

    sock.onmessage = (event) => {
      if (unmountedRef.current) return;
      const raw = typeof event.data === 'string' ? event.data : '';
      const msg = parseServerWsMessage(raw);
      if (!msg) return;

      if (msg.type === 'init') {
        setActiveSockets(msg.activeSockets);
        setActiveThreads(msg.activeThreads);
        setServerThreads(msg.serverThreads);
        setClientThreads(msg.clientThreads);
        setUptimeSec(msg.uptimeSec);
        setMemoryMb(msg.memoryMb);
        setServerLogs(msg.logs.slice(-MAX_LOGS));
        setPipelineEvents(msg.telemetry.slice(-MAX_PIPELINE_EVENTS));
        const initFrame: SocketHeartbeatFrame = {
          id: `init-${msg.serverTs}`,
          ts: new Date(msg.serverTs).toISOString(),
          kind: 'init',
          seq: 0,
          latencyMs: null,
          activeSockets: msg.activeSockets,
          activeThreads: msg.activeThreads,
          serverThreads: msg.serverThreads,
          clientThreads: msg.clientThreads,
          uptimeSec: msg.uptimeSec,
          memoryMb: msg.memoryMb,
          rawJson: raw.slice(0, 420),
        };
        setHeartbeats((prev) => pushRingBuffer(prev, initFrame, MAX_HEARTBEATS));
        return;
      }

      if (msg.type === 'pong') {
        const rtt = Math.max(1, Date.now() - msg.clientTs);
        setActiveSockets(msg.activeSockets);
        setActiveThreads(msg.activeThreads);
        setServerThreads(msg.serverThreads);
        setClientThreads(msg.clientThreads);
        setUptimeSec(msg.uptimeSec);
        setMemoryMb(msg.memoryMb);
        setHeartbeatCount((c) => c + 1);

        if (!pausedRef.current) {
          const now = new Date();
          setLatencySeries((prev) =>
            pushRingBuffer(
              prev,
              {
                timeLabel: formatClock(now),
                ts: now.getTime(),
                latencyMs: rtt,
                activeThreads: msg.activeThreads,
                memoryMb: msg.memoryMb,
              },
              MAX_LATENCY_POINTS,
            ),
          );
          const frame: SocketHeartbeatFrame = {
            id: `pong-${msg.seq}-${msg.serverTs}`,
            ts: now.toISOString(),
            kind: 'pong',
            seq: msg.seq,
            latencyMs: rtt,
            activeSockets: msg.activeSockets,
            activeThreads: msg.activeThreads,
            serverThreads: msg.serverThreads,
            clientThreads: msg.clientThreads,
            uptimeSec: msg.uptimeSec,
            memoryMb: msg.memoryMb,
            rawJson: raw,
          };
          setHeartbeats((prev) => pushRingBuffer(prev, frame, MAX_HEARTBEATS));
        }
        return;
      }

      if (msg.type === 'heartbeat') {
        setActiveSockets(msg.activeSockets);
        setActiveThreads(msg.activeThreads);
        setServerThreads(msg.serverThreads);
        setClientThreads(msg.clientThreads);
        setUptimeSec(msg.uptimeSec);
        setMemoryMb(msg.memoryMb);
        setHeartbeatCount((c) => c + 1);

        if (!pausedRef.current) {
          const frame: SocketHeartbeatFrame = {
            id: `hb-${msg.seq}-${msg.serverTs}`,
            ts: new Date(msg.serverTs).toISOString(),
            kind: 'heartbeat',
            seq: msg.seq,
            latencyMs: null,
            activeSockets: msg.activeSockets,
            activeThreads: msg.activeThreads,
            serverThreads: msg.serverThreads,
            clientThreads: msg.clientThreads,
            uptimeSec: msg.uptimeSec,
            memoryMb: msg.memoryMb,
            rawJson: raw,
          };
          setHeartbeats((prev) => pushRingBuffer(prev, frame, MAX_HEARTBEATS));
        }
        return;
      }

      if (msg.type === 'server_log') {
        setActiveSockets(msg.activeSockets);
        setActiveThreads(msg.activeThreads);
        if (!pausedRef.current) {
          setServerLogs((prev) => pushRingBuffer(prev, msg.entry, MAX_LOGS));
          if (msg.entry.source !== 'ws' || msg.entry.level !== 'info') {
            setLatestTickerMessage(
              `${msg.entry.source.toUpperCase()} · ${msg.entry.message}`,
            );
          }
        }
        return;
      }

      if (msg.type === 'pipeline_telemetry') {
        setActiveSockets(msg.activeSockets);
        setActiveThreads(msg.activeThreads);
        setServerThreads(msg.serverThreads);
        setClientThreads(msg.clientThreads);
        if (!pausedRef.current) {
          setPipelineEvents((prev) =>
            pushRingBuffer(prev, msg.event, MAX_PIPELINE_EVENTS),
          );
          setLatestTickerMessage(`[${msg.event.stage}] ${msg.event.message}`);
        }
      }
    };

    sock.onerror = () => {
      // onclose handles reconnect backoff cleanly
    };

    sock.onclose = () => {
      if (unmountedRef.current) return;
      if (pingIntervalRef.current !== null) {
        window.clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = null;
      }
      attemptsRef.current += 1;
      setReconnectAttempts(attemptsRef.current);
      setStatus('reconnecting');
      setLatestTickerMessage(
        `WebSocket link interrupted · reconnecting (attempt #${attemptsRef.current})...`,
      );
      const backoffMs = Math.min(8000, 900 * Math.pow(1.6, Math.min(attemptsRef.current, 5)));
      reconnectTimerRef.current = window.setTimeout(() => {
        connect();
      }, backoffMs);
    };
  }, [wsUrl]);

  useEffect(() => {
    unmountedRef.current = false;
    connect();
    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (pingIntervalRef.current !== null) {
        window.clearInterval(pingIntervalRef.current);
      }
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [connect]);

  const reconnectNow = useCallback(() => {
    attemptsRef.current = 0;
    setReconnectAttempts(0);
    connect();
  }, [connect]);

  const togglePaused = useCallback(() => {
    setPaused((p) => !p);
  }, []);

  const clearStreams = useCallback(() => {
    setHeartbeats([]);
    setServerLogs([]);
    setPipelineEvents([]);
  }, []);

  const latencyStats = useMemo(
    () => computeLatencyStats(latencySeries.map((pt) => pt.latencyMs)),
    [latencySeries],
  );

  return {
    status,
    wsUrl,
    latencyMs: latencyStats.currentMs,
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
    latestTickerMessage,
    latencySeries,
    heartbeats,
    serverLogs,
    pipelineEvents,
    sendPingNow,
    reconnectNow,
    togglePaused,
    clearStreams,
    emitPipelineTelemetry,
  };
}
