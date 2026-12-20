import {
  Cyclist,
  fastcat,
  pure,
  silence,
  stack,
  type CyclistOptions,
  type Hap,
  type Pattern,
  type StrudelHapValue,
} from '@strudel/core';
import {
  getSuperdoughAudioController,
  initAudio,
  setAudioContext,
  webaudioOutput,
  type SuperdoughAudioController,
} from '@strudel/webaudio';
import { PlayheadBus } from './playhead-bus.ts';
import { loadLocalSamples } from './samples.ts';

export const MASTER_LIMITER_CONFIG = {
  threshold: -6,
  knee: 6,
  ratio: 16,
  attack: 0.002,
  release: 0.15,
  masterGain: 0.8,
} as const;

export const DEFAULT_BPM = 120;
export const BEATS_PER_CYCLE = 4;
export const METRONOME_PLAYHEAD_ID = '__metronome__';

export function bpmToCps(bpm: number): number {
  const clamped = Math.max(20, Math.min(300, bpm));
  return clamped / (60 * BEATS_PER_CYCLE);
}

export function cpsToBpm(cps: number): number {
  return Math.round(cps * 60 * BEATS_PER_CYCLE);
}

export interface MasterSafetyBus {
  readonly input: DynamicsCompressorNode;
  readonly compressor: DynamicsCompressorNode;
  readonly masterGain: GainNode;
  dispose(): void;
}

/**
 * Permanent ear-safety output chain inserted between Strudel/Superdough
 * and `audioContext.destination`.
 */
export function createMasterSafetyBus(ctx: AudioContext): MasterSafetyBus {
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = MASTER_LIMITER_CONFIG.threshold;
  compressor.knee.value = MASTER_LIMITER_CONFIG.knee;
  compressor.ratio.value = MASTER_LIMITER_CONFIG.ratio;
  compressor.attack.value = MASTER_LIMITER_CONFIG.attack;
  compressor.release.value = MASTER_LIMITER_CONFIG.release;

  const masterGain = ctx.createGain();
  masterGain.gain.value = MASTER_LIMITER_CONFIG.masterGain;

  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  return {
    input: compressor,
    compressor,
    masterGain,
    dispose() {
      compressor.disconnect();
      masterGain.disconnect();
    },
  };
}

/**
 * Re-routes Superdough's master output gain node away from `ctx.destination`
 * into the ear-safety limiter bus, and guards `initializeAudio()` resets.
 */
export function wireSuperdoughToSafetyBus(
  controller: SuperdoughAudioController,
  safetyBus: MasterSafetyBus,
): void {
  const output = controller.output;
  const connectOutputToBus = () => {
    if (!output.destinationGain) {
      return;
    }
    output.destinationGain.disconnect();
    output.destinationGain.connect(safetyBus.input);
  };

  connectOutputToBus();

  const markerKey = '__safetyBusWrapped' as const;
  const outputRecord = output as unknown as Record<string, unknown>;
  if (!outputRecord[markerKey]) {
    const originalInitializeAudio = output.initializeAudio.bind(output);
    output.initializeAudio = () => {
      originalInitializeAudio();
      connectOutputToBus();
    };
    outputRecord[markerKey] = true;
  }
}

export interface AudioEngineState {
  playing: boolean;
  audioState: AudioContextState | 'uninitialized';
  bpm: number;
  metronome: boolean;
}

export interface AudioEngineOptions {
  playheadBus?: PlayheadBus;
  initialBpm?: number;
  latency?: number;
  createAudioContext?: () => AudioContext;
  createCyclist?: (options: CyclistOptions) => Cyclist;
  audioOutput?: typeof webaudioOutput;
  initStrudelAudio?: (ctx: AudioContext, safetyBus: MasterSafetyBus) => Promise<void>;
  playMetronomeClick?: (
    ctx: AudioContext,
    safetyBus: MasterSafetyBus,
    targetTime: number,
    accent: boolean,
  ) => void;
  onStateChange?: (state: AudioEngineState) => void;
}

/**
 * Schedules a crisp synthesized metronome click directly into the permanent
 * MasterSafetyBus limiter so it stays locked to Web Audio time without clipping.
 */
export function scheduleMetronomeClick(
  ctx: AudioContext,
  safetyBus: MasterSafetyBus,
  targetTime: number,
  accent: boolean,
): void {
  if (typeof ctx.createOscillator !== 'function' || typeof ctx.createGain !== 'function') {
    return;
  }

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.connect(gain);
  gain.connect(safetyBus.input);

  const startTime = Math.max(targetTime, ctx.currentTime);
  const startFreq = accent ? 1320 : 880;
  const endFreq = accent ? 980 : 680;
  const freqRampTime = accent ? startTime + 0.02 : startTime + 0.018;
  const peakGain = accent ? 0.42 : 0.25;
  const releaseTime = accent ? startTime + 0.045 : startTime + 0.035;
  const stopTime = accent ? startTime + 0.055 : startTime + 0.05;

  osc.frequency.setValueAtTime(startFreq, startTime);
  osc.frequency.exponentialRampToValueAtTime(endFreq, freqRampTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, releaseTime);

  osc.onended = () => {
    osc.disconnect();
    gain.disconnect();
  };

  osc.start(startTime);
  osc.stop(stopTime);
}

const CELEBRATION_CHIME_FREQS = [523.25, 659.25, 783.99, 1046.5] as const;

/**
 * Schedules a gentle 4-note ascending arpeggio chime through MasterSafetyBus
 * when a child completes a guided mission.
 */
export function scheduleCelebrationChime(
  ctx: AudioContext,
  safetyBus: MasterSafetyBus,
): void {
  if (typeof ctx.createOscillator !== 'function' || typeof ctx.createGain !== 'function') {
    return;
  }

  const baseTime = ctx.currentTime + 0.01;
  for (let i = 0; i < CELEBRATION_CHIME_FREQS.length; i++) {
    const freq = CELEBRATION_CHIME_FREQS[i]!;
    const noteStart = baseTime + i * 0.085;
    const noteEnd = noteStart + 0.16;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.connect(gain);
    gain.connect(safetyBus.input);

    osc.frequency.setValueAtTime(freq, noteStart);
    gain.gain.setValueAtTime(0.0001, noteStart);
    gain.gain.linearRampToValueAtTime(0.18, noteStart + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd);

    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };

    osc.start(noteStart);
    osc.stop(noteEnd + 0.01);
  }
}

/**
 * Builds the 4-beat per cycle clock-locked metronome pattern (Beat 1 accented).
 */
export function createMetronomePattern(): Pattern<StrudelHapValue> {
  return fastcat<StrudelHapValue>(
    ...[0, 1, 2, 3].map((beat) =>
      pure<StrudelHapValue>({ _metronome: { beat, accent: beat === 0 } }),
    ),
  );
}

/**
 * Coordinates lazy AudioContext creation, Strudel Cyclist scheduling,
 * split audio/playhead trigger routing, and the master ear-safety bus.
 */
export class AudioEngine {
  readonly playheadBus: PlayheadBus;

  private readonly createAudioContextFn: () => AudioContext;
  private readonly createCyclistFn: (options: CyclistOptions) => Cyclist;
  private readonly audioOutputFn: typeof webaudioOutput;
  private readonly initStrudelAudioFn: (
    ctx: AudioContext,
    safetyBus: MasterSafetyBus,
  ) => Promise<void>;
  private readonly playMetronomeClickFn: (
    ctx: AudioContext,
    safetyBus: MasterSafetyBus,
    targetTime: number,
    accent: boolean,
  ) => void;
  private readonly onStateChange?: (state: AudioEngineState) => void;
  private readonly latency: number;
  private readonly metronomePattern = createMetronomePattern();

  private ctx: AudioContext | null = null;
  private safetyBus: MasterSafetyBus | null = null;
  private cyclist: Cyclist | null = null;
  private initPromise: Promise<void> | null = null;
  private userPattern: Pattern<StrudelHapValue> | null = null;
  private metronomeEnabled = false;
  private cps: number;
  private playing = false;

  constructor(options: AudioEngineOptions = {}) {
    this.playheadBus = options.playheadBus ?? new PlayheadBus();
    this.cps = bpmToCps(options.initialBpm ?? DEFAULT_BPM);
    this.latency = options.latency ?? 0.1;
    this.createAudioContextFn = options.createAudioContext ?? (() => new AudioContext());
    this.createCyclistFn = options.createCyclist ?? ((opts) => new Cyclist(opts));
    this.audioOutputFn = options.audioOutput ?? webaudioOutput;
    this.initStrudelAudioFn =
      options.initStrudelAudio ??
      (async (ctx, safetyBus) => {
        setAudioContext(ctx);
        wireSuperdoughToSafetyBus(getSuperdoughAudioController(), safetyBus);
        await loadLocalSamples(ctx);
        await initAudio({ disableWorklets: false });
        wireSuperdoughToSafetyBus(getSuperdoughAudioController(), safetyBus);
      });
    this.playMetronomeClickFn = options.playMetronomeClick ?? scheduleMetronomeClick;
    this.onStateChange = options.onStateChange;
  }

  private getEffectivePattern(): Pattern<StrudelHapValue> | null {
    if (!this.metronomeEnabled) {
      return this.userPattern;
    }
    return this.userPattern
      ? stack(this.userPattern, this.metronomePattern)
      : this.metronomePattern;
  }

  /**
   * Synchronously instantiates/resumes AudioContext on the active pointer
   * gesture stack to satisfy iOS Safari / WebKit autoplay unlocking.
   */
  unlockAudioContextSync(): AudioContext {
    if (!this.ctx) {
      this.ctx = this.createAudioContextFn();
      this.safetyBus = createMasterSafetyBus(this.ctx);
      this.playheadBus.attachAudioContext(this.ctx);
      this.emitState();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => this.emitState());
    }
    return this.ctx;
  }

  async ensureInitialized(): Promise<void> {
    const ctx = this.unlockAudioContextSync();
    const safetyBus = this.safetyBus;
    if (!safetyBus) {
      throw new Error('Safety bus was not created with AudioContext');
    }

    if (!this.initPromise) {
      this.initPromise = (async () => {
        await this.initStrudelAudioFn(ctx, safetyBus);
        if (!this.cyclist) {
          this.cyclist = this.createCyclistFn({
            getTime: () => ctx.currentTime,
            latency: this.latency,
            onSchedule: (hap, time, cps) => this.handleSchedule(hap, time, cps),
            onToggle: (started) => {
              this.playing = started;
              this.emitState();
            },
          });
          this.cyclist.setCps(this.cps);
          const effectivePattern = this.getEffectivePattern();
          if (effectivePattern) {
            if (this.cyclist.cps !== this.cps) this.cyclist.setCps(this.cps);
      await this.cyclist.setPattern(effectivePattern, false);
          }
        }
      })().catch((error) => {
        this.initPromise = null;
        throw error;
      });
    }

    await this.initPromise;
  }

  private handleSchedule(
    hap: Hap,
    targetTime: number,
    cps: number,
  ): void | Promise<void> {
    const duration = Number(hap.duration) / cps;
    const value = hap.value as StrudelHapValue | null | undefined;
    if (value && typeof value === 'object' && value._playhead) {
      this.playheadBus.enqueueTick({
        blockId: value._playhead.blockId,
        step: value._playhead.step,
        targetTime,
        endTime: targetTime + duration,
      });
      return;
    }

    if (value && typeof value === 'object' && value._metronome) {
      if (this.ctx && this.safetyBus) {
        this.playMetronomeClickFn(
          this.ctx,
          this.safetyBus,
          targetTime,
          value._metronome.accent,
        );
      }
      this.playheadBus.enqueueTick({
        blockId: METRONOME_PLAYHEAD_ID,
        step: value._metronome.beat,
        targetTime,
        endTime: targetTime + duration,
      });
      return;
    }

    return this.audioOutputFn(hap, targetTime, cps);
  }

  async start(pattern?: Pattern<StrudelHapValue>): Promise<void> {
    const ctx = this.unlockAudioContextSync();
    if (pattern) {
      this.userPattern = pattern;
    }

    await this.ensureInitialized();

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    if (!this.cyclist) {
      throw new Error('Cyclist scheduler failed to initialize');
    }

    const effectivePattern = this.getEffectivePattern();
    if (effectivePattern) {
      if (this.cyclist.cps !== this.cps) this.cyclist.setCps(this.cps);
      await this.cyclist.setPattern(effectivePattern, false);
    }

    await this.cyclist.start();
    this.playheadBus.start();
    this.playing = true;
    this.emitState();
  }

  stop(): void {
    this.cyclist?.stop();
    this.playing = false;
    this.playheadBus.stop();
    this.emitState();
  }

  async setPattern(pattern: Pattern<StrudelHapValue>): Promise<void> {
    this.userPattern = pattern;
    const effectivePattern = this.getEffectivePattern();
    if (this.cyclist && effectivePattern) {
      if (this.cyclist.cps !== this.cps) this.cyclist.setCps(this.cps);
      await this.cyclist.setPattern(effectivePattern, false);
    }
    this.playheadBus.flush();
  }

  isMetronomeEnabled(): boolean {
    return this.metronomeEnabled;
  }

  async setMetronomeEnabled(enabled: boolean): Promise<void> {
    this.metronomeEnabled = enabled;
    if (this.cyclist) {
      await this.cyclist.setPattern(this.getEffectivePattern() ?? silence, false);
    }
    this.emitState();
  }

  async toggleMetronome(): Promise<boolean> {
    await this.setMetronomeEnabled(!this.metronomeEnabled);
    return this.metronomeEnabled;
  }

  /**
   * Plays an immediate one-shot sample or synth note through the master safety
   * bus, unlocking AudioContext synchronously inside the user gesture first.
   */
  async audition(value: StrudelHapValue): Promise<void> {
    const ctx = this.unlockAudioContextSync();
    await this.ensureInitialized();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const [hap] = pure(value).slow(0.35 * this.cps).queryArc(0, 1);
    if (!hap) {
      return;
    }
    const deadline = 0.015;
    const targetTime = ctx.currentTime + deadline;
    await this.audioOutputFn(hap, targetTime, this.cps);
  }

  setBpm(bpm: number): void {
    this.setCps(bpmToCps(bpm));
  }

  setCps(cps: number): void {
    if (!Number.isFinite(cps) || cps <= 0) {
      return;
    }
    this.cps = cps;
    this.cyclist?.setCps(cps);
    this.emitState();
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getState(): AudioEngineState {
    return {
      playing: this.playing,
      audioState: this.ctx ? this.ctx.state : 'uninitialized',
      bpm: cpsToBpm(this.cps),
      metronome: this.metronomeEnabled,
    };
  }

  getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  getSafetyBus(): MasterSafetyBus | null {
    return this.safetyBus;
  }

  playCelebrationChime(): void {
    if (!this.ctx || !this.safetyBus || this.ctx.state !== 'running') {
      return;
    }
    scheduleCelebrationChime(this.ctx, this.safetyBus);
  }

  dispose(): void {
    this.stop();
    this.playheadBus.dispose();
    this.safetyBus?.dispose();
    this.safetyBus = null;
    if (this.ctx && typeof this.ctx.close === 'function') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.cyclist = null;
    this.initPromise = null;
    this.emitState();
  }

  private emitState(): void {
    this.onStateChange?.(this.getState());
  }
}
