import { describe, expect, it, vi } from 'vitest';
import {
  createStudioTelemetry,
  type StudioDocumentLike,
  type StudioScriptElementLike,
  type StudioWindowLike,
} from './studio-telemetry.ts';

function createMockDocument(): {
  doc: StudioDocumentLike;
  getHealthScriptText: () => string | null;
} {
  const elementsById = new Map<string, StudioScriptElementLike>();
  const dataset: Record<string, string | undefined> = {};

  const doc: StudioDocumentLike = {
    documentElement: { dataset },
    head: {
      appendChild(node) {
        if (node.id) {
          elementsById.set(node.id, node);
        }
        return node;
      },
    },
    getElementById(id) {
      return elementsById.get(id) ?? null;
    },
    createElement(_tagName) {
      return { id: '', type: '', textContent: null };
    },
  };

  return {
    doc,
    getHealthScriptText: () => {
      const el = elementsById.get('studio-health');
      return el ? el.textContent : null;
    },
  };
}

describe('StudioTelemetry (offline observability)', () => {
  it('emits structured logs in bounded ring buffer and routes warn/error to consoleSink only', () => {
    const warn = vi.fn();
    const error = vi.fn();
    let tick = 1000;

    const telemetry = createStudioTelemetry({
      maxLogs: 3,
      nowMs: () => tick,
      nowIso: () => new Date(tick).toISOString(),
      documentRef: null,
      consoleSink: { warn, error },
    });

    telemetry.debug('compiler', 'debounce.scheduled', { delayMs: 150 });
    tick += 10;
    telemetry.info('workspace', 'preset.loaded', { id: 'happy-pop' });
    tick += 10;
    telemetry.warn('audio', 'context.suspended', { state: 'suspended' });
    tick += 10;
    telemetry.error('compiler', 'compile.failed', { message: 'bad block' });

    const logs = telemetry.getLogs();
    expect(logs).toHaveLength(3);
    expect(logs.map((entry) => entry.seq)).toEqual([2, 3, 4]);
    expect(logs[0]).toMatchObject({
      seq: 2,
      level: 'info',
      component: 'workspace',
      event: 'preset.loaded',
      data: { id: 'happy-pop' },
    });
    expect(logs[2]?.level).toBe('error');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(telemetry.getHealth().errorCount).toBe(1);
  });

  it('tracks metrics and records traceSync/traceAsync ok and error spans in bounded buffer', async () => {
    let clock = 500;
    const telemetry = createStudioTelemetry({
      maxTraces: 2,
      nowMs: () => clock,
      nowIso: () => new Date(clock).toISOString(),
      documentRef: null,
      consoleSink: { warn: vi.fn(), error: vi.fn() },
    });

    telemetry.incrementMetric('compileCount');
    telemetry.incrementMetric('compileCount', 2);
    telemetry.setMetric('blockCount', 7);
    expect(telemetry.getMetrics().compileCount).toBe(3);
    expect(telemetry.getMetrics().blockCount).toBe(7);

    const syncResult = telemetry.traceSync(
      'pattern.compile',
      () => {
        clock += 12.5;
        return 'ok-pattern';
      },
      { attrs: { source: 'listener' } },
    );
    expect(syncResult).toBe('ok-pattern');

    await expect(
      telemetry.traceAsync('transport.play', async () => {
        clock += 25;
        throw new Error('autoplay blocked');
      }),
    ).rejects.toThrow('autoplay blocked');

    const okAsync = await telemetry.traceAsync('song.share', async () => {
      clock += 5;
      return '#s=abc';
    });
    expect(okAsync).toBe('#s=abc');

    const traces = telemetry.getTraces();
    expect(traces).toHaveLength(2);
    expect(traces[0]).toMatchObject({
      name: 'transport.play',
      durationMs: 25,
      status: 'error',
    });
    expect(traces[1]).toMatchObject({
      name: 'song.share',
      durationMs: 5,
      status: 'ok',
    });
  });

  it('syncs health state to document dataset and #studio-health JSON script and attaches window handle', () => {
    const { doc, getHealthScriptText } = createMockDocument();
    const fakeWindow: StudioWindowLike = {};

    const telemetry = createStudioTelemetry({
      documentRef: doc,
      consoleSink: { warn: vi.fn(), error: vi.fn() },
    });
    telemetry.attachToWindow(fakeWindow);

    expect(doc.documentElement.dataset.studioHealth).toBe('booting');
    expect(JSON.parse(getHealthScriptText() ?? '{}')).toMatchObject({
      status: 'booting',
      ready: false,
      app: 'strudle-block',
    });

    telemetry.updateHealth({
      status: 'ready',
      ready: true,
      bpm: 136,
      playing: true,
      audioState: 'running',
      limiter: {
        threshold: -6,
        knee: 6,
        ratio: 16,
        attack: 0.002,
        release: 0.15,
        masterGain: 0.8,
      },
      blockCount: 5,
      connectedRootCount: 1,
      activePresetId: '8bit-adventure',
    });

    expect(doc.documentElement.dataset.studioHealth).toBe('ready');
    const parsedHealth = JSON.parse(getHealthScriptText() ?? '{}');
    expect(parsedHealth).toMatchObject({
      status: 'ready',
      ready: true,
      bpm: 136,
      playing: true,
      audioState: 'running',
      blockCount: 5,
      connectedRootCount: 1,
      activePresetId: '8bit-adventure',
      limiter: { threshold: -6, ratio: 16, masterGain: 0.8 },
    });

    expect(fakeWindow.__STUDIO_TELEMETRY__).toBeDefined();
    const snapshot = fakeWindow.__STUDIO_TELEMETRY__!.getSnapshot();
    expect(snapshot.health.status).toBe('ready');
    expect(snapshot.metrics.compileCount).toBe(0);

    // Mutating returned snapshot copies must not corrupt internal state
    snapshot.metrics.compileCount = 999;
    expect(telemetry.getMetrics().compileCount).toBe(0);
  });
});
