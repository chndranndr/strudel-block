export type StudioLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StudioLogEntry {
  seq: number;
  ts: string;
  level: StudioLogLevel;
  component: string;
  event: string;
  data?: Record<string, unknown>;
}

export interface StudioTraceSpan {
  id: number;
  name: string;
  startedAt: string;
  durationMs: number;
  status: 'ok' | 'error';
  attrs?: Record<string, unknown>;
}

export interface StudioMetrics {
  bootstrapMs: number;
  compileCount: number;
  compileErrorCount: number;
  lastCompileMs: number;
  presetLoadCount: number;
  shareCount: number;
  missionCompleteCount: number;
  audioExportCount: number;
  audioExportErrorCount: number;
  playbackStartCount: number;
  playbackStopCount: number;
  auditionCount: number;
  auditionErrorCount: number;
  blockCount: number;
  connectedRootCount: number;
}

export type StudioMetricName = keyof StudioMetrics;

export interface StudioLimiterSummary {
  threshold: number;
  knee: number;
  ratio: number;
  attack: number;
  release: number;
  masterGain: number;
}

export type StudioHealthStatus = 'booting' | 'ready' | 'degraded';

export interface StudioHealth {
  status: StudioHealthStatus;
  ready: boolean;
  app: 'strudle-block';
  bpm: number;
  playing: boolean;
  audioState: string;
  limiter: StudioLimiterSummary | null;
  blockCount: number;
  connectedRootCount: number;
  activePresetId: string | null;
  errorCount: number;
  updatedAt: string;
}

export interface StudioTelemetrySnapshot {
  health: StudioHealth;
  metrics: StudioMetrics;
  logs: StudioLogEntry[];
  traces: StudioTraceSpan[];
}

export interface StudioTelemetryHandle {
  getHealth(): StudioHealth;
  getMetrics(): StudioMetrics;
  getLogs(): StudioLogEntry[];
  getTraces(): StudioTraceSpan[];
  getSnapshot(): StudioTelemetrySnapshot;
}

export interface StudioScriptElementLike {
  id: string;
  textContent: string | null;
  type?: string;
  setAttribute?: (name: string, value: string) => void;
}

export interface StudioDocumentLike {
  documentElement: {
    dataset: Record<string, string | undefined>;
  };
  head: {
    appendChild(node: StudioScriptElementLike): unknown;
  } | null;
  getElementById(id: string): StudioScriptElementLike | null;
  createElement(tagName: string): StudioScriptElementLike;
}

export interface StudioWindowLike {
  __STUDIO_TELEMETRY__?: StudioTelemetryHandle;
}

export interface StudioConsoleSink {
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}

export interface StudioTelemetryOptions {
  maxLogs?: number;
  maxTraces?: number;
  nowMs?: () => number;
  nowIso?: () => string;
  documentRef?: StudioDocumentLike | null;
  consoleSink?: StudioConsoleSink | null;
}

export interface TraceOptions {
  attrs?: Record<string, unknown>;
}

declare global {
  interface Window {
    __STUDIO_TELEMETRY__?: StudioTelemetryHandle;
  }
}

const DEFAULT_MAX_LOGS = 200;
const DEFAULT_MAX_TRACES = 100;
const HEALTH_SCRIPT_ID = 'studio-health';

function createDefaultMetrics(): StudioMetrics {
  return {
    bootstrapMs: 0,
    compileCount: 0,
    compileErrorCount: 0,
    lastCompileMs: 0,
    presetLoadCount: 0,
    shareCount: 0,
    missionCompleteCount: 0,
    audioExportCount: 0,
    audioExportErrorCount: 0,
    playbackStartCount: 0,
    playbackStopCount: 0,
    auditionCount: 0,
    auditionErrorCount: 0,
    blockCount: 0,
    connectedRootCount: 0,
  };
}

function defaultNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function cloneHealth(health: StudioHealth): StudioHealth {
  return {
    ...health,
    limiter: health.limiter ? { ...health.limiter } : null,
  };
}

/**
 * Offline, COPPA-safe structured telemetry collector (logs, metrics, spans,
 * and DOM-readable health JSON) with zero external network calls or PII.
 */
export class StudioTelemetry implements StudioTelemetryHandle {
  private readonly maxLogs: number;
  private readonly maxTraces: number;
  private readonly nowMs: () => number;
  private readonly nowIso: () => string;
  private readonly documentRef: StudioDocumentLike | null;
  private readonly consoleSink: StudioConsoleSink | null;

  private readonly logs: StudioLogEntry[] = [];
  private readonly traces: StudioTraceSpan[] = [];
  private readonly metrics: StudioMetrics = createDefaultMetrics();

  private logSeq = 0;
  private traceSeq = 0;
  private health: StudioHealth;

  constructor(options: StudioTelemetryOptions = {}) {
    this.maxLogs = Math.max(1, options.maxLogs ?? DEFAULT_MAX_LOGS);
    this.maxTraces = Math.max(1, options.maxTraces ?? DEFAULT_MAX_TRACES);
    this.nowMs = options.nowMs ?? defaultNowMs;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
    this.documentRef =
      options.documentRef !== undefined
        ? options.documentRef
        : typeof document !== 'undefined'
          ? (document as unknown as StudioDocumentLike)
          : null;
    this.consoleSink =
      options.consoleSink !== undefined
        ? options.consoleSink
        : {
            warn: (msg, data) => console.warn(msg, data ?? ''),
            error: (msg, data) => console.error(msg, data ?? ''),
          };

    this.health = {
      status: 'booting',
      ready: false,
      app: 'strudle-block',
      bpm: 120,
      playing: false,
      audioState: 'uninitialized',
      limiter: null,
      blockCount: 0,
      connectedRootCount: 0,
      activePresetId: null,
      errorCount: 0,
      updatedAt: this.nowIso(),
    };

    this.syncHealthToDom();
  }

  log(
    level: StudioLogLevel,
    component: string,
    event: string,
    data?: Record<string, unknown>,
  ): StudioLogEntry {
    const entry: StudioLogEntry = {
      seq: ++this.logSeq,
      ts: this.nowIso(),
      level,
      component,
      event,
      ...(data !== undefined ? { data: { ...data } } : {}),
    };

    this.logs.push(entry);
    while (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }

    if (level === 'warn') {
      this.consoleSink?.warn(`[${component}] ${event}`, data);
    } else if (level === 'error') {
      this.health.errorCount += 1;
      this.health.updatedAt = entry.ts;
      this.syncHealthToDom();
      this.consoleSink?.error(`[${component}] ${event}`, data);
    }

    return { ...entry };
  }

  debug(component: string, event: string, data?: Record<string, unknown>): StudioLogEntry {
    return this.log('debug', component, event, data);
  }

  info(component: string, event: string, data?: Record<string, unknown>): StudioLogEntry {
    return this.log('info', component, event, data);
  }

  warn(component: string, event: string, data?: Record<string, unknown>): StudioLogEntry {
    return this.log('warn', component, event, data);
  }

  error(component: string, event: string, data?: Record<string, unknown>): StudioLogEntry {
    return this.log('error', component, event, data);
  }

  incrementMetric(name: StudioMetricName, delta = 1): number {
    this.metrics[name] += delta;
    return this.metrics[name];
  }

  setMetric(name: StudioMetricName, value: number): void {
    this.metrics[name] = value;
  }

  recordSpan(
    name: string,
    durationMs: number,
    status: 'ok' | 'error' = 'ok',
    options: TraceOptions & { startedAt?: string } = {},
  ): StudioTraceSpan {
    const span: StudioTraceSpan = {
      id: ++this.traceSeq,
      name,
      startedAt: options.startedAt ?? this.nowIso(),
      durationMs: Number(Math.max(0, durationMs).toFixed(3)),
      status,
      ...(options.attrs !== undefined ? { attrs: { ...options.attrs } } : {}),
    };

    this.traces.push(span);
    while (this.traces.length > this.maxTraces) {
      this.traces.shift();
    }

    return { ...span };
  }

  traceSync<T>(name: string, fn: () => T, options: TraceOptions = {}): T {
    const startedAt = this.nowIso();
    const startMs = this.nowMs();
    try {
      const result = fn();
      this.recordSpan(name, this.nowMs() - startMs, 'ok', {
        startedAt,
        attrs: options.attrs,
      });
      return result;
    } catch (error) {
      this.recordSpan(name, this.nowMs() - startMs, 'error', {
        startedAt,
        attrs: {
          ...options.attrs,
          error: error instanceof Error ? error.message : String(error),
        },
      });
      throw error;
    }
  }

  async traceAsync<T>(
    name: string,
    fn: () => Promise<T>,
    options: TraceOptions = {},
  ): Promise<T> {
    const startedAt = this.nowIso();
    const startMs = this.nowMs();
    try {
      const result = await fn();
      this.recordSpan(name, this.nowMs() - startMs, 'ok', {
        startedAt,
        attrs: options.attrs,
      });
      return result;
    } catch (error) {
      this.recordSpan(name, this.nowMs() - startMs, 'error', {
        startedAt,
        attrs: {
          ...options.attrs,
          error: error instanceof Error ? error.message : String(error),
        },
      });
      throw error;
    }
  }

  updateHealth(patch: Partial<Omit<StudioHealth, 'app' | 'updatedAt'>>): StudioHealth {
    this.health = {
      ...this.health,
      ...patch,
      app: 'strudle-block',
      limiter:
        patch.limiter !== undefined
          ? patch.limiter
            ? { ...patch.limiter }
            : null
          : this.health.limiter,
      updatedAt: this.nowIso(),
    };
    this.syncHealthToDom();
    return this.getHealth();
  }

  getHealth(): StudioHealth {
    return cloneHealth(this.health);
  }

  getMetrics(): StudioMetrics {
    return { ...this.metrics };
  }

  getLogs(): StudioLogEntry[] {
    return this.logs.map((entry) => ({
      ...entry,
      ...(entry.data ? { data: { ...entry.data } } : {}),
    }));
  }

  getTraces(): StudioTraceSpan[] {
    return this.traces.map((span) => ({
      ...span,
      ...(span.attrs ? { attrs: { ...span.attrs } } : {}),
    }));
  }

  getSnapshot(): StudioTelemetrySnapshot {
    return {
      health: this.getHealth(),
      metrics: this.getMetrics(),
      logs: this.getLogs(),
      traces: this.getTraces(),
    };
  }

  attachToWindow(targetWindow?: StudioWindowLike): void {
    const host =
      targetWindow ??
      (typeof window !== 'undefined' ? (window as unknown as StudioWindowLike) : null);
    if (!host) {
      return;
    }
    host.__STUDIO_TELEMETRY__ = this;
  }

  private syncHealthToDom(): void {
    const doc = this.documentRef;
    if (!doc) {
      return;
    }

    doc.documentElement.dataset.studioHealth = this.health.status;

    if (!doc.head) {
      return;
    }

    let scriptEl = doc.getElementById(HEALTH_SCRIPT_ID);
    if (!scriptEl) {
      scriptEl = doc.createElement('script');
      scriptEl.id = HEALTH_SCRIPT_ID;
      if (typeof scriptEl.setAttribute === 'function') {
        scriptEl.setAttribute('type', 'application/json');
      } else {
        scriptEl.type = 'application/json';
      }
      doc.head.appendChild(scriptEl);
    }

    scriptEl.textContent = JSON.stringify(this.health);
  }
}

export function createStudioTelemetry(
  options: StudioTelemetryOptions = {},
): StudioTelemetry {
  return new StudioTelemetry(options);
}
