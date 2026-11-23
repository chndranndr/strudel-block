export interface PlayheadTick {
  blockId: string;
  step: number;
  targetTime: number;
  endTime?: number;
}

export interface AudioClockLike {
  readonly currentTime: number;
  readonly baseLatency?: number;
  readonly outputLatency?: number;
}

export interface PlayheadTarget {
  setActiveStep(step: number | null): void;
}

export type PlayheadFrameListener = (tick: { blockId: string; step: number }) => void;

export interface DocumentVisibilityLike {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface PlayheadBusOptions {
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  documentRef?: DocumentVisibilityLike | null;
  expiryGraceSeconds?: number;
}

const DEFAULT_EXPIRY_GRACE_SECONDS = 0.04;
const DEFAULT_STEP_HOLD_SECONDS = 0.25;

/**
 * Single workspace-wide rAF synchronization bus that maps audio-scheduled
 * `_playhead` ticks onto registered SVG/DOM fields with hardware latency
 * compensation, deduplication, dirty-checking, and lifecycle cleanup.
 */
export class PlayheadBus {
  private readonly pendingTicks: PlayheadTick[] = [];
  private readonly targets = new Map<string, PlayheadTarget>();
  private readonly activeSteps = new Map<string, number>();
  private readonly activeEndTimes = new Map<string, number>();
  private readonly listeners = new Set<PlayheadFrameListener>();

  private readonly requestFrameFn: (callback: FrameRequestCallback) => number;
  private readonly cancelFrameFn: (id: number) => void;
  private readonly documentRef: DocumentVisibilityLike | null;
  private readonly expiryGraceSeconds: number;

  private audioClock: AudioClockLike | null = null;
  private latencyOffsetSeconds = 0;
  private rafId: number | null = null;
  private running = false;

  private readonly handleVisibilityChange = (): void => {
    if (this.documentRef?.hidden) {
      this.flush();
    }
  };

  constructor(options: PlayheadBusOptions = {}) {
    this.requestFrameFn =
      options.requestFrame ??
      ((cb) =>
        typeof globalThis.requestAnimationFrame === 'function'
          ? globalThis.requestAnimationFrame(cb)
          : (setTimeout(() => cb(Date.now()), 16) as unknown as number));
    this.cancelFrameFn =
      options.cancelFrame ??
      ((id) => {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(id);
        } else {
          clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
        }
      });
    this.documentRef =
      options.documentRef !== undefined
        ? options.documentRef
        : typeof document !== 'undefined'
          ? document
          : null;
    this.expiryGraceSeconds =
      options.expiryGraceSeconds ?? DEFAULT_EXPIRY_GRACE_SECONDS;

    this.documentRef?.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  attachAudioContext(clock: AudioClockLike | null): void {
    this.audioClock = clock;
  }

  setLatencyOffsetMs(offsetMs: number): void {
    if (!Number.isFinite(offsetMs)) {
      return;
    }
    this.latencyOffsetSeconds = offsetMs / 1000;
  }

  getVisualNow(): number {
    if (!this.audioClock) {
      return 0;
    }
    const hardwareLatency =
      (this.audioClock.baseLatency ?? 0) + (this.audioClock.outputLatency ?? 0);
    return this.audioClock.currentTime - hardwareLatency - this.latencyOffsetSeconds;
  }

  registerTarget(blockId: string, target: PlayheadTarget): void {
    this.targets.set(blockId, target);
    const active = this.activeSteps.get(blockId);
    if (active !== undefined) {
      target.setActiveStep(active);
    }
  }

  unregisterTarget(blockId: string, target?: PlayheadTarget): void {
    if (target && this.targets.get(blockId) !== target) {
      return;
    }
    this.targets.delete(blockId);
    this.activeSteps.delete(blockId);
    this.activeEndTimes.delete(blockId);
  }

  enqueueTick(tick: PlayheadTick): void {
    if (this.documentRef?.hidden) {
      return;
    }
    this.pendingTicks.push(tick);
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    const onFrame = () => {
      if (!this.running) {
        this.rafId = null;
        return;
      }
      this.drain();
      if (this.running) {
        this.rafId = this.requestFrameFn(onFrame);
      }
    };
    this.rafId = this.requestFrameFn(onFrame);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      this.cancelFrameFn(this.rafId);
      this.rafId = null;
    }
    this.flush();
  }

  drain(visualNowOverride?: number): void {
    const now = visualNowOverride ?? this.getVisualNow();
    const dueLatestByBlock = new Map<string, PlayheadTick>();

    if (this.pendingTicks.length > 0) {
      const remaining: PlayheadTick[] = [];
      for (const tick of this.pendingTicks) {
        if (tick.targetTime <= now) {
          const prev = dueLatestByBlock.get(tick.blockId);
          if (!prev || tick.targetTime >= prev.targetTime) {
            dueLatestByBlock.set(tick.blockId, tick);
          }
        } else {
          remaining.push(tick);
        }
      }
      this.pendingTicks.length = 0;
      this.pendingTicks.push(...remaining);
    }

    for (const [blockId, tick] of dueLatestByBlock) {
      this.activeEndTimes.set(
        blockId,
        tick.endTime ?? tick.targetTime + DEFAULT_STEP_HOLD_SECONDS,
      );
      if (this.activeSteps.get(blockId) !== tick.step) {
        this.activeSteps.set(blockId, tick.step);
        this.targets.get(blockId)?.setActiveStep(tick.step);
        for (const listener of this.listeners) {
          listener({ blockId, step: tick.step });
        }
      }
    }

    for (const [blockId, endTime] of this.activeEndTimes) {
      if (!dueLatestByBlock.has(blockId) && now > endTime + this.expiryGraceSeconds) {
        this.activeEndTimes.delete(blockId);
        if (this.activeSteps.has(blockId)) {
          this.activeSteps.delete(blockId);
          this.targets.get(blockId)?.setActiveStep(null);
        }
      }
    }
  }

  flush(): void {
    this.pendingTicks.length = 0;
    this.activeEndTimes.clear();
    for (const blockId of this.activeSteps.keys()) {
      this.targets.get(blockId)?.setActiveStep(null);
    }
    for (const target of this.targets.values()) {
      target.setActiveStep(null);
    }
    this.activeSteps.clear();
  }

  dispose(): void {
    this.stop();
    this.documentRef?.removeEventListener(
      'visibilitychange',
      this.handleVisibilityChange,
    );
    this.targets.clear();
    this.listeners.clear();
    this.audioClock = null;
  }

  getLatestStep(blockId: string): number | undefined {
    return this.activeSteps.get(blockId);
  }

  getPendingTicks(): ReadonlyArray<PlayheadTick> {
    return this.pendingTicks;
  }

  isRunning(): boolean {
    return this.running;
  }

  subscribe(listener: PlayheadFrameListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

let activePlayheadBus: PlayheadBus | null = null;
const pendingPlayheadFields = new Map<string, PlayheadTarget>();

export function setActivePlayheadBus(bus: PlayheadBus | null): void {
  activePlayheadBus = bus;
  if (bus) {
    for (const [blockId, target] of pendingPlayheadFields) {
      bus.registerTarget(blockId, target);
    }
    pendingPlayheadFields.clear();
  }
}

export function registerPlayheadField(blockId: string, target: PlayheadTarget): void {
  if (activePlayheadBus) {
    activePlayheadBus.registerTarget(blockId, target);
    return;
  }
  pendingPlayheadFields.set(blockId, target);
}

export function unregisterPlayheadField(blockId: string, target: PlayheadTarget): void {
  if (pendingPlayheadFields.get(blockId) === target) {
    pendingPlayheadFields.delete(blockId);
  }
  activePlayheadBus?.unregisterTarget(blockId, target);
}
